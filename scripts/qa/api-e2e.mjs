#!/usr/bin/env node
/**
 * Halo Chat API / security / upgrade-integration QA for the current VERSION.
 * Run against a disposable Halo 2.27.3 instance started by scripts/qa/start-halo.ps1.
 *
 * Commands:
 *   legacy-fixture  install the historical 1.0.0 JAR, enable it and create data
 *   upgrade-final   upload the final JAR through Halo's upgrade endpoint
 *   verify-upgrade  verify inherited data, settings, guest cookie and APIs
 *   install-final   install/enable the final JAR on a clean instance
 *   fresh-test      full API, RBAC, pagination, upload and SSE verification
 *   write-result    only used internally by each command
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORKSPACE = path.resolve(ROOT, '..')
const BASE = process.env.HALO_BASE_URL || 'http://127.0.0.1:18094'
const ADMIN_USER = process.env.HALO_ADMIN_USER || 'admin'
const ADMIN_PASS = process.env.HALO_ADMIN_PASS || 'Admin@12345'
const VERSION = '2.1.0'
const FINAL_JAR = path.join(ROOT, 'build', 'libs', `plugin-halo-chat-${VERSION}.jar`)
const LEGACY_JAR = process.env.HALO_LEGACY_JAR || path.join(WORKSPACE, '插件交付', '旧版本', 'halo-chat', 'plugin-halo-chat-1.0.0.jar')
const FIXTURE = path.join(WORKSPACE, '.dev', 'upgrade-fixture.json')
const RESULT_DIR = path.join(ROOT, 'docs', 'tests')
const PUBLIC = '/apis/api.chat.halo.run/v1alpha1'
const ADMIN = '/apis/console.api.chat.halo.run/v1alpha1'
const CONSOLE = '/apis/api.console.halo.run/v1alpha1'
const ADMIN_AUTH = 'admin'

const command = process.argv[2] || 'fresh-test'
const results = []
let passed = 0
let failed = 0

function check(name, condition, detail = '') {
  const ok = Boolean(condition)
  if (ok) passed++
  else failed++
  results.push({ name, ok, detail: String(detail).slice(0, 500) })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function basic(value) {
  return 'Basic ' + Buffer.from(value, 'utf8').toString('base64')
}

async function api(method, endpoint, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) }
  const auth = options.auth === undefined ? 'admin' : options.auth
  if (auth === 'admin') headers.Authorization = basic(`${ADMIN_USER}:${ADMIN_PASS}`)
  else if (typeof auth === 'string' && auth) headers.Authorization = basic(auth)
  if (options.cookie) headers.Cookie = options.cookie
  let body = options.body
  if (
    body !== undefined &&
    !(body instanceof FormData) &&
    !(body instanceof Uint8Array) &&
    !(body instanceof Blob) &&
    typeof body !== 'string'
  ) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  const response = await fetch(BASE + endpoint, { method, headers, body, redirect: options.redirect || 'follow' })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: response.status, headers: response.headers, data, text }
}

async function upload(endpoint, filePath, filename, fields = {}, auth = 'admin') {
  const form = new FormData()
  const bytes = fs.readFileSync(filePath)
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), filename)
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return api('POST', endpoint, { body: form, auth })
}

function setGuestCookie(response) {
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean)
  for (const value of values) {
    const first = value.split(';')[0]
    if (first.startsWith('halo-chat-guest=')) return first
  }
  return null
}

async function waitFor(label, probe, timeoutMs = 90000) {
  const started = Date.now()
  let last
  while (Date.now() - started < timeoutMs) {
    try {
      last = await probe()
      if (last) return last
    } catch (error) {
      last = String(error)
    }
    await sleep(1500)
  }
  throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(last)}`)
}

async function pluginRecord() {
  const list = await api('GET', `${CONSOLE}/plugins?page=1&size=100`)
  return list.data?.items?.find((item) => item.metadata?.name === 'halo-chat')
}

async function newPluginReady() {
  const item = await pluginRecord()
  if (item?.spec?.version !== VERSION || item?.status?.phase !== 'STARTED') return null
  // Halo can briefly report STARTED for the outgoing plugin while metadata has
  // already been updated. The new public DTO is the definitive readiness probe.
  const me = await api('GET', `${PUBLIC}/me`)
  return typeof me.data?.initialMessageWindow === 'number' ? item : null
}

async function ensureEnabled() {
  await api('PUT', `${CONSOLE}/plugins/halo-chat/plugin-state`, { body: { enable: true, async: false } })
}

async function installJar(jarPath) {
  return upload(`${CONSOLE}/plugins/install`, jarPath, path.basename(jarPath))
}

async function settingsSnapshot() {
  const response = await api('GET', `${ADMIN}/settings`, { auth: 'admin' })
  if (response.status !== 200 || !response.data?.settings) {
    throw new Error(`Cannot fetch admin settings: ${response.status} ${response.text.slice(0, 200)}`)
  }
  return response.data.settings
}

async function putSettings(next) {
  return api('PUT', `${ADMIN}/settings`, { body: next, auth: 'admin' })
}

async function waitForSettings(predicate, timeoutMs = 8000) {
  return waitFor('setting cache refresh', async () => {
    const info = await api('GET', `${PUBLIC}/me`)
    return predicate(info.data) ? info.data : null
  }, timeoutMs)
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

async function legacyFixture() {
  let record = await pluginRecord()
  if (!record) {
    const installed = await installJar(LEGACY_JAR)
    check('legacy 1.0.0 JAR installs on Halo 2.27.3', installed.status === 200 && installed.data?.spec?.version === '1.0.0', `${installed.status} ${installed.text.slice(0, 180)}`)
    await ensureEnabled()
  } else if (record.spec?.version !== '1.0.0') {
    throw new Error(`Legacy fixture requires 1.0.0, found ${record.spec?.version}`)
  }
  record = await waitFor('legacy plugin STARTED', async () => {
    const item = await pluginRecord()
    return item?.status?.phase === 'STARTED' ? item : null
  })
  check('legacy plugin starts on Halo 2.27.3', record?.status?.phase === 'STARTED', record?.status?.phase)

  const token = String(Date.now())
  const channels = await api('GET', `${PUBLIC}/channels`)
  check('legacy public channel exists', channels.status === 200 && channels.data.items.some((item) => item.name === 'public'))

  const guestResponse = await api('POST', `${PUBLIC}/guest-sessions`, { auth: null, body: { nickname: 'LegacyGuest' } })
  const guestCookie = setGuestCookie(guestResponse)
  check('legacy guest session created', guestResponse.status === 200 && Boolean(guestCookie), guestResponse.status)
  const guestMsg = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: null, cookie: guestCookie, body: { content: `LEGACY-GUEST-MSG-${token} old guest message` } })
  check('legacy guest message created', guestMsg.status === 201 && Boolean(guestMsg.data?.name), guestMsg.status)
  const adminMsg = await api('POST', `${PUBLIC}/channels/public/messages`, { body: { content: `LEGACY-ADMIN-MSG-${token} old admin message` } })
  check('legacy admin message created', adminMsg.status === 201 && Boolean(adminMsg.data?.name), adminMsg.status)

  const groupResponse = await api('POST', `${ADMIN}/channels`, {
    body: { type: 'GROUP', displayName: 'Legacy Inherited Group', description: 'Must survive direct upgrade', visibility: 'AUTHENTICATED', postPolicy: 'AUTHENTICATED', composerMode: 'INHERIT', members: [] },
  })
  check('legacy group created', groupResponse.status === 201 && Boolean(groupResponse.data?.name), `${groupResponse.status} ${groupResponse.text.slice(0, 120)}`)
  const groupName = groupResponse.data.name
  const groupMsg = await api('POST', `${PUBLIC}/channels/${groupName}/messages`, { body: { content: `LEGACY-GROUP-MSG-${token} old group message` } })
  check('legacy group message created', groupMsg.status === 201, groupMsg.status)
  const announcement = await api('POST', `${ADMIN}/channels/${groupName}/announcement`, { body: { content: `旧版公告-${token}` } })
  check('legacy announcement created', announcement.status === 200, announcement.status)

  const legacyFile = path.join(WORKSPACE, '.dev', 'legacy-upload.txt')
  fs.writeFileSync(legacyFile, `LEGACY-FILE-Content-${token}`, 'utf8')
  const uploaded = await upload(`${PUBLIC}/channels/public/files`, legacyFile, 'legacy-upload.txt', { caption: `legacy caption ${token}` })
  check('legacy file uploaded', uploaded.status === 201 && uploaded.data?.attachments?.length === 1, `${uploaded.status} ${uploaded.text.slice(0, 160)}`)

  const configResponse = await api('GET', `${CONSOLE}/plugins/halo-chat/json-config`)
  const config = configResponse.data
  config.general.guestEnabled = true
  config.general.guestUploadEnabled = false
  config.general.guestNameMaxLength = 24
  config.general.messageMaxLength = 2345
  config.general.guestRateLimit = 33
  config.general.userRateLimit = 77
  config.files.maxFileSizeMb = 77
  config.files.maxTotalSizeMb = 512
  config.files.expireDays = 3
  config.composer.mode = 'BUILTIN'
  const configPut = await api('PUT', `${CONSOLE}/plugins/halo-chat/json-config`, { body: config })
  check('legacy custom settings stored', configPut.status === 204, configPut.status)

  const fixture = {
    token,
    guestCookie,
    guestId: guestResponse.data.guestId,
    guestMessage: guestMsg.data.name,
    adminMessage: adminMsg.data.name,
    groupName,
    groupMessage: groupMsg.data.name,
    fileRef: uploaded.data.attachments[0].fileRef,
    fileName: uploaded.data.attachments[0].name,
    fileMessage: uploaded.data.name,
    legacyConfig: {
      guestEnabled: true,
      guestUploadEnabled: false,
      guestNameMaxLength: 24,
      messageMaxLength: 2345,
      guestRateLimit: 33,
      userRateLimit: 77,
      maxFileSizeMb: 77,
      maxTotalSizeMb: 512,
      expireDays: 3,
      composerMode: 'BUILTIN',
    },
  }
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true })
  fs.writeFileSync(FIXTURE, JSON.stringify(fixture, null, 2), 'utf8')
  console.log(`Fixture saved to ${FIXTURE}`)
}

async function upgradeFinal() {
  if (!fs.existsSync(FINAL_JAR)) throw new Error(`Missing final JAR ${FINAL_JAR}`)
  const before = await pluginRecord()
  check('legacy plugin is STARTED before upgrade', before?.status?.phase === 'STARTED' && before?.spec?.version === '1.0.0', `${before?.spec?.version} ${before?.status?.phase}`)
  const response = await upload(`${CONSOLE}/plugins/halo-chat/upgrade`, FINAL_JAR, path.basename(FINAL_JAR))
  check('Halo upgrade endpoint accepts final JAR', response.status === 200 && response.data?.spec?.version === VERSION, `${response.status} ${response.text.slice(0, 180)}`)
  const record = await waitFor('upgraded plugin STARTED with new runtime active', newPluginReady, 120000)
  check('upgraded plugin is STARTED', record?.status?.phase === 'STARTED', record?.status?.phase)
  check('upgraded plugin metadata uses mine-dsa', record?.spec?.author?.name === 'mine-dsa' && record?.spec?.homepage === 'https://github.com/Mine-dsa/halo-chat')
  check('upgraded plugin requires Halo 2.27.3 baseline', record?.spec?.requires === '>=2.27.3', record?.spec?.requires)
}

async function upgradeRunning() {
  if (!fs.existsSync(FINAL_JAR)) throw new Error(`Missing final JAR ${FINAL_JAR}`)
  const before = await pluginRecord()
  check('running plugin is STARTED before hot upgrade', before?.status?.phase === 'STARTED', `${before?.spec?.version} ${before?.status?.phase}`)
  const response = await upload(`${CONSOLE}/plugins/halo-chat/upgrade`, FINAL_JAR, path.basename(FINAL_JAR))
  check(`Halo hot upgrade accepts ${VERSION} JAR`, response.status === 200 && response.data?.spec?.version === VERSION, `${response.status} ${response.text.slice(0, 180)}`)
  const record = await waitFor(`plugin ${VERSION} STARTED with new runtime active`, newPluginReady, 120000)
  check('hot-upgraded plugin is STARTED and new runtime responds', record?.status?.phase === 'STARTED' && record?.spec?.version === VERSION, `${record?.spec?.version} ${record?.status?.phase}`)
}

async function verifyUpgrade() {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  const record = await waitFor(`plugin ${VERSION} STARTED with new runtime active`, newPluginReady, 60000)
  check(`plugin reports version ${VERSION} STARTED`, record?.status?.phase === 'STARTED' && record?.spec?.version === VERSION)
  check('plugin metadata/integrity', record?.spec?.author?.name === 'mine-dsa' && record?.spec?.requires === '>=2.27.3' && record?.spec?.displayName === '聊天频道')

  const guestMe = await api('GET', `${PUBLIC}/me`, { auth: null, cookie: fixture.guestCookie })
  check('legacy signed guest cookie survives upgrade', guestMe.status === 200 && guestMe.data?.type === 'GUEST' && guestMe.data?.displayName === 'LegacyGuest', JSON.stringify(guestMe.data))
  const me = await api('GET', `${PUBLIC}/me`)
  check('new sync defaults fill legacy config gaps', me.data?.initialMessageWindow === 16 && me.data?.historyBatchSize === 20, JSON.stringify({ initial: me.data?.initialMessageWindow, history: me.data?.historyBatchSize }))

  const settings = await settingsSnapshot()
  const old = fixture.legacyConfig
  check('legacy general settings preserved', settings.general.guestNameMaxLength === old.guestNameMaxLength && settings.general.messageMaxLength === old.messageMaxLength && settings.general.guestRateLimit === old.guestRateLimit && settings.general.userRateLimit === old.userRateLimit, JSON.stringify(settings.general))
  check('legacy file settings preserved', settings.files.maxFileSizeMb === old.maxFileSizeMb && settings.files.maxTotalSizeMb === old.maxTotalSizeMb && settings.files.expireDays === old.expireDays, JSON.stringify(settings.files))
  check('legacy composer mode preserved', settings.composer.mode === old.composerMode)

  const history = await api('GET', `${PUBLIC}/channels/public/messages?limit=50`)
  const ids = (history.data?.items || []).map((item) => item.name)
  check('legacy public guest message inherited', ids.includes(fixture.guestMessage))
  check('legacy public admin message inherited', ids.includes(fixture.adminMessage))
  check('legacy file message inherited', ids.includes(fixture.fileMessage))
  const guestView = history.data?.items?.find((item) => item.name === fixture.guestMessage)
  check('inherited guest message keeps sender snapshot', guestView?.senderType === 'GUEST' && guestView?.senderDisplayName === 'LegacyGuest')

  const group = await api('GET', `${PUBLIC}/channels/${fixture.groupName}`)
  check('legacy group metadata inherited', group.status === 200 && group.data?.displayName === 'Legacy Inherited Group' && group.data?.description === 'Must survive direct upgrade', `${group.status} ${JSON.stringify(group.data)}`)
  check('legacy group announcement inherited', group.data?.announcement?.content === `旧版公告-${fixture.token}`)
  const groupHistory = await api('GET', `${PUBLIC}/channels/${fixture.groupName}/messages?limit=20`)
  check('legacy group message inherited', groupHistory.data?.items?.some((item) => item.name === fixture.groupMessage))

  const download = await fetch(`${BASE}${PUBLIC}/files/${fixture.fileRef}`)
  const downloadedText = await download.text()
  check('legacy file bytes inherited', download.status === 200 && downloadedText === `LEGACY-FILE-Content-${fixture.token}`, `${download.status} ${downloadedText.slice(0, 80)}`)
  check('file response has hardened headers', download.headers.get('x-content-type-options') === 'nosniff' && download.headers.get('content-security-policy')?.includes('sandbox') && download.headers.get('cache-control')?.includes('no-store') && download.headers.get('content-disposition')?.startsWith('attachment'), JSON.stringify({ ct: download.headers.get('content-type'), cd: download.headers.get('content-disposition') }))

  const upgradedText = `POST-UPGRADE-MSG-${fixture.token}`
  const guestSend = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: null, cookie: fixture.guestCookie, body: { content: upgradedText } })
  check('legacy guest can still send after upgrade', guestSend.status === 201 && guestSend.data?.content === upgradedText, `${guestSend.status} ${guestSend.text.slice(0, 120)}`)
  const groupSend = await api('POST', `${PUBLIC}/channels/${fixture.groupName}/messages`, { body: { content: `POST-UPGRADE-GROUP-${fixture.token}` } })
  check('legacy group accepts new messages after upgrade', groupSend.status === 201, groupSend.status)

  const next = clone(settings)
  next.general.initialMessageWindow = 12
  next.general.historyBatchSize = 15
  next.general.guestNameMaxLength = 25
  const saved = await putSettings(next)
  check('new admin settings endpoint updates inherited config', saved.status === 200 && saved.data?.general?.initialMessageWindow === 12 && saved.data?.general?.historyBatchSize === 15, `${saved.status} ${saved.text.slice(0, 160)}`)
  const refreshed = await waitForSettings((data) => data?.initialMessageWindow === 12 && data?.historyBatchSize === 15 && data?.guestNameMaxLength === 25)
  check('updated sync window reaches public /me', refreshed.initialMessageWindow === 12 && refreshed.historyBatchSize === 15 && refreshed.guestNameMaxLength === 25)
  const store = await api('GET', `${ADMIN}/overview`)
  check('overview counts inherited data after upgrade', store.status === 200 && store.data?.channelCount >= 2 && store.data?.messageCount >= 4 && store.data?.fileCount >= 1, JSON.stringify({ channels: store.data?.channelCount, messages: store.data?.messageCount, files: store.data?.fileCount }))
  const result = { command, base: BASE, time: new Date().toISOString(), passed, failed, results }
  fs.mkdirSync(RESULT_DIR, { recursive: true })
  fs.writeFileSync(path.join(RESULT_DIR, `chat-${VERSION}-upgrade-result.json`), JSON.stringify(result, null, 2), 'utf8')
}

async function legacySpotAfterHotUpgrade() {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'))
  const record = await waitFor(`plugin ${VERSION} STARTED with new runtime active`, newPluginReady, 60000)
  check('legacy-origin instance runs final plugin version', record?.status?.phase === 'STARTED' && record?.spec?.version === VERSION, `${record?.spec?.version} ${record?.status?.phase}`)
  const guestMe = await api('GET', `${PUBLIC}/me`, { auth: null, cookie: fixture.guestCookie })
  check('signed guest cookie from the 1.0.0 era still resolves after final hot upgrade', guestMe.data?.type === 'GUEST' && guestMe.data?.displayName === 'LegacyGuest', JSON.stringify(guestMe.data))
  const settings = await settingsSnapshot()
  check(
    'legacy custom limits survive final hot upgrade',
    settings.general.messageMaxLength === 2345 &&
      settings.general.guestRateLimit === 33 &&
      settings.general.userRateLimit === 77 &&
      settings.files.maxFileSizeMb === 77 &&
      settings.files.maxTotalSizeMb === 512 &&
      settings.files.expireDays === 3,
    JSON.stringify(settings),
  )
  check('sync settings changed on the legacy-origin instance remain applied', settings.general.initialMessageWindow === 12 && settings.general.historyBatchSize === 15 && settings.general.guestNameMaxLength === 25, JSON.stringify(settings.general))
  const history = await api('GET', `${PUBLIC}/channels/public/messages?limit=50`)
  const ids = (history.data?.items || []).map((item) => item.name)
  check('legacy guest/admin/file messages all present after final hot upgrade', ids.includes(fixture.guestMessage) && ids.includes(fixture.adminMessage) && ids.includes(fixture.fileMessage))
  const group = await api('GET', `${PUBLIC}/channels/${fixture.groupName}`)
  check('legacy group and announcement present after final hot upgrade', group.status === 200 && group.data?.displayName === 'Legacy Inherited Group' && group.data?.announcement?.content === `旧版公告-${fixture.token}`, `${group.status} ${group.text.slice(0, 180)}`)
  const download = await fetch(`${BASE}${PUBLIC}/files/${fixture.fileRef}`)
  const text = await download.text()
  check('legacy uploaded file bytes intact after final hot upgrade', download.status === 200 && text === `LEGACY-FILE-Content-${fixture.token}`, `${download.status} ${text.slice(0, 80)}`)
  const sendToken = `FINAL-201-LEGACY-GUEST-${Date.now()}`
  const send = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: null, cookie: fixture.guestCookie, body: { content: sendToken } })
  check('legacy guest can send new messages on final runtime', send.status === 201 && send.data?.content === sendToken, `${send.status} ${send.text.slice(0, 140)}`)
  const result = { command: 'legacy-spot-after-hot-upgrade', version: VERSION, base: BASE, time: new Date().toISOString(), passed, failed, results }
  fs.writeFileSync(path.join(RESULT_DIR, `chat-${VERSION}-legacy-hotupgrade-result.json`), JSON.stringify(result, null, 2), 'utf8')
}

async function installFinal() {
  let record = await pluginRecord()
  if (record?.spec?.version === VERSION) {
    await ensureEnabled()
  } else if (record) {
    const upgraded = await upload(`${CONSOLE}/plugins/halo-chat/upgrade`, FINAL_JAR, path.basename(FINAL_JAR))
    check('existing record upgraded to final JAR', upgraded.status === 200, upgraded.status)
  } else {
    const installed = await installJar(FINAL_JAR)
    check(`final ${VERSION} JAR uploads on clean Halo`, installed.status === 200 && installed.data?.spec?.version === VERSION, `${installed.status} ${installed.text.slice(0, 200)}`)
    await ensureEnabled()
  }
  record = await waitFor('final plugin STARTED with new runtime active', newPluginReady, 120000)
  check('final plugin starts on clean Halo', record?.status?.phase === 'STARTED')
  check('final plugin has corrected metadata', record?.spec?.author?.name === 'mine-dsa' && record?.spec?.requires === '>=2.27.3' && record?.spec?.displayName === '聊天频道')
}

async function freshTest() {
  check('Halo 2.27.3 health endpoint responds', (await api('GET', '/actuator/health')).status === 200)
  const page = await api('GET', '/plugins/halo-chat/', { auth: null })
  check('new standalone page is served', page.status === 200 && page.data.includes('/plugins/halo-chat/assets/web/assets/') && page.data.includes('assets/index-'))
  check('standalone page sends security headers', page.headers.get('content-security-policy')?.includes("default-src 'self'") && page.headers.get('x-content-type-options') === 'nosniff' && page.headers.get('referrer-policy') === 'same-origin', page.headers.get('content-security-policy'))

  const adminMe = await api('GET', `${PUBLIC}/me`)
  check('super admin resolves as USER with canManage', adminMe.data?.type === 'USER' && adminMe.data?.canManage === true)
  check('sync defaults are 16 / 20 messages', adminMe.data?.initialMessageWindow === 16 && adminMe.data?.historyBatchSize === 20)
  const anonMe = await api('GET', `${PUBLIC}/me`, { auth: null })
  check('anonymous identity resolves', anonMe.data?.type === 'ANONYMOUS')
  const anonAdmin = await api('GET', `${ADMIN}/overview`, { auth: null, redirect: 'manual' })
  check('anonymous cannot access admin API', [302, 401, 403].includes(anonAdmin.status) && !anonAdmin.data?.channelCount, anonAdmin.status)

  const suffix = String(Date.now()).slice(-6)
  const aliceName = `qaalice${suffix}`
  const bobName = `qabob${suffix}`
  const managerName = `qamanager${suffix}`
  const accounts = [
    { name: aliceName, displayName: 'QA Alice', email: `${aliceName}@example.com`, password: 'Alice@12345' },
    { name: bobName, displayName: 'QA Bob', email: `${bobName}@example.com`, password: 'Bob@12345' },
    { name: managerName, displayName: 'QA Chat Manager', email: `${managerName}@example.com`, password: 'Manager@12345' },
  ]
  for (const account of accounts) {
    const created = await api('POST', `${CONSOLE}/users`, { body: account })
    check(`create ordinary user ${account.displayName}`, created.status === 200 && created.data?.metadata?.name === account.name, `${created.status} ${created.text.slice(0, 160)}`)
  }
  const aliceAuth = `${aliceName}:Alice@12345`
  const bobAuth = `${bobName}:Bob@12345`
  const managerAuth = `${managerName}:Manager@12345`
  await sleep(1000)

  const aliceMe = await api('GET', `${PUBLIC}/me`, { auth: aliceAuth })
  check('ordinary signed-in user resolves through public API', aliceMe.status === 200 && aliceMe.data?.type === 'USER' && aliceMe.data?.canManage === false, JSON.stringify(aliceMe.data))
  const aliceAdmin = await api('GET', `${ADMIN}/overview`, { auth: aliceAuth })
  check('ordinary user cannot access admin API', aliceAdmin.status === 403, aliceAdmin.status)

  const binding = await api('POST', `${CONSOLE}/users/${managerName}/permissions`, {
    body: { roles: ['halo-chat-role-manage'] },
  })
  check('bind delegated chat-manage role template to test user', binding.status === 200 || binding.status === 201, `${binding.status} ${binding.text.slice(0, 200)}`)
  const managerMe = await waitFor('delegated manager permission cache', async () => {
    const response = await api('GET', `${PUBLIC}/me`, { auth: managerAuth })
    return response.data?.canManage === true ? response.data : null
  }, 12000).catch(() => null)
  check('delegated chat manager sees plugin manage permission', managerMe?.canManage === true, JSON.stringify(managerMe))
  const managerOverview = await api('GET', `${ADMIN}/overview`, { auth: managerAuth })
  check('delegated chat manager can read overview', managerOverview.status === 200 && managerOverview.data?.channelCount >= 1, `${managerOverview.status} ${managerOverview.text.slice(0, 160)}`)
  const managerSettings = await api('GET', `${ADMIN}/settings`, { auth: managerAuth })
  check('delegated chat manager can read settings', managerSettings.status === 200 && Boolean(managerSettings.data?.settings), managerSettings.status)
  const managerUsers = await api('GET', `${ADMIN}/users?keyword=${aliceName}`, { auth: managerAuth })
  check('delegated manager user search works and hides email', managerUsers.status === 200 && managerUsers.data?.items?.some((user) => user.name === aliceName) && managerUsers.data?.items?.every((user) => !('email' in user)), `${managerUsers.status} ${managerUsers.text.slice(0, 160)}`)
  const managerStorage = await api('GET', `${ADMIN}/storage`, { auth: managerAuth })
  check('delegated manager storage stats omit server paths', managerStorage.status === 200 && !('storageRoot' in (managerStorage.data || {})), `${managerStorage.status} ${managerStorage.text.slice(0, 160)}`)
  const managerFiles = await api('GET', `${ADMIN}/files?page=1&size=20`, { auth: managerAuth })
  check('delegated manager can list files', managerFiles.status === 200 && Array.isArray(managerFiles.data?.items), managerFiles.status)
  const managerCleanup = await api('POST', `${ADMIN}/maintenance`, { auth: managerAuth })
  check('delegated manager can run maintenance cleanup', managerCleanup.status === 200 && typeof managerCleanup.data?.expiredFiles === 'number', `${managerCleanup.status} ${managerCleanup.text.slice(0, 160)}`)

  // Channel lifecycle with the delegated role exercises every RBAC resource rule.
  const createdChannel = await api('POST', `${ADMIN}/channels`, {
    auth: managerAuth,
    body: { type: 'TOPIC', displayName: `QA Lifecycle ${suffix}`, description: 'created by delegated manager', visibility: 'EVERYONE', postPolicy: 'EVERYONE', composerMode: 'INHERIT', members: [] },
  })
  check('delegated manager creates channel', createdChannel.status === 201 && createdChannel.data?.name, `${createdChannel.status} ${createdChannel.text.slice(0, 180)}`)
  const tempChannel = createdChannel.data.name
  const tempName = `QA Lifecycle Renamed ${suffix}`
  const fullEdit = await api('PATCH', `${ADMIN}/channels/${tempChannel}`, {
    auth: managerAuth,
    body: {
      type: 'GROUP',
      displayName: tempName,
      description: 'full edit: type, name, description, visibility, posting, composer, members',
      visibility: 'MEMBERS',
      postPolicy: 'MEMBERS',
      composerMode: 'HALO_COMMENT',
      members: [aliceName, bobName],
    },
  })
  check(
    'editing channel persists type and every editable field',
    fullEdit.status === 200 &&
      fullEdit.data?.type === 'GROUP' &&
      fullEdit.data?.displayName === tempName &&
      fullEdit.data?.description === 'full edit: type, name, description, visibility, posting, composer, members' &&
      fullEdit.data?.visibility === 'MEMBERS' &&
      fullEdit.data?.postPolicy === 'MEMBERS' &&
      fullEdit.data?.composerMode === 'HALO_COMMENT' &&
      fullEdit.data?.members?.includes(aliceName) &&
      fullEdit.data?.members?.includes(bobName),
    `${fullEdit.status} ${fullEdit.text.slice(0, 360)}`,
  )
  const persistedAfterEdit = await api('GET', `${ADMIN}/channels`, { auth: managerAuth })
  const persistedChannel = persistedAfterEdit.data?.items?.find((item) => item.name === tempChannel)
  check(
    'channel type change survives an independent admin re-read',
    persistedChannel?.type === 'GROUP' && persistedChannel?.composerMode === 'HALO_COMMENT' && persistedChannel?.members?.length === 2,
    JSON.stringify(persistedChannel),
  )
  const partialEdit = await api('PATCH', `${ADMIN}/channels/${tempChannel}`, {
    auth: managerAuth,
    body: { description: 'partial update only touches description' },
  })
  check(
    'partial channel PATCH does not reset omitted type, permissions, composer or members',
    partialEdit.status === 200 &&
      partialEdit.data?.description === 'partial update only touches description' &&
      partialEdit.data?.type === 'GROUP' &&
      partialEdit.data?.displayName === tempName &&
      partialEdit.data?.visibility === 'MEMBERS' &&
      partialEdit.data?.postPolicy === 'MEMBERS' &&
      partialEdit.data?.composerMode === 'HALO_COMMENT' &&
      partialEdit.data?.members?.length === 2,
    `${partialEdit.status} ${partialEdit.text.slice(0, 360)}`,
  )
  const promoteToPublic = await api('PATCH', `${ADMIN}/channels/${tempChannel}`, {
    auth: managerAuth,
    body: { type: 'PUBLIC' },
  })
  check('ordinary channel cannot be promoted to built-in PUBLIC type', promoteToPublic.status === 400, `${promoteToPublic.status} ${promoteToPublic.text.slice(0, 160)}`)
  const memberRead = await api('GET', `${PUBLIC}/channels/${tempChannel}`, { auth: aliceAuth })
  check('edited members-only channel exposes new GROUP type and two members to a member', memberRead.status === 200 && memberRead.data?.type === 'GROUP' && memberRead.data?.memberCount === 2, `${memberRead.status} ${memberRead.text.slice(0, 220)}`)

  const allBeforeProtectedEdit = await api('GET', `${ADMIN}/channels`, { auth: managerAuth })
  const publicOriginal = allBeforeProtectedEdit.data?.items?.find((item) => item.name === 'public')
  const protectedEdit = await api('PATCH', `${ADMIN}/channels/public`, {
    auth: managerAuth,
    body: {
      type: 'PUBLIC',
      displayName: `公共频道 QA ${suffix}`,
      description: 'protected public channel metadata edit',
      visibility: 'EVERYONE',
      postPolicy: 'EVERYONE',
      composerMode: 'BUILTIN',
      members: [],
    },
  })
  check(
    'protected public channel accepts metadata edits when its true PUBLIC type is sent',
    protectedEdit.status === 200 &&
      protectedEdit.data?.type === 'PUBLIC' &&
      protectedEdit.data?.displayName === `公共频道 QA ${suffix}` &&
      protectedEdit.data?.description === 'protected public channel metadata edit' &&
      protectedEdit.data?.composerMode === 'BUILTIN',
    `${protectedEdit.status} ${protectedEdit.text.slice(0, 260)}`,
  )
  const publicTypeChange = await api('PATCH', `${ADMIN}/channels/public`, { auth: managerAuth, body: { type: 'GROUP' } })
  const afterRejectedType = await api('GET', `${ADMIN}/channels`, { auth: managerAuth })
  const publicAfterRejectedType = afterRejectedType.data?.items?.find((item) => item.name === 'public')
  check('built-in public channel still rejects changing its unique PUBLIC type', publicTypeChange.status === 400 && publicAfterRejectedType?.type === 'PUBLIC', `${publicTypeChange.status} ${publicTypeChange.text.slice(0, 140)}`)

  // The user explicitly requires public-channel visibility and posting policy to be editable.
  const restrictPublic = await api('PATCH', `${ADMIN}/channels/public`, {
    auth: managerAuth,
    body: {
      type: 'PUBLIC',
      visibility: 'AUTHENTICATED',
      postPolicy: 'MEMBERS',
      members: [aliceName],
    },
  })
  check(
    'built-in public channel accepts visibility/postPolicy/member edits while retaining PUBLIC type',
    restrictPublic.status === 200 &&
      restrictPublic.data?.type === 'PUBLIC' &&
      restrictPublic.data?.visibility === 'AUTHENTICATED' &&
      restrictPublic.data?.postPolicy === 'MEMBERS' &&
      restrictPublic.data?.members?.includes(aliceName),
    `${restrictPublic.status} ${restrictPublic.text.slice(0, 280)}`,
  )
  const publicRestrictedRead = await api('GET', `${ADMIN}/channels`, { auth: managerAuth })
  const publicRestricted = publicRestrictedRead.data?.items?.find((item) => item.name === 'public')
  check(
    'restricted public-channel policies survive independent admin re-read',
    publicRestricted?.type === 'PUBLIC' &&
      publicRestricted?.visibility === 'AUTHENTICATED' &&
      publicRestricted?.postPolicy === 'MEMBERS' &&
      publicRestricted?.members?.includes(aliceName),
    JSON.stringify(publicRestricted),
  )
  const anonRestricted = await api('GET', `${PUBLIC}/channels/public`, { auth: null })
  const anonRestrictedList = await api('GET', `${PUBLIC}/channels`, { auth: null })
  check(
    'anonymous visitors can no longer read a restricted public channel or see it in their channel list',
    anonRestricted.status === 403 && !anonRestrictedList.data?.items?.some((item) => item.name === 'public'),
    `${anonRestricted.status} visible=${anonRestrictedList.data?.items?.map((item) => item.name).join(',')}`,
  )
  const bobReadRestrictedPublic = await api('GET', `${PUBLIC}/channels/public`, { auth: bobAuth })
  const bobPostRestrictedPublic = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: bobAuth, body: { content: `BOB-SHOULD-NOT-POST-${suffix}` } })
  const alicePostRestrictedPublic = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: aliceAuth, body: { content: `MEMBER-PUBLIC-POST-${suffix}` } })
  check(
    'public-channel viewer policy allows signed-in reads while posting policy rejects non-members and allows listed members',
    bobReadRestrictedPublic.status === 200 && bobPostRestrictedPublic.status === 403 && alicePostRestrictedPublic.status === 201,
    `bobRead=${bobReadRestrictedPublic.status} bobPost=${bobPostRestrictedPublic.status} alicePost=${alicePostRestrictedPublic.status}`,
  )
  if (alicePostRestrictedPublic.status === 201) {
    await api('DELETE', `${ADMIN}/messages/${alicePostRestrictedPublic.data.name}`, { auth: managerAuth })
  }
  const membersOnlyPublic = await api('PATCH', `${ADMIN}/channels/public`, {
    auth: managerAuth,
    body: { type: 'PUBLIC', visibility: 'MEMBERS', postPolicy: 'EVERYONE', members: [aliceName] },
  })
  const bobMembersOnlyRead = await api('GET', `${PUBLIC}/channels/public`, { auth: bobAuth })
  const aliceMembersOnlyRead = await api('GET', `${PUBLIC}/channels/public`, { auth: aliceAuth })
  check(
    'members-only visibility on the built-in public channel is enforced even with postPolicy EVERYONE',
    membersOnlyPublic.status === 200 &&
      membersOnlyPublic.data?.visibility === 'MEMBERS' &&
      membersOnlyPublic.data?.postPolicy === 'EVERYONE' &&
      bobMembersOnlyRead.status === 403 &&
      aliceMembersOnlyRead.status === 200,
    `edit=${membersOnlyPublic.status} bob=${bobMembersOnlyRead.status} alice=${aliceMembersOnlyRead.status}`,
  )
  const restorePublic = await api('PATCH', `${ADMIN}/channels/public`, {
    auth: managerAuth,
    body: {
      type: 'PUBLIC',
      displayName: publicOriginal?.displayName || '公共频道',
      description: publicOriginal?.description || '',
      visibility: 'EVERYONE',
      postPolicy: 'EVERYONE',
      composerMode: publicOriginal?.composerMode || 'INHERIT',
      members: [],
    },
  })
  check('protected public channel restored after edit checks', restorePublic.status === 200 && restorePublic.data?.type === 'PUBLIC' && restorePublic.data?.displayName === publicOriginal?.displayName, `${restorePublic.status} ${restorePublic.text.slice(0, 200)}`)
  const announcement = await api('POST', `${ADMIN}/channels/${tempChannel}/announcement`, { auth: managerAuth, body: { content: `QA announcement ${suffix}` } })
  check('delegated manager updates announcement', announcement.status === 200 && announcement.data?.announcement?.content === `QA announcement ${suffix}`, `${announcement.status} ${announcement.text.slice(0, 160)}`)
  const annCleared = await api('DELETE', `${ADMIN}/channels/${tempChannel}/announcement`, { auth: managerAuth })
  check('delegated manager clears announcement', annCleared.status === 200 && !annCleared.data?.announcement, annCleared.status)
  const asUser = await api('POST', `${ADMIN}/channels/${tempChannel}/messages/as-user`, { auth: managerAuth, body: { username: aliceName, content: `ADMIN-AS-USER-${suffix}` } })
  check('delegated manager sends as a user', asUser.status === 201 && asUser.data?.onBehalf === true && asUser.data?.source === 'ADMIN', `${asUser.status} ${asUser.text.slice(0, 160)}`)
  const aliceCannotEditImpersonated = await api('PATCH', `${PUBLIC}/messages/${asUser.data.name}`, { auth: aliceAuth, body: { content: 'hijack' } })
  check('target user cannot edit admin-impersonated message', aliceCannotEditImpersonated.status === 403, aliceCannotEditImpersonated.status)
  const adminEdit = await api('PATCH', `${ADMIN}/messages/${asUser.data.name}`, { auth: managerAuth, body: { content: `ADMIN-EDITED-${suffix}` } })
  check('delegated manager edits message', adminEdit.status === 200 && adminEdit.data?.content === `ADMIN-EDITED-${suffix}`, `${adminEdit.status} ${adminEdit.text.slice(0, 160)}`)
  const managerMessages = await api('GET', `${ADMIN}/channels/${tempChannel}/messages?page=1&size=20&source=ADMIN&keyword=ADMIN-EDITED`, { auth: managerAuth })
  check('admin message search and source filter work', managerMessages.status === 200 && managerMessages.data?.total === 1 && managerMessages.data?.items?.[0]?.name === asUser.data.name, `${managerMessages.status} ${managerMessages.text.slice(0, 240)}`)
  const adminDelete = await api('DELETE', `${ADMIN}/messages/${asUser.data.name}`, { auth: managerAuth })
  check('delegated manager deletes message', adminDelete.status === 204, adminDelete.status)
  const cleared = await api('DELETE', `${ADMIN}/channels/${tempChannel}/messages`, { auth: managerAuth })
  check('delegated manager clears channel messages', cleared.status === 204, cleared.status)
  const dissolved = await api('DELETE', `${ADMIN}/channels/${tempChannel}`, { auth: managerAuth })
  check('delegated manager dissolves channel', dissolved.status === 204, dissolved.status)
  const afterDissolve = await api('GET', `${PUBLIC}/channels/${tempChannel}`, { auth: managerAuth })
  check('dissolved channel no longer readable', afterDissolve.status === 404, afterDissolve.status)

  // Guest creation, reserved names and posting.
  const guestA = await api('POST', `${PUBLIC}/guest-sessions`, { auth: null, headers: { 'X-Forwarded-For': '203.0.113.31' }, body: { nickname: '新鲜游客' } })
  const cookieA = setGuestCookie(guestA)
  check('guest session created with signed cookie', guestA.status === 200 && cookieA && cookieA.length > 20, guestA.status)
  const guestMe = await api('GET', `${PUBLIC}/me`, { auth: null, cookie: cookieA })
  check('guest identity resolved from signed cookie', guestMe.data?.type === 'GUEST' && guestMe.data?.displayName === '新鲜游客')
  const spoofAdmin = await api('POST', `${PUBLIC}/guest-sessions`, { auth: null, headers: { 'X-Forwarded-For': '203.0.113.32' }, body: { nickname: 'admin' } })
  check('reserved guest nickname is rejected', spoofAdmin.status === 400, spoofAdmin.status)
  const spoofSystem = await api('POST', `${PUBLIC}/guest-sessions`, { auth: null, headers: { 'X-Forwarded-For': '203.0.113.33' }, body: { nickname: '管理员' } })
  check('reserved Chinese guest nickname is rejected', spoofSystem.status === 400, spoofSystem.status)
  const anonSend = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: null, body: { content: 'anonymous without guest cookie' } })
  check('anonymous without guest session cannot send', anonSend.status === 401, anonSend.status)
  const guestSend = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: null, cookie: cookieA, body: { content: `GUEST-OK-${suffix}` } })
  check('valid guest can send to public channel', guestSend.status === 201 && guestSend.data?.senderType === 'GUEST', `${guestSend.status} ${guestSend.text.slice(0, 160)}`)

  // Channel-level IDOR/visibility checks.
  const authReadChannel = await api('POST', `${ADMIN}/channels`, {
    body: { type: 'GROUP', displayName: `QA Auth Read ${suffix}`, description: 'guest must not post', visibility: 'AUTHENTICATED', postPolicy: 'EVERYONE', composerMode: 'INHERIT', members: [] },
  })
  check('create AUTHENTICATED channel with broad post policy for negative test', authReadChannel.status === 201, authReadChannel.status)
  const guestIntoAuth = await api('POST', `${PUBLIC}/channels/${authReadChannel.data.name}/messages`, { auth: null, cookie: cookieA, body: { content: 'guest should not bypass visibility' } })
  check('guest cannot post to authenticated channel despite postPolicy=EVERYONE', guestIntoAuth.status === 403, guestIntoAuth.status)
  const membersChannel = await api('POST', `${ADMIN}/channels`, {
    body: { type: 'GROUP', displayName: `QA Members ${suffix}`, description: 'private members only', visibility: 'MEMBERS', postPolicy: 'MEMBERS', composerMode: 'INHERIT', members: [aliceName] },
  })
  check('create MEMBERS channel with alice', membersChannel.status === 201 && membersChannel.data?.members?.includes(aliceName), `${membersChannel.status} ${membersChannel.text.slice(0, 160)}`)
  const bobRead = await api('GET', `${PUBLIC}/channels/${membersChannel.data.name}/messages?limit=5`, { auth: bobAuth })
  check('non-member cannot read members-only channel', bobRead.status === 403, bobRead.status)
  const bobPost = await api('POST', `${PUBLIC}/channels/${membersChannel.data.name}/messages`, { auth: bobAuth, body: { content: 'bob bypass' } })
  check('non-member cannot post to members-only channel', bobPost.status === 403, bobPost.status)
  const alicePost = await api('POST', `${PUBLIC}/channels/${membersChannel.data.name}/messages`, { auth: aliceAuth, body: { content: `MEMBER-ALICE-${suffix}` } })
  check('member can read/post members-only channel', alicePost.status === 201, `${alicePost.status} ${alicePost.text.slice(0, 160)}`)
  const guestReadMembers = await api('GET', `${PUBLIC}/channels/${membersChannel.data.name}`, { auth: null, cookie: cookieA })
  check('guest cannot read members-only channel metadata', guestReadMembers.status === 403, guestReadMembers.status)

  // Message ownership and edit hardening.
  const aliceMsg = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: aliceAuth, body: { content: `ALICE-ORIGINAL-${suffix}` } })
  check('ordinary user sends own message', aliceMsg.status === 201 && aliceMsg.data?.source === 'BUILTIN', aliceMsg.status)
  const bobEditAlice = await api('PATCH', `${PUBLIC}/messages/${aliceMsg.data.name}`, { auth: bobAuth, body: { content: 'bob edits alice' } })
  check('another user cannot edit message', bobEditAlice.status === 403, bobEditAlice.status)
  const bobDeleteAlice = await api('DELETE', `${PUBLIC}/messages/${aliceMsg.data.name}`, { auth: bobAuth })
  check('another user cannot delete message', bobDeleteAlice.status === 403, bobDeleteAlice.status)
  const aliceEdit = await api('PATCH', `${PUBLIC}/messages/${aliceMsg.data.name}`, { auth: aliceAuth, body: { content: `<b>ALICE-EDITED-${suffix}</b>` } })
  check('author edits own message and it becomes plain text', aliceEdit.status === 200 && aliceEdit.data?.content === `<b>ALICE-EDITED-${suffix}</b>` && aliceEdit.data?.contentType === 'TEXT' && Boolean(aliceEdit.data?.editedAt), `${aliceEdit.status} ${aliceEdit.text.slice(0, 180)}`)
  const guestDelete = await api('DELETE', `${PUBLIC}/messages/${guestSend.data.name}`, { auth: null, cookie: cookieA })
  check('guest cannot delete even own message', guestDelete.status === 401 || guestDelete.status === 403, guestDelete.status)
  const aliceDelete = await api('DELETE', `${PUBLIC}/messages/${aliceMsg.data.name}`, { auth: aliceAuth })
  check('author deletes own message', aliceDelete.status === 204, aliceDelete.status)

  // Admin validation and pagination.
  const originalSettings = await settingsSnapshot()
  const bad = clone(originalSettings)
  bad.general.initialMessageWindow = 4
  bad.general.historyBatchSize = 999
  const clamped = await putSettings(bad)
  check('server clamps out-of-range sync settings', clamped.status === 200 && clamped.data?.general?.initialMessageWindow === 5 && clamped.data?.general?.historyBatchSize === 50, `${clamped.status} ${JSON.stringify(clamped.data?.general)}`)
  const tuned = clone(clamped.data)
  tuned.general.initialMessageWindow = 8
  tuned.general.historyBatchSize = 7
  tuned.general.guestUploadEnabled = false
  const tunedSave = await putSettings(tuned)
  check('admin can tune initial window and history batch', tunedSave.status === 200 && tunedSave.data?.general?.initialMessageWindow === 8 && tunedSave.data?.general?.historyBatchSize === 7)
  const tunedMe = await waitForSettings((data) => data?.initialMessageWindow === 8 && data?.historyBatchSize === 7)
  check('tuned sync values reach public identity', tunedMe.initialMessageWindow === 8 && tunedMe.historyBatchSize === 7)
  const contradictory = clone(tunedSave.data)
  contradictory.general.guestEnabled = false
  contradictory.general.guestUploadEnabled = true
  const contradictorySave = await putSettings(contradictory)
  check(
    'server forces guest uploads off whenever guest chatting is disabled',
    contradictorySave.status === 200 &&
      contradictorySave.data?.general?.guestEnabled === false &&
      contradictorySave.data?.general?.guestUploadEnabled === false,
    `${contradictorySave.status} ${JSON.stringify(contradictorySave.data?.general)}`,
  )
  await putSettings(tunedSave.data)
  await waitForSettings((data) => data?.guestEnabled === true && data?.initialMessageWindow === 8)

  // Round-trip every editable role setting, then restore the browser-test baseline.
  const fullConfig = clone(tunedSave.data)
  fullConfig.general.guestEnabled = true
  fullConfig.general.guestUploadEnabled = true
  fullConfig.general.guestNameMaxLength = 25
  fullConfig.general.messageMaxLength = 3456
  fullConfig.general.guestRateLimit = 41
  fullConfig.general.userRateLimit = 88
  fullConfig.general.initialMessageWindow = 8
  fullConfig.general.historyBatchSize = 7
  fullConfig.files.maxFileSizeMb = 77
  fullConfig.files.maxTotalSizeMb = 512
  fullConfig.files.expireDays = 3
  fullConfig.composer.mode = 'HALO_COMMENT'
  fullConfig.messageRateLimit = { enabled: true, mode: 'ALL', maxMessages: 2 }
  const fullConfigSave = await putSettings(fullConfig)
  check(
    'admin settings endpoint persists every general/file/composer/messageRateLimit field',
    fullConfigSave.status === 200 &&
      fullConfigSave.data?.general?.guestEnabled === true &&
      fullConfigSave.data?.general?.guestUploadEnabled === true &&
      fullConfigSave.data?.general?.guestNameMaxLength === 25 &&
      fullConfigSave.data?.general?.messageMaxLength === 3456 &&
      fullConfigSave.data?.general?.guestRateLimit === 41 &&
      fullConfigSave.data?.general?.userRateLimit === 88 &&
      fullConfigSave.data?.general?.initialMessageWindow === 8 &&
      fullConfigSave.data?.general?.historyBatchSize === 7 &&
      fullConfigSave.data?.files?.maxFileSizeMb === 77 &&
      fullConfigSave.data?.files?.maxTotalSizeMb === 512 &&
      fullConfigSave.data?.files?.expireDays === 3 &&
      fullConfigSave.data?.composer?.mode === 'HALO_COMMENT' &&
      fullConfigSave.data?.messageRateLimit?.enabled === true &&
      fullConfigSave.data?.messageRateLimit?.mode === 'ALL' &&
      fullConfigSave.data?.messageRateLimit?.maxMessages === 2,
    `${fullConfigSave.status} ${fullConfigSave.text.slice(0, 420)}`,
  )
  const fullConfigMe = await waitForSettings((data) =>
    data?.guestUploadEnabled === true &&
    data?.guestNameMaxLength === 25 &&
    data?.messageMaxLength === 3456 &&
    data?.maxFileSize === 77 * 1048576 &&
    data?.maxTotalSize === 512 * 1048576 &&
    data?.expireDays === 3 &&
    data?.composerMode === 'HALO_COMMENT',
  )
  check(
    'every saved setting reaches the public identity with matching values',
    fullConfigMe.guestEnabled === true &&
      fullConfigMe.guestUploadEnabled === true &&
      fullConfigMe.composerMode === 'HALO_COMMENT' &&
      fullConfigMe.initialMessageWindow === 8 &&
      fullConfigMe.historyBatchSize === 7,
    JSON.stringify(fullConfigMe),
  )

  // Site-level message limit: ALL shares one bucket; IP isolates clients;
  // disabling bypasses both while retaining independent identity limits.
  await sleep(600)
  const all1 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, body: { content: `RATE-ALL-1-${suffix}` } })
  const all2 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, body: { content: `RATE-ALL-2-${suffix}` } })
  const all3 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: aliceAuth, body: { content: `RATE-ALL-3-${suffix}` } })
  check('ALL message limit allows exactly two messages then blocks a different sender with 429', all1.status === 201 && all2.status === 201 && all3.status === 429, `${all1.status}/${all2.status}/${all3.status} ${all3.text.slice(0, 100)}`)
  const rateFilePath = path.join(WORKSPACE, '.dev', 'qa-rate-file.txt')
  fs.writeFileSync(rateFilePath, 'RATE-LIMIT-FILE', 'utf8')
  const rateFileBlocked = await upload(`${PUBLIC}/channels/public/files`, rateFilePath, 'rate-blocked.txt', {}, aliceAuth)
  check('uploaded-file messages share the enabled message-rate bucket and are rejected before storage', rateFileBlocked.status === 429, `${rateFileBlocked.status} ${rateFileBlocked.text.slice(0, 120)}`)
  for (const item of [all1, all2]) if (item.status === 201) await api('DELETE', `${ADMIN}/messages/${item.data.name}`, { auth: ADMIN_AUTH })

  const ipMode = clone(fullConfig)
  ipMode.messageRateLimit.mode = 'IP'
  const ipModeSave = await putSettings(ipMode)
  check('message limit mode can be switched to IP and persisted', ipModeSave.status === 200 && ipModeSave.data?.messageRateLimit?.mode === 'IP' && ipModeSave.data?.messageRateLimit?.maxMessages === 2)
  await sleep(600)
  const ip1 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, body: { content: `RATE-IP-1-${suffix}` } })
  const ip2 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: aliceAuth, body: { content: `RATE-IP-2-${suffix}` } })
  const ip3 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: bobAuth, body: { content: `RATE-IP-3-${suffix}` } })
  check('IP mode shares one two-message bucket across different signed-in users on the same IP', ip1.status === 201 && ip2.status === 201 && ip3.status === 429, `${ip1.status}/${ip2.status}/${ip3.status}`)
  const otherIp1 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, headers: { 'X-Forwarded-For': '203.0.113.77' }, body: { content: `RATE-IP-OTHER-1-${suffix}` } })
  const otherIp2 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, headers: { 'X-Forwarded-For': '203.0.113.77' }, body: { content: `RATE-IP-OTHER-2-${suffix}` } })
  const otherIp3 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, headers: { 'X-Forwarded-For': '203.0.113.77' }, body: { content: `RATE-IP-OTHER-3-${suffix}` } })
  check('a different trusted-proxy client IP gets its own two-message bucket and its third message is blocked', otherIp1.status === 201 && otherIp2.status === 201 && otherIp3.status === 429, `${otherIp1.status}/${otherIp2.status}/${otherIp3.status}`)
  for (const item of [ip1, ip2, otherIp1, otherIp2]) if (item.status === 201) await api('DELETE', `${ADMIN}/messages/${item.data.name}`, { auth: ADMIN_AUTH })

  const limitOff = clone(ipMode)
  limitOff.messageRateLimit.enabled = false
  const limitOffSave = await putSettings(limitOff)
  await sleep(600)
  const off1 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, body: { content: `RATE-OFF-1-${suffix}` } })
  const off2 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, body: { content: `RATE-OFF-2-${suffix}` } })
  const off3 = await api('POST', `${PUBLIC}/channels/public/messages`, { auth: ADMIN_AUTH, body: { content: `RATE-OFF-3-${suffix}` } })
  check('disabling message rate limit bypasses full ALL/IP buckets while saving the off state', limitOffSave.status === 200 && limitOffSave.data?.messageRateLimit?.enabled === false && off1.status === 201 && off2.status === 201 && off3.status === 201, `${limitOffSave.status} sends=${off1.status}/${off2.status}/${off3.status}`)
  for (const item of [off1, off2, off3]) if (item.status === 201) await api('DELETE', `${ADMIN}/messages/${item.data.name}`, { auth: ADMIN_AUTH })

  const restoreBaseline = await putSettings(tunedSave.data)
  check('settings restore to BUILTIN browser baseline after full round-trip', restoreBaseline.status === 200 && restoreBaseline.data?.composer?.mode === 'BUILTIN' && restoreBaseline.data?.general?.guestUploadEnabled === false, `${restoreBaseline.status} ${restoreBaseline.text.slice(0, 200)}`)
  await waitForSettings((data) => data?.composerMode === 'BUILTIN' && data?.guestUploadEnabled === false && data?.messageMaxLength === 2000)

  const pagingChannel = await api('POST', `${ADMIN}/channels`, {
    body: { type: 'TOPIC', displayName: `QA Paging ${suffix}`, description: 'progressive sync test', visibility: 'EVERYONE', postPolicy: 'AUTHENTICATED', composerMode: 'INHERIT', members: [] },
  })
  check('pagination channel created', pagingChannel.status === 201, pagingChannel.status)
  const pagingName = pagingChannel.data.name
  const totalCreated = 25
  for (let index = 1; index <= totalCreated; index++) {
    const sent = await api('POST', `${PUBLIC}/channels/${pagingName}/messages`, { auth: aliceAuth, body: { content: `PAGE-${String(index).padStart(2, '0')}-${suffix}` } })
    if (sent.status !== 201) {
      check(`seed pagination message ${index}`, false, `${sent.status} ${sent.text.slice(0, 140)}`)
      break
    }
  }
  check('seeded 25 messages for progressive sync', true)
  const first = await api('GET', `${PUBLIC}/channels/${pagingName}/messages?limit=8`, { auth: aliceAuth })
  check('initial page returns only the configured 8 newest messages', first.status === 200 && first.data?.items?.length === 8 && first.data?.hasMore === true && Boolean(first.data?.nextCursor), `${first.status} len=${first.data?.items?.length} more=${first.data?.hasMore}`)
  const firstItems = first.data.items
  check('initial page is sorted oldest-to-newest for rendering', firstItems[0].content.includes('PAGE-18-') && firstItems[7].content.includes('PAGE-25-'), `${firstItems[0]?.content} .. ${firstItems[7]?.content}`)
  const seen = new Set(firstItems.map((item) => item.name))
  let cursor = first.data.nextCursor
  let hasMore = first.data.hasMore
  let pages = 1
  let overlap = false
  while (hasMore && cursor && pages < 10) {
    const older = await api('GET', `${PUBLIC}/channels/${pagingName}/messages?limit=7&cursor=${encodeURIComponent(cursor)}`, { auth: aliceAuth })
    if (older.status !== 200 || !Array.isArray(older.data?.items) || older.data.items.length > 7) {
      check(`older page ${pages + 1} valid`, false, `${older.status} ${older.text.slice(0, 160)}`)
      break
    }
    for (const item of older.data.items) {
      if (seen.has(item.name)) overlap = true
      seen.add(item.name)
    }
    cursor = older.data.nextCursor
    hasMore = older.data.hasMore
    pages++
  }
  check('progressive cursor pages load 7 at a time without overlap', !overlap && pages === 4 && seen.size === totalCreated && hasMore === false && !cursor, JSON.stringify({ pages, seen: seen.size, overlap, hasMore, cursor }))
  const invalidCursor = await api('GET', `${PUBLIC}/channels/${pagingName}/messages?limit=7&cursor=not-a-valid-cursor!`, { auth: aliceAuth })
  check('tampered cursor is rejected', invalidCursor.status === 400, invalidCursor.status)
  const oldest = firstItems[0]
  const beforePage = await api('GET', `${PUBLIC}/channels/${pagingName}/messages?limit=7&before=${encodeURIComponent(oldest.createdAt)}`, { auth: aliceAuth })
  check('legacy before parameter remains supported', beforePage.status === 200 && Array.isArray(beforePage.data?.items) && beforePage.data.items.every((item) => !firstItems.some((firstItem) => firstItem.name === item.name)), `${beforePage.status} len=${beforePage.data?.items?.length}`)

  // Upload limits and MIME safety.
  const pngPath = path.join(WORKSPACE, '.dev', 'qa-pixel.png')
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z8ZkAAAAASUVORK5CYII=', 'base64')
  fs.writeFileSync(pngPath, pngBytes)
  const pngUpload = await upload(`${PUBLIC}/channels/public/files`, pngPath, 'pixel.png', {}, aliceAuth)
  const pngAttach = pngUpload.data?.attachments?.[0]
  check('valid PNG upload is detected as inline raster', pngUpload.status === 201 && pngAttach?.image === true && pngAttach?.mediaType === 'image/png', `${pngUpload.status} ${pngUpload.text.slice(0, 200)}`)
  if (pngAttach) {
    const pngDownload = await fetch(`${BASE}${pngAttach.url}`)
    const bytes = Buffer.from(await pngDownload.arrayBuffer())
    check('PNG download matches bytes with safe inline headers', pngDownload.status === 200 && bytes.equals(pngBytes) && pngDownload.headers.get('content-type') === 'image/png' && pngDownload.headers.get('content-disposition')?.startsWith('inline') && pngDownload.headers.get('x-content-type-options') === 'nosniff', `${pngDownload.status} ${pngDownload.headers.get('content-type')} ${pngDownload.headers.get('content-disposition')}`)
  }
  const textPath = path.join(WORKSPACE, '.dev', 'qa-note.txt')
  fs.writeFileSync(textPath, `QA text attachment ${suffix}`, 'utf8')
  const textUpload = await upload(`${PUBLIC}/channels/public/files`, textPath, 'note.txt', {}, aliceAuth)
  const textAttach = textUpload.data?.attachments?.[0]
  check('plain text upload is stored as opaque attachment', textUpload.status === 201 && textAttach?.image === false && textAttach?.mediaType == null, `${textUpload.status} ${textUpload.text.slice(0, 180)}`)
  if (textAttach) {
    const textDownload = await fetch(`${BASE}${textAttach.url}`)
    await textDownload.arrayBuffer()
    check('opaque attachment uses octet-stream + attachment disposition', textDownload.status === 200 && textDownload.headers.get('content-type') === 'application/octet-stream' && textDownload.headers.get('content-disposition')?.startsWith('attachment') && textDownload.headers.get('content-security-policy')?.includes('sandbox'), `${textDownload.headers.get('content-type')} ${textDownload.headers.get('content-disposition')}`)
  }
  const htmlPath = path.join(WORKSPACE, '.dev', 'qa-evil.html')
  fs.writeFileSync(htmlPath, '<html><script>alert(1)</script></html>', 'utf8')
  const blockedHtml = await upload(`${PUBLIC}/channels/public/files`, htmlPath, 'evil.html', {}, aliceAuth)
  check('active HTML upload extension rejected', blockedHtml.status === 400, blockedHtml.status)
  const svgPath = path.join(WORKSPACE, '.dev', 'qa-evil.svg')
  fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>', 'utf8')
  const blockedSvg = await upload(`${PUBLIC}/channels/public/files`, svgPath, 'evil.svg', {}, aliceAuth)
  check('SVG upload extension rejected', blockedSvg.status === 400, blockedSvg.status)
  const disguisedPath = path.join(WORKSPACE, '.dev', 'qa-disguised.png')
  fs.writeFileSync(disguisedPath, '<html><script>alert(2)</script></html>', 'utf8')
  const disguised = await upload(`${PUBLIC}/channels/public/files`, disguisedPath, 'disguised.png', {}, aliceAuth)
  const disguisedAttach = disguised.data?.attachments?.[0]
  check('HTML disguised as .png is never marked as inline image', disguised.status === 201 && disguisedAttach?.image === false && disguisedAttach?.mediaType == null, `${disguised.status} ${disguised.text.slice(0, 180)}`)
  const anonymousUpload = await upload(`${PUBLIC}/channels/public/files`, textPath, 'anon.txt', {}, null)
  check('anonymous upload is rejected', anonymousUpload.status === 401 || anonymousUpload.status === 403, anonymousUpload.status)
  const guestUpload = await upload(`${PUBLIC}/channels/public/files`, textPath, 'guest.txt', {}, null).catch(() => null)
  check('guest upload without auth not silently accepted', !guestUpload || guestUpload.status === 401 || guestUpload.status === 403 || guestUpload.status === 400, guestUpload?.status)
  const guestUploadReal = await api('POST', `${PUBLIC}/channels/public/files`, { auth: null, cookie: cookieA, body: new FormData() })
  check('guest upload disabled by setting', guestUploadReal.status === 403 || guestUploadReal.status === 400 || guestUploadReal.status === 415, guestUploadReal.status)

  // File size limits are enforced on streamed multipart bytes. Test the exact
  // inclusive boundary for both the single-file and total-storage limits,
  // rejection by one extra byte, cleanup, and zero = unlimited.
  const MB = 1024 * 1024
  const singleLimit = clone(tunedSave.data)
  singleLimit.files.maxFileSizeMb = 1
  singleLimit.files.maxTotalSizeMb = 1024
  singleLimit.files.expireDays = 0
  const singleLimitSave = await putSettings(singleLimit)
  check('temporarily set single-file limit to 1 MB for boundary testing', singleLimitSave.status === 200 && singleLimitSave.data?.files?.maxFileSizeMb === 1)
  await sleep(1000)
  const beforeSingle = await api('GET', `${ADMIN}/storage`)
  const exactPath = path.join(WORKSPACE, '.dev', 'qa-exact-1mb.txt')
  fs.writeFileSync(exactPath, Buffer.alloc(MB, 0x61))
  const exactUpload = await upload(`${PUBLIC}/channels/public/files`, exactPath, 'exact-1mb.txt', {}, aliceAuth)
  const exactAttach = exactUpload.data?.attachments?.[0]
  const afterExact = await api('GET', `${ADMIN}/storage`)
  check(
    'a file of exactly 1 MB is accepted and reserves exactly 1,048,576 bytes',
    exactUpload.status === 201 &&
      exactAttach?.size === MB &&
      afterExact.data?.usedBytes === beforeSingle.data?.usedBytes + MB,
    `${exactUpload.status} size=${exactAttach?.size} used=${beforeSingle.data?.usedBytes}->${afterExact.data?.usedBytes}`,
  )
  const overPath = path.join(WORKSPACE, '.dev', 'qa-too-big-by-one.txt')
  fs.writeFileSync(overPath, Buffer.alloc(MB + 1, 0x5a))
  const oversized = await upload(`${PUBLIC}/channels/public/files`, overPath, 'too-big-by-one.txt', {}, aliceAuth)
  const afterOversized = await api('GET', `${ADMIN}/storage`)
  check(
    'a file 1 byte over the single-file limit is rejected with 413 and leaves quota unchanged',
    oversized.status === 413 && afterOversized.data?.usedBytes === afterExact.data?.usedBytes && afterOversized.data?.diskUsedBytes === afterExact.data?.diskUsedBytes,
    `${oversized.status} used=${afterExact.data?.usedBytes}->${afterOversized.data?.usedBytes}`,
  )
  if (exactAttach?.fileRef) {
    const deletedExact = await api('DELETE', `${ADMIN}/files/${exactAttach.fileRef}`, { auth: 'admin' })
    const afterExactDelete = await api('GET', `${ADMIN}/storage`)
    check(
      'deleting the exact-limit test file releases its full quota and bytes',
      deletedExact.status === 204 && afterExactDelete.data?.usedBytes === beforeSingle.data?.usedBytes,
      `${deletedExact.status} used=${afterExactDelete.data?.usedBytes} expected=${beforeSingle.data?.usedBytes}`,
    )
  }

  const baselineForTotal = (await api('GET', `${ADMIN}/storage`)).data?.usedBytes || 0
  const totalMb = Math.floor(baselineForTotal / MB) + 1
  const remainingToTotal = totalMb * MB - baselineForTotal
  const totalLimit = clone(tunedSave.data)
  totalLimit.files.maxFileSizeMb = 2
  totalLimit.files.maxTotalSizeMb = totalMb
  totalLimit.files.expireDays = 0
  const totalLimitSave = await putSettings(totalLimit)
  check(
    'temporarily set total-storage limit to the next whole MB above current usage',
    totalLimitSave.status === 200 && totalLimitSave.data?.files?.maxTotalSizeMb === totalMb && remainingToTotal > 0 && remainingToTotal <= MB,
    `total=${totalMb}MB baseline=${baselineForTotal} remaining=${remainingToTotal}`,
  )
  await sleep(1000)
  const exactTotalPath = path.join(WORKSPACE, '.dev', 'qa-exact-total.txt')
  fs.writeFileSync(exactTotalPath, Buffer.alloc(remainingToTotal, 0x62))
  const exactTotalUpload = await upload(`${PUBLIC}/channels/public/files`, exactTotalPath, 'exact-total.txt', {}, aliceAuth)
  const exactTotalAttach = exactTotalUpload.data?.attachments?.[0]
  const afterExactTotal = await api('GET', `${ADMIN}/storage`)
  check(
    'a file exactly filling the remaining total quota is accepted and usage equals the configured limit',
    exactTotalUpload.status === 201 && exactTotalAttach?.size === remainingToTotal && afterExactTotal.data?.usedBytes === totalMb * MB,
    `${exactTotalUpload.status} size=${exactTotalAttach?.size} used=${afterExactTotal.data?.usedBytes} limit=${totalMb * MB}`,
  )
  const oneBytePath = path.join(WORKSPACE, '.dev', 'qa-one-byte.txt')
  fs.writeFileSync(oneBytePath, 'x', 'utf8')
  const overTotal = await upload(`${PUBLIC}/channels/public/files`, oneBytePath, 'one-byte-over.txt', {}, aliceAuth)
  const afterOverTotal = await api('GET', `${ADMIN}/storage`)
  check(
    'one more byte over the full total quota is rejected with 413 and leaves storage unchanged',
    overTotal.status === 413 && afterOverTotal.data?.usedBytes === afterExactTotal.data?.usedBytes,
    `${overTotal.status} used=${afterExactTotal.data?.usedBytes}->${afterOverTotal.data?.usedBytes}`,
  )
  if (exactTotalAttach?.fileRef) {
    const deletedTotal = await api('DELETE', `${ADMIN}/files/${exactTotalAttach.fileRef}`, { auth: 'admin' })
    const afterTotalDelete = await api('GET', `${ADMIN}/storage`)
    check(
      'deleting the total-boundary test file restores the original used bytes',
      deletedTotal.status === 204 && afterTotalDelete.data?.usedBytes === baselineForTotal,
      `${deletedTotal.status} used=${afterTotalDelete.data?.usedBytes} expected=${baselineForTotal}`,
    )
  }

  const unlimited = clone(tunedSave.data)
  unlimited.files.maxFileSizeMb = 0
  unlimited.files.maxTotalSizeMb = 0
  unlimited.files.expireDays = 0
  const unlimitedSave = await putSettings(unlimited)
  await sleep(1000)
  const unlimitedPath = path.join(WORKSPACE, '.dev', 'qa-unlimited.txt')
  fs.writeFileSync(unlimitedPath, Buffer.alloc(4096, 0x63))
  const unlimitedUpload = await upload(`${PUBLIC}/channels/public/files`, unlimitedPath, 'unlimited-4096.txt', {}, aliceAuth)
  const unlimitedAttach = unlimitedUpload.data?.attachments?.[0]
  const unlimitedStats = await api('GET', `${ADMIN}/storage`)
  check(
    'zero single-file and total limits mean unlimited and report zero limits to the UI',
    unlimitedSave.status === 200 && unlimitedUpload.status === 201 && unlimitedAttach?.size === 4096 && unlimitedStats.data?.maxFileSize === 0 && unlimitedStats.data?.maxTotalSize === 0,
    `${unlimitedSave.status}/${unlimitedUpload.status} size=${unlimitedAttach?.size} limits=${unlimitedStats.data?.maxFileSize}/${unlimitedStats.data?.maxTotalSize}`,
  )
  if (unlimitedAttach?.fileRef) await api('DELETE', `${ADMIN}/files/${unlimitedAttach.fileRef}`, { auth: 'admin' })

  const expiryConfig = clone(tunedSave.data)
  expiryConfig.files.maxFileSizeMb = 1
  expiryConfig.files.maxTotalSizeMb = 1024
  expiryConfig.files.expireDays = 3
  await putSettings(expiryConfig)
  await sleep(1000)
  const expiryName = `qa-expire-${suffix}.txt`
  const expiryStarted = Date.now()
  const expiryUpload = await upload(`${PUBLIC}/channels/public/files`, oneBytePath, expiryName, {}, aliceAuth)
  const expiryAttach = expiryUpload.data?.attachments?.[0]
  const expiryList = await api('GET', `${ADMIN}/files?keyword=${encodeURIComponent(expiryName)}&page=1&size=20`)
  const expiryRecord = expiryList.data?.items?.find((item) => item.filename === expiryName)
  const expiryDelta = expiryRecord?.expiresAt ? Date.parse(expiryRecord.expiresAt) - expiryStarted : NaN
  check(
    'expireDays=3 stamps newly uploaded files approximately three days ahead',
    expiryUpload.status === 201 && expiryAttach?.image === false && expiryDelta >= 3 * 86400_000 - 5000 && expiryDelta <= 3 * 86400_000 + 5000,
    `${expiryUpload.status} expiresAt=${expiryRecord?.expiresAt} delta=${expiryDelta}`,
  )
  if (expiryAttach?.fileRef) await api('DELETE', `${ADMIN}/files/${expiryAttach.fileRef}`, { auth: 'admin' })
  await putSettings(tunedSave.data)

  // SSE realtime delivery and connection cap.
  const sseAbort = new AbortController()
  const sseResponse = await fetch(`${BASE}${PUBLIC}/events?channel=public`, { headers: { Authorization: basic(aliceAuth), Accept: 'text/event-stream' }, signal: sseAbort.signal })
  check('SSE stream opens with no-store headers', sseResponse.status === 200 && sseResponse.headers.get('content-type')?.startsWith('text/event-stream') && sseResponse.headers.get('cache-control')?.includes('no-store'), `${sseResponse.status} ${sseResponse.headers.get('content-type')} ${sseResponse.headers.get('cache-control')}`)
  const reader = sseResponse.body.getReader()
  const decoder = new TextDecoder()
  let sseBuffer = ''
  const realtimeToken = `SSE-TOKEN-${suffix}`
  await api('POST', `${PUBLIC}/channels/public/messages`, { auth: aliceAuth, body: { content: realtimeToken } })
  const deadline = Date.now() + 8000
  while (!sseBuffer.includes(realtimeToken) && Date.now() < deadline) {
    const read = await Promise.race([reader.read(), sleep(1500).then(() => ({ timeout: true }))])
    if (read.timeout) continue
    if (read.done) break
    sseBuffer += decoder.decode(read.value, { stream: true })
  }
  check('SSE delivers realtime message event with payload', sseBuffer.includes('message.created') && sseBuffer.includes(realtimeToken), sseBuffer.slice(-200))
  sseAbort.abort()
  await sleep(250)

  const controllers = []
  let opened = 0
  for (let index = 0; index < 4; index++) {
    const controller = new AbortController()
    const response = await fetch(`${BASE}${PUBLIC}/events?channel=public`, { headers: { Authorization: basic(bobAuth), Accept: 'text/event-stream' }, signal: controller.signal })
    controllers.push(controller)
    if (response.status === 200) opened++
    else await response.text()
  }
  const overCap = await fetch(`${BASE}${PUBLIC}/events?channel=public`, { headers: { Authorization: basic(bobAuth), Accept: 'text/event-stream' } })
  const overText = await overCap.text()
  check('per-identity SSE connection cap enforced', opened === 4 && overCap.status === 429, `${opened} opened, fifth=${overCap.status} ${overText.slice(0, 120)}`)
  for (const controller of controllers) controller.abort()
  await sleep(500)
  const afterRelease = new AbortController()
  const reopened = await fetch(`${BASE}${PUBLIC}/events?channel=public`, { headers: { Authorization: basic(bobAuth), Accept: 'text/event-stream' }, signal: afterRelease.signal })
  check('SSE slot released when clients disconnect', reopened.status === 200, reopened.status)
  afterRelease.abort()

  // File admin deletion through delegated role.
  if (textAttach) {
    const deletedFile = await api('DELETE', `${ADMIN}/files/${textAttach.fileRef}`, { auth: managerAuth })
    check('delegated manager deletes file', deletedFile.status === 204, deletedFile.status)
    const missingDownload = await fetch(`${BASE}${PUBLIC}/files/${textAttach.fileRef}`)
    await missingDownload.arrayBuffer()
    check('deleted file is no longer downloadable', missingDownload.status === 404 || missingDownload.status === 410, missingDownload.status)
  } else if (disguisedAttach) {
    const deletedFile = await api('DELETE', `${ADMIN}/files/${disguisedAttach.fileRef}`, { auth: managerAuth })
    check('delegated manager deletes file', deletedFile.status === 204, deletedFile.status)
  }

  // Keep 8/7 sync values for browser progressive-sync observation and cleanup temp channels.
  await api('DELETE', `${ADMIN}/channels/${pagingName}`)
  await api('DELETE', `${ADMIN}/channels/${authReadChannel.data.name}`)
  await api('DELETE', `${ADMIN}/channels/${membersChannel.data.name}`)

  const result = { command, base: BASE, time: new Date().toISOString(), passed, failed, results, accounts: { aliceName, bobName, managerName } }
  fs.mkdirSync(RESULT_DIR, { recursive: true })
  fs.writeFileSync(path.join(RESULT_DIR, `chat-${VERSION}-api-result.json`), JSON.stringify(result, null, 2), 'utf8')
}

async function main() {
  try {
    if (command === 'legacy-fixture') await legacyFixture()
    else if (command === 'upgrade-final') await upgradeFinal()
    else if (command === 'upgrade-running') await upgradeRunning()
    else if (command === 'legacy-spot') await legacySpotAfterHotUpgrade()
    else if (command === 'verify-upgrade') await verifyUpgrade()
    else if (command === 'install-final') await installFinal()
    else if (command === 'fresh-test') await freshTest()
    else throw new Error(`Unknown command ${command}`)
  } catch (error) {
    failed++
    results.push({ name: 'uncaught', ok: false, detail: String(error?.stack || error).slice(0, 1000) })
    console.error(error)
  }
  console.log(`\n${passed} passed, ${failed} failed`)
  if (command === 'fresh-test' || command === 'verify-upgrade') {
    fs.mkdirSync(RESULT_DIR, { recursive: true })
    const target = command === 'fresh-test' ? `chat-${VERSION}-api-result.json` : `chat-${VERSION}-upgrade-result.json`
    fs.writeFileSync(path.join(RESULT_DIR, target), JSON.stringify({ command, base: BASE, time: new Date().toISOString(), passed, failed, results }, null, 2), 'utf8')
  }
  if (failed > 0) process.exitCode = 1
}

main()
