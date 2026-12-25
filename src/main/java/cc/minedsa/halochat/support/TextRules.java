package cc.minedsa.halochat.support;

/**
 * Shared text validation for messages, channel metadata and announcements.
 */
public final class TextRules {

    private TextRules() {
    }

    public static String required(String raw, int maxCodePoints, String emptyMessage,
                                  String tooLongMessage) {
        var value = clean(raw);
        if (value.isEmpty()) {
            throw ChatException.badRequest(emptyMessage);
        }
        ensureLength(value, maxCodePoints, tooLongMessage);
        return value;
    }

    public static String optional(String raw, int maxCodePoints, String tooLongMessage) {
        if (raw == null) {
            return null;
        }
        var value = clean(raw);
        if (value.isEmpty()) {
            return null;
        }
        ensureLength(value, maxCodePoints, tooLongMessage);
        return value;
    }

    private static String clean(String raw) {
        var value = raw == null ? "" : raw.replace("\r\n", "\n").replace('\r', '\n').strip();
        if (value.codePoints().anyMatch(codePoint ->
            Character.isISOControl(codePoint) && codePoint != '\n' && codePoint != '\t')) {
            throw ChatException.badRequest("内容包含非法控制字符");
        }
        return value;
    }

    private static void ensureLength(String value, int maxCodePoints, String tooLongMessage) {
        if (maxCodePoints > 0 && value.codePointCount(0, value.length()) > maxCodePoints) {
            throw ChatException.badRequest(tooLongMessage);
        }
    }
}
