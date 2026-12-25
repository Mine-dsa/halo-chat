package cc.minedsa.halochat.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class SseConnectionRegistryTest {

    @Test
    void boundsPerIdentityAndTotalAndReleasesIdempotently() {
        var registry = new SseConnectionRegistry();
        var first = registry.acquire("user:a", 2, 3);
        var second = registry.acquire("user:a", 2, 3);
        assertThat(registry.activeCount()).isEqualTo(2);
        assertThatThrownBy(() -> registry.acquire("user:a", 2, 3))
            .isInstanceOf(ChatException.class);
        var other = registry.acquire("user:b", 2, 3);
        assertThatThrownBy(() -> registry.acquire("user:c", 2, 3))
            .isInstanceOf(ChatException.class);
        first.close();
        first.close();
        assertThat(registry.activeCount()).isEqualTo(2);
        var released = registry.acquire("user:c", 2, 3);
        assertThat(registry.activeCount()).isEqualTo(3);
        second.close();
        other.close();
        released.close();
        assertThat(registry.activeCount()).isZero();
    }
}
