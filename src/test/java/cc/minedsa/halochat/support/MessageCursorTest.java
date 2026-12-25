package cc.minedsa.halochat.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.Base64;
import org.junit.jupiter.api.Test;

class MessageCursorTest {

    @Test
    void roundTripsTimestampAndName() {
        var at = Instant.parse("2026-12-20T13:14:15.123456789Z");
        var token = MessageCursor.encode(at, "chat-msg-abc123");
        var decoded = MessageCursor.decode(token);
        assertThat(decoded.createdAt()).isEqualTo(at);
        assertThat(decoded.name()).isEqualTo("chat-msg-abc123");
    }

    @Test
    void tieBreakerUsesNameDescendingOrder() {
        var at = Instant.parse("2026-12-20T13:14:15Z");
        var cursor = new MessageCursor(at, "chat-msg-m");
        assertThat(cursor.isAtOrAfter(at, "chat-msg-z")).isTrue();
        assertThat(cursor.isAtOrAfter(at, "chat-msg-m")).isTrue();
        assertThat(cursor.isAtOrAfter(at, "chat-msg-a")).isFalse();
        assertThat(cursor.isAtOrAfter(at.plusNanos(1), "chat-msg-a")).isTrue();
        assertThat(cursor.isAtOrAfter(at.minusNanos(1), "chat-msg-z")).isFalse();
    }

    @Test
    void rejectsTamperedOrOversizedTokens() {
        assertThatThrownBy(() -> MessageCursor.decode("not-base64!"))
            .isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> MessageCursor.decode("a".repeat(513)))
            .isInstanceOf(ChatException.class);
        var badName = Base64.getUrlEncoder().withoutPadding().encodeToString(
            "2026-12-20T13:14:15Z|../../secret".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertThatThrownBy(() -> MessageCursor.decode(badName))
            .isInstanceOf(ChatException.class);
    }
}
