param(
    [int]$Port = 18094,
    [string]$WorkDir = "",
    [string]$AdminUsername = "admin",
    [string]$AdminPassword = "Admin@12345"
)
$ErrorActionPreference = "Stop"
$Version = '2.1.0'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$PluginRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if ([string]::IsNullOrWhiteSpace($WorkDir)) { $WorkDir = Join-Path $Root '.dev\halo-2.27.3-fresh' }
$HaloJar = Join-Path $Root 'halo主程序\halo-2.27.3.jar'
$PluginJar = Join-Path $PluginRoot "build\libs\plugin-halo-chat-$Version.jar"
$Java = 'C:\Program Files\Java\jdk-21.0.10\bin\java.exe'
$Base = "http://127.0.0.1:$Port"
$Headers = @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("${AdminUsername}:${AdminPassword}")) }
$Checks = New-Object System.Collections.ArrayList

function Check([string]$Name, [bool]$Ok, [string]$Detail = "") {
    [void]$Checks.Add([pscustomobject]@{ name = $Name; ok = $Ok; detail = "$Detail" })
    if ($Ok) { Write-Output "PASS  $Name" }
    else { Write-Output "FAIL  $Name  [$Detail]" }
}
function Wait-Health {
    for ($i = 0; $i -lt 90; $i++) {
        Start-Sleep -Seconds 2
        try {
            if ((Invoke-WebRequest "$Base/actuator/health" -UseBasicParsing -TimeoutSec 4).StatusCode -eq 200) { return $true }
        } catch { }
    }
    return $false
}
function Test-Healthy {
    try {
        return (Invoke-WebRequest "$Base/actuator/health" -UseBasicParsing -TimeoutSec 4).StatusCode -eq 200
    } catch {
        return $false
    }
}
function Get-Plugin {
    $list = Invoke-RestMethod "$Base/apis/api.console.halo.run/v1alpha1/plugins?page=1&size=100" -Headers $Headers
    return ($list.items | Where-Object { $_.metadata.name -eq 'halo-chat' } | Select-Object -First 1)
}
function Wait-Phase([string]$Phase, [int]$TimeoutSeconds = 90) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while ($watch.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        try {
            $plugin = Get-Plugin
            if ($plugin -and $plugin.status.phase -eq $Phase) { return $plugin }
        } catch { }
        Start-Sleep -Milliseconds 1200
    }
    return $null
}
function Wait-NewApi([int]$TimeoutSeconds = 60) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while ($watch.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        try {
            $me = Invoke-RestMethod "$Base/apis/api.chat.halo.run/v1alpha1/me" -TimeoutSec 5
            if ($me.initialMessageWindow -gt 0) { return $me }
        } catch { }
        Start-Sleep -Seconds 1
    }
    return $null
}
function Set-State([bool]$Enable) {
    $body = @{ enable = $Enable; async = $false } | ConvertTo-Json -Compress
    $lastError = $null
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
        try {
            Invoke-RestMethod -Method Put -Uri "$Base/apis/api.console.halo.run/v1alpha1/plugins/halo-chat/plugin-state" -Headers $Headers -ContentType 'application/json; charset=utf-8' -Body $body -TimeoutSec 90 | Out-Null
            return
        } catch {
            # Halo briefly holds an optimistic-lock conflict while a freshly
            # reinstalled record is being reconciled.
            $lastError = $_
            Start-Sleep -Seconds 1
        }
    }
    throw $lastError
}

