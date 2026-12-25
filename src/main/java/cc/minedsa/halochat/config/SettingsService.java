package cc.minedsa.halochat.config;

import cc.minedsa.halochat.Constants;
import java.util.HashMap;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;
import run.halo.app.extension.ConfigMap;
import run.halo.app.extension.Metadata;
import run.halo.app.extension.ReactiveExtensionClient;
import run.halo.app.plugin.ReactiveSettingFetcher;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads and validates the plugin settings. Every group is fetched lazily so
 * settings changes take effect without restarting the plugin.
 *
 * @author mine-dsa
 * @since 1.0.0
 */
@Component
@RequiredArgsConstructor
public class SettingsService {

    public static final int DEFAULT_INITIAL_MESSAGE_WINDOW = 16;
    public static final int DEFAULT_HISTORY_BATCH_SIZE = 20;
    public static final int MIN_MESSAGE_BATCH = 5;
    public static final int MAX_MESSAGE_BATCH = 50;
    public static final int DEFAULT_MESSAGE_RATE_LIMIT = 60;

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final long MAX_SIZE_MB = 1_048_576L;
    private static final int MAX_EXPIRE_DAYS = 36_500;
    private static final int MAX_RATE_LIMIT = 1_000_000;

    private final ReactiveSettingFetcher settingFetcher;
    private final ReactiveExtensionClient client;

    public Mono<ChatSettings.General> general() {
        return settingFetcher.fetch("general", ChatSettings.General.class)
            .map(SettingsService::normalizeGeneral)
            .defaultIfEmpty(normalizeGeneral(null));
    }

    public Mono<ChatSettings.Files> files() {
        return settingFetcher.fetch("files", ChatSettings.Files.class)
            .map(SettingsService::normalizeFiles)
            .defaultIfEmpty(normalizeFiles(null));
    }

    public Mono<ChatSettings.Composer> composer() {
        return settingFetcher.fetch("composer", ChatSettings.Composer.class)
            .map(SettingsService::normalizeComposer)
            .defaultIfEmpty(normalizeComposer(null));
    }

    public Mono<ChatSettings.MessageRateLimit> messageRateLimit() {
        return settingFetcher.fetch("messageRateLimit", ChatSettings.MessageRateLimit.class)
            .map(SettingsService::normalizeMessageRateLimit)
            .defaultIfEmpty(normalizeMessageRateLimit(null));
    }

    public Mono<ChatSettings> get() {
        return Mono.zip(general(), files(), composer(), messageRateLimit())
            .map(tuple -> {
                var settings = new ChatSettings();
                settings.setGeneral(tuple.getT1());
                settings.setFiles(tuple.getT2());
                settings.setComposer(tuple.getT3());
                settings.setMessageRateLimit(tuple.getT4());
                return settings;
            });
    }

    /**
     * Persists the three known setting groups after normalizing every value.
     * Unknown groups in the ConfigMap are preserved for forward compatibility.
     */
    public Mono<ChatSettings> save(ChatSettings incoming) {
        var normalized = normalize(incoming);
        return client.fetch(ConfigMap.class, Constants.CONFIG_MAP_NAME)
            .flatMap(existing -> {
                var data = existing.getData() == null
                    ? new HashMap<String, String>() : new HashMap<>(existing.getData());
                data.put("general", writeGroup(normalized.getGeneral()));
                data.put("files", writeGroup(normalized.getFiles()));
                data.put("composer", writeGroup(normalized.getComposer()));
                data.put("messageRateLimit", writeGroup(normalized.getMessageRateLimit()));
                existing.setData(data);
                return client.update(existing);
            })
            .switchIfEmpty(Mono.defer(() -> {
                var configMap = new ConfigMap();
                var metadata = new Metadata();
                metadata.setName(Constants.CONFIG_MAP_NAME);
                configMap.setMetadata(metadata);
                configMap.setData(new HashMap<>(Map.of(
                    "general", writeGroup(normalized.getGeneral()),
                    "files", writeGroup(normalized.getFiles()),
                    "composer", writeGroup(normalized.getComposer()),
                    "messageRateLimit", writeGroup(normalized.getMessageRateLimit())
                )));
                return client.create(configMap);
            }))
            .thenReturn(normalized);
    }

