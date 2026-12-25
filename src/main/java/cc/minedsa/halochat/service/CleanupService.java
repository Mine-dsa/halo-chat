package cc.minedsa.halochat.service;

import java.time.Duration;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

/**
 * Periodic maintenance: expired files, orphan temp files and inactive guest
 * sessions.
 *
 * @author mine-dsa
 * @since 1.0.0
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CleanupService {

    private final FileService fileService;
    private final GuestService guestService;

    @Scheduled(initialDelay = 180_000L, fixedDelay = 600_000L)
    public void cleanup() {
        // The scheduler owns this fire-and-forget maintenance chain; it never
        // blocks a request or scheduler thread while I/O runs on boundedElastic.
        fileService.cleanupExpired()
            .doOnNext(count -> {
                if (count > 0) {
                    log.info("Removed {} expired chat files", count);
                }
            })
            .then(fileService.cleanupTemp())
            .then(guestService.cleanupInactive(Duration.ofDays(90)))
            .doOnError(error -> log.warn("Chat cleanup failed", error))
            .onErrorResume(error -> Mono.empty())
            .subscribe();
    }
}
