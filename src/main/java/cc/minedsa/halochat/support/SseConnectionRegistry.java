package cc.minedsa.halochat.support;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Component;

/**
 * Bounds concurrent SSE streams per identity and per process. The plugin is
 * single-node for realtime events, so in-memory accounting is sufficient and
 * is released explicitly when each HTTP stream terminates.
 */
@Component
public class SseConnectionRegistry {

    private final Object lock = new Object();
    private final ConcurrentHashMap<String, Integer> perKey = new ConcurrentHashMap<>();
    private final AtomicInteger total = new AtomicInteger();

    public Registration acquire(String key, int perKeyLimit, int totalLimit) {
        synchronized (lock) {
            int currentTotal = total.get();
            int currentKey = perKey.getOrDefault(key, 0);
            if (currentTotal >= totalLimit || currentKey >= perKeyLimit) {
                throw ChatException.tooManyRequests("实时连接数已达上限，请关闭多余页面后重试");
            }
            perKey.put(key, currentKey + 1);
            total.set(currentTotal + 1);
        }
        return new Registration(this, key);
    }

    public int activeCount() {
        return total.get();
    }

    private void release(String key) {
        synchronized (lock) {
            int currentKey = perKey.getOrDefault(key, 0);
            if (currentKey <= 1) {
                perKey.remove(key);
            } else {
                perKey.put(key, currentKey - 1);
            }
            total.updateAndGet(value -> Math.max(0, value - 1));
        }
    }

    public static final class Registration implements AutoCloseable {
        private final SseConnectionRegistry owner;
        private final String key;
        private final AtomicBoolean closed = new AtomicBoolean();

        private Registration(SseConnectionRegistry owner, String key) {
            this.owner = owner;
            this.key = key;
        }

        @Override
        public void close() {
            if (closed.compareAndSet(false, true)) {
                owner.release(key);
            }
        }
    }
}
