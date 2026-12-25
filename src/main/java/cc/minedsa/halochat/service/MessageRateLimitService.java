package cc.minedsa.halochat.service;

import cc.minedsa.halochat.config.ChatSettings;
import cc.minedsa.halochat.config.SettingsService;
import cc.minedsa.halochat.support.ChatException;
import cc.minedsa.halochat.support.RateLimiter;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * Site-level message flood control. ALL shares one bucket for the whole chat;
 * IP keeps independent buckets keyed by the trusted client address. Disabled
 * mode never touches the limiter.
 */
@Component
public class MessageRateLimitService {

    private final RateLimiter rateLimiter = new RateLimiter();

    /**
     * Atomically reserves one message slot when enabled.
     *
     * @return true when the message may proceed.
     */
    public boolean tryAcquire(ChatSettings.MessageRateLimit config, String clientIp) {
        var normalized = SettingsService.normalizeMessageRateLimit(config);
        if (!Boolean.TRUE.equals(normalized.getEnabled())) {
            return true;
        }
        var limit = normalized.getMaxMessages();
        var key = "IP".equals(normalized.getMode())
            ? "msg:site:ip:" + normalizeIp(clientIp)
            : "msg:site:all";
        return rateLimiter.tryAcquire(key, limit);
    }

    public Mono<Void> check(ChatSettings.MessageRateLimit config, String clientIp) {
        return tryAcquire(config, clientIp)
            ? Mono.empty()
            : Mono.error(ChatException.tooManyRequests("消息发送过于频繁，请稍后再试"));
    }

    private static String normalizeIp(String value) {
        if (!StringUtils.hasText(value)) {
            return "unknown";
        }
        var normalized = value.strip();
        return normalized.length() > 128 ? normalized.substring(0, 128) : normalized;
    }
}