    public static ChatSettings normalize(ChatSettings settings) {
        var result = new ChatSettings();
        result.setGeneral(normalizeGeneral(settings == null ? null : settings.getGeneral()));
        result.setFiles(normalizeFiles(settings == null ? null : settings.getFiles()));
        result.setComposer(normalizeComposer(settings == null ? null : settings.getComposer()));
        result.setMessageRateLimit(normalizeMessageRateLimit(
            settings == null ? null : settings.getMessageRateLimit()));
        return result;
    }

    public static ChatSettings.General normalizeGeneral(ChatSettings.General general) {
        var result = general == null ? new ChatSettings.General() : general;
        result.setGuestNameMaxLength(clamp(result.getGuestNameMaxLength(), 1, 60, 20));
        result.setMessageMaxLength(clamp(result.getMessageMaxLength(), 1, 20000, 2000));
        result.setGuestRateLimit(clamp(result.getGuestRateLimit(), 0, MAX_RATE_LIMIT, 20));
        result.setUserRateLimit(clamp(result.getUserRateLimit(), 0, MAX_RATE_LIMIT, 120));
        result.setInitialMessageWindow(clamp(result.getInitialMessageWindow(),
            MIN_MESSAGE_BATCH, MAX_MESSAGE_BATCH, DEFAULT_INITIAL_MESSAGE_WINDOW));
        result.setHistoryBatchSize(clamp(result.getHistoryBatchSize(),
            MIN_MESSAGE_BATCH, MAX_MESSAGE_BATCH, DEFAULT_HISTORY_BATCH_SIZE));
        if (result.getGuestEnabled() == null) {
            result.setGuestEnabled(true);
        }
        if (result.getGuestUploadEnabled() == null) {
            result.setGuestUploadEnabled(false);
        }
        // Guest uploading is a capability of guest chatting, never an
        // independent bypass that survives the global guest switch.
        if (!Boolean.TRUE.equals(result.getGuestEnabled())) {
            result.setGuestUploadEnabled(false);
        }
        return result;
    }

    public static ChatSettings.Files normalizeFiles(ChatSettings.Files files) {
        var result = files == null ? new ChatSettings.Files() : files;
        result.setMaxFileSizeMb(normalizeSize(result.getMaxFileSizeMb(), 100L));
        result.setMaxTotalSizeMb(normalizeSize(result.getMaxTotalSizeMb(), 1024L));
        result.setExpireDays(clamp(result.getExpireDays(), 0, MAX_EXPIRE_DAYS, 0));
        return result;
    }

    public static ChatSettings.Composer normalizeComposer(ChatSettings.Composer composer) {
        var result = composer == null ? new ChatSettings.Composer() : composer;
        var mode = result.getMode() == null ? "BUILTIN" : result.getMode();
        result.setMode("HALO_COMMENT".equalsIgnoreCase(mode) ? "HALO_COMMENT" : "BUILTIN");
        return result;
    }

    public static ChatSettings.MessageRateLimit normalizeMessageRateLimit(
        ChatSettings.MessageRateLimit limit) {
        var result = limit == null ? new ChatSettings.MessageRateLimit() : limit;
        if (result.getEnabled() == null) {
            result.setEnabled(false);
        }
        var mode = result.getMode() == null ? "ALL" : result.getMode();
        result.setMode("IP".equalsIgnoreCase(mode) ? "IP" : "ALL");
        result.setMaxMessages(clamp(result.getMaxMessages(), 1, MAX_RATE_LIMIT,
            DEFAULT_MESSAGE_RATE_LIMIT));
        return result;
    }

    private static long normalizeSize(Long value, long defaultValue) {
        if (value == null) {
            return defaultValue;
        }
        return Math.max(0L, Math.min(MAX_SIZE_MB, value));
    }

    private static int clamp(Integer value, int min, int max, int defaultValue) {
        if (value == null) {
            return defaultValue;
        }
        return Math.max(min, Math.min(max, value));
    }

    private static String writeGroup(Object group) {
        return JSON.writeValueAsString(group);
    }
}
