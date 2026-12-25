package cc.minedsa.halochat.service;

import static org.assertj.core.api.Assertions.assertThat;

import cc.minedsa.halochat.config.ChatSettings;
import org.junit.jupiter.api.Test;

class MessageRateLimitServiceTest {

    private final MessageRateLimitService service = new MessageRateLimitService();

    private static ChatSettings.MessageRateLimit config(boolean enabled, String mode, int max) {
        var config = new ChatSettings.MessageRateLimit();
        config.setEnabled(enabled);
        config.setMode(mode);
        config.setMaxMessages(max);
        return config;
    }

    @Test
    void disabledModeNeverConsumesOrEnforcesQuota() {
        var disabled = config(false, "ALL", 1);
        assertThat(service.tryAcquire(disabled, "203.0.113.1")).isTrue();
        assertThat(service.tryAcquire(disabled, "203.0.113.1")).isTrue();
        var enabledWithSameKey = config(true, "ALL", 1);
        assertThat(service.tryAcquire(enabledWithSameKey, "203.0.113.1")).isTrue();
        assertThat(service.tryAcquire(enabledWithSameKey, "203.0.113.2")).isFalse();
    }

    @Test
    void allModeSharesOneBucketAcrossEverySenderAndIp() {
        var all = config(true, "ALL", 2);
        assertThat(service.tryAcquire(all, "203.0.113.1")).isTrue();
        assertThat(service.tryAcquire(all, "203.0.113.2")).isTrue();
        assertThat(service.tryAcquire(all, "203.0.113.3")).isFalse();
    }

    @Test
    void ipModeIsolatesClientsAndSharesWithinEachIp() {
        var ip = config(true, "IP", 1);
        assertThat(service.tryAcquire(ip, "203.0.113.1")).isTrue();
        assertThat(service.tryAcquire(ip, "203.0.113.1")).isFalse();
        assertThat(service.tryAcquire(ip, "203.0.113.2")).isTrue();
        assertThat(service.tryAcquire(ip, "203.0.113.2")).isFalse();
        assertThat(service.tryAcquire(ip, null)).isTrue();
        assertThat(service.tryAcquire(ip, "")).isFalse();
    }

    @Test
    void unknownModeFallsBackToAllAndMinimumIsOne() {
        var invalid = config(true, "SOMETHING", 0);
        assertThat(service.tryAcquire(invalid, "203.0.113.1")).isTrue();
        assertThat(service.tryAcquire(invalid, "203.0.113.2")).isFalse();
    }
}
