package cc.minedsa.halochat.support;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;

/**
 * Opaque keyset cursor for older messages. The timestamp alone is not unique,
 * so the resource name is kept as a deterministic tie-breaker.
 */
public record MessageCursor(Instant createdAt, String name) {

    private static final int MAX_TOKEN_LENGTH = 512;

    public static String encode(Instant createdAt, String name) {
        if (createdAt == null || name == null || name.isBlank()) {
            return null;
        }
        var raw = createdAt + "|" + name;
        return Base64.getUrlEncoder().withoutPadding()
            .encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    public static MessageCursor decode(String token) {
        if (token == null || token.isBlank() || token.length() > MAX_TOKEN_LENGTH) {
            throw ChatException.badRequest("无效的消息分页游标");
        }
        try {
            var raw = new String(Base64.getUrlDecoder().decode(token), StandardCharsets.UTF_8);
            int split = raw.indexOf('|');
            if (split <= 0 || split == raw.length() - 1) {
                throw new IllegalArgumentException("missing fields");
            }
            var createdAt = Instant.parse(raw.substring(0, split));
            var name = raw.substring(split + 1);
            if (!name.matches("[a-z0-9](?:[a-z0-9-]{0,251}[a-z0-9])?")) {
                throw new IllegalArgumentException("invalid resource name");
            }
            return new MessageCursor(createdAt, name);
        } catch (ChatException e) {
            throw e;
        } catch (RuntimeException e) {
            throw ChatException.badRequest("无效的消息分页游标");
        }
    }

    /**
     * Messages are listed newest first by timestamp and then name descending.
     * Returns true when a candidate comes strictly after the cursor position.
     */
    public boolean isAtOrAfter(Instant candidateAt, String candidateName) {
        if (candidateAt == null) {
            return false;
        }
        int compared = candidateAt.compareTo(createdAt);
        if (compared != 0) {
            return compared > 0;
        }
        return candidateName != null && candidateName.compareTo(name) >= 0;
    }
}
