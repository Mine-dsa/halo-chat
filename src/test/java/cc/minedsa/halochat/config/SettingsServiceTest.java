package cc.minedsa.halochat.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class SettingsServiceTest {

    @Test
    void legacySettingsWithoutSyncFieldsReceiveSafeDefaults() {
        var general = new ChatSettings.General();
        general.setInitialMessageWindow(null);
        general.setHistoryBatchSize(null);
        var normalized = SettingsService.normalizeGeneral(general);
        assertThat(normalized.getInitialMessageWindow()).isEqualTo(16);
        assertThat(normalized.getHistoryBatchSize()).isEqualTo(20);
        assertThat(normalized.getGuestEnabled()).isTrue();
        assertThat(normalized.getGuestUploadEnabled()).isFalse();
    }

    @Test
    void clampsUnsafeValuesIntoSupportedRanges() {
        var general = new ChatSettings.General();
        general.setInitialMessageWindow(1);
        general.setHistoryBatchSize(9999);
        general.setMessageMaxLength(-1);
        general.setGuestRateLimit(-5);
        general.setGuestNameMaxLength(1000);
        var files = new ChatSettings.Files();
        files.setMaxFileSizeMb(Long.MAX_VALUE);
        files.setMaxTotalSizeMb(-1L);
        files.setExpireDays(Integer.MAX_VALUE);
        var normalized = new ChatSettings();
        normalized.setGeneral(general);
        normalized.setFiles(files);
        var result = SettingsService.normalize(normalized);
        assertThat(result.getGeneral().getInitialMessageWindow()).isEqualTo(5);
        assertThat(result.getGeneral().getHistoryBatchSize()).isEqualTo(50);
        assertThat(result.getGeneral().getMessageMaxLength()).isEqualTo(1);
        assertThat(result.getGeneral().getGuestRateLimit()).isZero();
        assertThat(result.getGeneral().getGuestNameMaxLength()).isEqualTo(60);
        assertThat(result.getFiles().getMaxFileSizeMb()).isEqualTo(1_048_576L);
        assertThat(result.getFiles().getMaxTotalSizeMb()).isZero();
        assertThat(result.getFiles().getExpireDays()).isEqualTo(36_500);
        assertThat(result.getFiles().maxFileSizeBytes()).isEqualTo(1_048_576L * 1024 * 1024);
    }

    @Test
    void composerFallsBackToBuiltInForUnknownMode() {
        var composer = new ChatSettings.Composer();
        composer.setMode("SOMETHING_ELSE");
        assertThat(SettingsService.normalizeComposer(composer).getMode()).isEqualTo("BUILTIN");
        composer.setMode("halo_comment");
        assertThat(SettingsService.normalizeComposer(composer).getMode()).isEqualTo("HALO_COMMENT");
    }

    @Test
    void disablingGuestChatAlsoDisablesGuestUploads() {
        var general = new ChatSettings.General();
        general.setGuestEnabled(false);
        general.setGuestUploadEnabled(true);
        var normalized = SettingsService.normalizeGeneral(general);
        assertThat(normalized.getGuestEnabled()).isFalse();
        assertThat(normalized.getGuestUploadEnabled()).isFalse();
    }

    @Test
    void legacySettingsReceiveDisabledSiteMessageLimitDefaults() {
        var normalized = SettingsService.normalize(new ChatSettings());
        var limit = normalized.getMessageRateLimit();
        assertThat(limit.getEnabled()).isFalse();
        assertThat(limit.getMode()).isEqualTo("ALL");
        assertThat(limit.getMaxMessages()).isEqualTo(60);
    }

    @Test
    void messageRateLimitNormalizesModeAndBoundsWithoutMutatingDisabledMeaning() {
        var limit = new ChatSettings.MessageRateLimit();
        limit.setEnabled(null);
        limit.setMode("ip");
        limit.setMaxMessages(0);
        var normalized = SettingsService.normalizeMessageRateLimit(limit);
        assertThat(normalized.getEnabled()).isFalse();
        assertThat(normalized.getMode()).isEqualTo("IP");
        assertThat(normalized.getMaxMessages()).isEqualTo(1);
        var unknown = new ChatSettings.MessageRateLimit();
        unknown.setEnabled(true);
        unknown.setMode("EVERYONE");
        unknown.setMaxMessages(Integer.MAX_VALUE);
        var normalizedUnknown = SettingsService.normalizeMessageRateLimit(unknown);
        assertThat(normalizedUnknown.getEnabled()).isTrue();
        assertThat(normalizedUnknown.getMode()).isEqualTo("ALL");
        assertThat(normalizedUnknown.getMaxMessages()).isEqualTo(1_000_000);
    }

    @Test
    void fileSizeSettingsConvertMegabytesToBinaryBytesExactly() {
        var files = new ChatSettings.Files();
        files.setMaxFileSizeMb(1L);
        files.setMaxTotalSizeMb(2L);
        assertThat(files.maxFileSizeBytes()).isEqualTo(1_048_576L);
        assertThat(files.maxTotalSizeBytes()).isEqualTo(2_097_152L);
        files.setMaxFileSizeMb(0L);
        files.setMaxTotalSizeMb(0L);
        assertThat(files.maxFileSizeBytes()).isZero();
        assertThat(files.maxTotalSizeBytes()).isZero();
    }
}
