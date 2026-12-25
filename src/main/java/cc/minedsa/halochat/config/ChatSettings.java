package cc.minedsa.halochat.config;

import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Settings read from the plugin Setting resource.
 *
 * <p>All limits use {@code 0} to mean "unlimited".</p>
 *
 * @author mine-dsa
 * @since 1.0.0
 */
@Data
@NoArgsConstructor
public class ChatSettings {

    private General general = new General();
    private Files files = new Files();
    private Composer composer = new Composer();
    private MessageRateLimit messageRateLimit = new MessageRateLimit();

    @Data
    @NoArgsConstructor
    public static class General {
        /** Whether visitors may chat at all. */
        private Boolean guestEnabled = true;
        /** Whether visitors may upload files (text is always allowed when guestEnabled). */
        private Boolean guestUploadEnabled = false;
        private Integer guestNameMaxLength = 20;
        private Integer messageMaxLength = 2000;
        /** Messages per minute for the same guest session / IP. 0 = unlimited. */
        private Integer guestRateLimit = 20;
        /** Messages per minute for the same signed-in user. 0 = unlimited. */
        private Integer userRateLimit = 120;
        /** Number of newest messages synchronized on first open. */
        private Integer initialMessageWindow = 16;
        /** Number of older messages synchronized per scroll/time batch. */
        private Integer historyBatchSize = 20;
    }

    @Data
    @NoArgsConstructor
    public static class Files {
        /** Max size of a single file in MB. 0 = unlimited. */
        private Long maxFileSizeMb = 100L;
        /** Max total size of all stored chat files in MB. 0 = unlimited. */
        private Long maxTotalSizeMb = 1024L;
        /** Days after which a file expires. 0 = never. */
        private Integer expireDays = 0;

        public long maxFileSizeBytes() {
            var value = maxFileSizeMb == null ? 0 : Math.max(0, maxFileSizeMb);
            return value * 1024L * 1024L;
        }

        public long maxTotalSizeBytes() {
            var value = maxTotalSizeMb == null ? 0 : Math.max(0, maxTotalSizeMb);
            return value * 1024L * 1024L;
        }
    }

    @Data
    @NoArgsConstructor
    public static class Composer {
        /** BUILTIN or HALO_COMMENT. */
        private String mode = "BUILTIN";
    }

    /**
     * Site-level flood protection shared by built-in text messages and
     * uploaded-file messages. Independent from the per-guest/per-user limits.
     */
    @Data
    @NoArgsConstructor
    public static class MessageRateLimit {
        /** Disabled by default so upgrading existing installations is non-disruptive. */
        private Boolean enabled = false;
        /** ALL = every sender shares one bucket; IP = one bucket per resolved client IP. */
        private String mode = "ALL";
        /** Accepted messages per rolling minute. */
        private Integer maxMessages = 60;
    }

    public General getGeneral() {
        return general == null ? new General() : general;
    }

    public Files getFiles() {
        return files == null ? new Files() : files;
    }

    public Composer getComposer() {
        return composer == null ? new Composer() : composer;
    }

    public MessageRateLimit getMessageRateLimit() {
        return messageRateLimit == null ? new MessageRateLimit() : messageRateLimit;
    }

    /** Normalizes user supplied values into a safe range. */
    public static long unlimitedOrZero(Long value) {
        return value == null || value < 0 ? 0 : value;
    }

    public static int unlimitedOrZero(Integer value) {
        return value == null || value < 0 ? 0 : value;
    }
}