try {
    if (-not (Test-Healthy)) { throw "Halo is not running at $Base. Start it before this state-transition test." }
    $beforeMe = Wait-NewApi 30
    if (-not $beforeMe) { throw "Chat plugin is not running with the $Version API before lifecycle test." }
    $beforeOverview = Invoke-RestMethod "$Base/apis/console.api.chat.halo.run/v1alpha1/overview" -Headers $Headers
    $filesDir = Join-Path $WorkDir 'chat-data\files'
    $beforeFiles = @(Get-ChildItem $filesDir -Recurse -File).Count
    $started = Wait-Phase 'STARTED' 120
    Check 'post-restart baseline: Halo is healthy and plugin is STARTED' (Test-Healthy -and $started -and $started.spec.version -eq $Version) "$($started.status.phase)"
    Check 'post-restart baseline: persisted data is loaded' ($beforeOverview.channelCount -ge 1 -and $beforeOverview.messageCount -gt 0 -and $beforeOverview.fileCount -gt 0 -and $beforeFiles -gt 0) "channels=$($beforeOverview.channelCount) messages=$($beforeOverview.messageCount) files=$($beforeOverview.fileCount)/$beforeFiles"
    Check 'post-restart baseline: new API and sync settings respond' ($beforeMe.initialMessageWindow -gt 0 -and $beforeMe.historyBatchSize -gt 0) "$($beforeMe.initialMessageWindow)/$($beforeMe.historyBatchSize)"

    # Disable -> wait for the actual DISABLED phase -> confirm endpoint is gone.
    Set-State $false
    $disabled = Wait-Phase 'DISABLED' 90
    if (-not $disabled) { $disabled = Wait-Phase 'STOPPED' 15 }
    Check 'disable: plugin reaches DISABLED/STOPPED' ($disabled -and @('DISABLED', 'STOPPED') -contains $disabled.status.phase) "$(if ($disabled) { $disabled.status.phase } else { 'timeout' })"
    $publicStatus = 0
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
        $code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 10 "$Base/apis/api.chat.halo.run/v1alpha1/me"
        $publicStatus = [int]$code
        if ($publicStatus -ne 200) { break }
        Start-Sleep -Seconds 1
    }
    Check 'disable: public chat API is no longer served' ($publicStatus -ne 200) "status=$publicStatus"

    Set-State $true
    $enabled = Wait-Phase 'STARTED' 90
    $enabledMe = Wait-NewApi 45
    Check 'enable: plugin restarts successfully' ($enabled -and $enabled.spec.version -eq $Version) "$($enabled.status.phase)"
    Check 'enable: public API responds with preserved sync settings' ($enabledMe -and $enabledMe.initialMessageWindow -eq $beforeMe.initialMessageWindow) "$($enabledMe.initialMessageWindow)"

    # Uninstall through the Console API, verify record removal and persisted bytes.
    $deleteStatus = -1
    try {
        $deleted = Invoke-WebRequest -UseBasicParsing -Method Delete -Uri "$Base/apis/plugin.halo.run/v1alpha1/plugins/halo-chat" -Headers $Headers -TimeoutSec 60
        $deleteStatus = [int]$deleted.StatusCode
    } catch {
        if ($_.Exception.Response) { $deleteStatus = [int]$_.Exception.Response.StatusCode }
    }
    $gone = $null
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Seconds 1
        $gone = Get-Plugin
        if (-not $gone) { break }
    }
    Check 'uninstall: Console plugin record removed' (-not $gone) "deleteStatus=$deleteStatus"
    $filesRemain = Test-Path $filesDir
    $remainingFiles = if ($filesRemain) { @(Get-ChildItem $filesDir -Recurse -File).Count } else { 0 }
    Check 'uninstall: persisted chat-data bytes are retained' ($filesRemain -and $remainingFiles -eq $beforeFiles) "files=$remainingFiles"

    # Reinstall the exact final JAR and ensure a clean start.
    $raw = (& curl.exe -sS -u "${AdminUsername}:${AdminPassword}" -F "file=@$PluginJar;type=application/java-archive" "$Base/apis/api.console.halo.run/v1alpha1/plugins/install") -join "`n"
    $reinstalled = $raw | ConvertFrom-Json
    Check 'reinstall: final JAR uploads again after uninstall' ($reinstalled.spec.version -eq $Version) "$($reinstalled.spec.version)"
    Set-State $true
    $reStarted = Wait-Phase 'STARTED' 120
    $reMe = Wait-NewApi 45
    Check 'reinstall: plugin STARTED and new public API works' ($reStarted -and $reMe) "$(if ($reStarted) { $reStarted.status.phase } else { 'timeout' })"
} catch {
    Check 'lifecycle uncaught error' $false $_.Exception.Message
}

$passed = @($Checks | Where-Object ok).Count
$failed = @($Checks | Where-Object { -not $_.ok }).Count
$result = [pscustomobject]@{ suite = "chat-$Version-lifecycle"; base = $Base; time = (Get-Date).ToUniversalTime().ToString('o'); passed = $passed; failed = $failed; checks = $Checks } | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText((Join-Path $PluginRoot "docs\tests\chat-$Version-lifecycle-result.json"), $result, [Text.UTF8Encoding]::new($false))
Write-Output "lifecycle $passed passed, $failed failed"
if ($failed -gt 0) { exit 1 }
