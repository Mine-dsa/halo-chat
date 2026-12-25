package cc.minedsa.halochat.service;

import cc.minedsa.halochat.extension.ChatFile;
import cc.minedsa.halochat.support.ChatException;
import cc.minedsa.halochat.support.FileSignature;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.channels.WritableByteChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.http.HttpStatus;
import org.springframework.http.codec.multipart.FilePart;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import run.halo.app.extension.ReactiveExtensionClient;
import run.halo.app.plugin.PluginsRootGetter;

/**
 * Low level file storage below {@code {halo.work-dir}/chat-data}.
 *
 * <p>Files are never exposed by a static handler. Uploads are streamed through
 * a bounded channel that enforces the single-file and total-storage limits
 * while bytes arrive, before they can exhaust the disk.</p>
 *
 * @author mine-dsa
 * @since 1.0.0
 */
@Slf4j
@Component
public class FileStore {

    private final ReactiveExtensionClient client;
    private final Path root;
    private final Path filesRoot;
    private final Path tempRoot;
    private final AtomicLong usedBytes = new AtomicLong();

    public FileStore(ReactiveExtensionClient client,
                     org.springframework.beans.factory.ObjectProvider<PluginsRootGetter> rootGetter,
                     org.springframework.core.env.Environment environment) {
        this.client = client;
        Path workDir = null;
        try {
            var getter = rootGetter.getIfAvailable();
            if (getter != null) {
                var pluginsRoot = getter.get();
                workDir = pluginsRoot == null ? null : pluginsRoot.getParent();
            }
        } catch (Exception e) {
            log.debug("PluginsRootGetter is not available", e);
        }
        if (workDir == null) {
            var configured = environment.getProperty("halo.work-dir", "${user.home}/.halo2");
            try {
                workDir = Path.of(environment.resolvePlaceholders(configured));
            } catch (Exception e) {
                workDir = Path.of(System.getProperty("user.home"), ".halo2");
            }
        }
        this.root = workDir.resolve("chat-data").toAbsolutePath().normalize();
        this.filesRoot = root.resolve("files");
        this.tempRoot = root.resolve("tmp");
        try {
            Files.createDirectories(filesRoot);
            Files.createDirectories(tempRoot);
        } catch (IOException e) {
            throw new IllegalStateException("Unable to create chat data directory " + root, e);
        }
        log.info("Chat files will be stored in {}", root);
    }

    public Path root() {
        return root;
    }

    public long usedBytes() {
        return usedBytes.get();
    }

    public void resetUsedBytes(long value) {
        usedBytes.set(Math.max(0, value));
    }

    /**
     * Atomically reserves quota. {@code limit <= 0} means unlimited.
     */
    public boolean reserve(long size, long limit) {
        if (size <= 0) {
            return true;
        }
        while (true) {
            var current = usedBytes.get();
            if (limit > 0 && current + size > limit) {
                return false;
            }
            if (usedBytes.compareAndSet(current, current + size)) {
                return true;
            }
        }
    }

    public void release(long size) {
        if (size <= 0) {
            return;
        }
        usedBytes.updateAndGet(current -> Math.max(0, current - size));
    }

    /**
     * Streams a multipart file into the plugin data directory. Quota is
     * reserved per chunk before writing so concurrent uploads cannot overrun
     * the configured total size.
     */
    public Mono<SavedFile> save(FilePart part, long maxSize, long maxTotal) {
        var originalName = sanitizeFilename(part.filename());
        var extension = extensionOf(originalName);
        var relativeKey = "files/" + LocalDate.now().getYear() + "/"
            + String.format("%02d", LocalDate.now().getMonthValue()) + "/"
            + UUID.randomUUID().toString().replace("-", "") + extension;
        var target = resolveSafe(relativeKey);
        var reserved = new AtomicLong();
        var resource = Mono.fromCallable(() -> {
                Files.createDirectories(tempRoot);
                var tempFile = Files.createTempFile(tempRoot, "upload-", ".part");
                try {
                    var channel = FileChannel.open(tempFile, StandardOpenOption.WRITE,
                        StandardOpenOption.TRUNCATE_EXISTING);
                    return new UploadSink(tempFile, target, channel, relativeKey, originalName,
                        reserved);
                } catch (Exception e) {
                    Files.deleteIfExists(tempFile);
                    throw e;
                }
            })
            .subscribeOn(Schedulers.boundedElastic());
        return Mono.usingWhen(resource,
                sink -> {
                    Flux<DataBuffer> content = part.content()
                        .publishOn(Schedulers.boundedElastic(), 16);
                    var channel = new QuotaByteChannel(sink, maxSize, maxTotal);
                    return DataBufferUtils.write(content, channel)
                        .then(Mono.fromCallable(() -> sink.finish()).subscribeOn(Schedulers.boundedElastic()));
                },
                sink -> Mono.fromRunnable(sink::cleanup).subscribeOn(Schedulers.boundedElastic()))
            .onErrorMap(error -> {
                if (error instanceof ChatException) {
                    return error;
                }
                log.warn("Failed to persist a chat upload", error);
                return new ChatException(HttpStatus.INTERNAL_SERVER_ERROR, "文件保存失败，请稍后重试");
            });
    }

    public Path resolveSafe(String storageKey) {
        if (!StringUtils.hasText(storageKey) || storageKey.contains("..")
            || storageKey.startsWith("/") || storageKey.startsWith("\\")) {
            throw ChatException.badRequest("非法的文件路径");
        }
        var resolved = root.resolve(storageKey).normalize();
        if (!resolved.startsWith(root)) {
            throw ChatException.forbidden("非法的文件路径");
        }
        return resolved;
    }

    /** Deletes bytes for a reservation that never got a persisted resource. */
    public Mono<Void> discardSaved(SavedFile saved) {
        return Mono.fromRunnable(() -> {
                try {
                    Files.deleteIfExists(resolveSafe(saved.storageKey()));
                } catch (IOException e) {
                    log.warn("Failed to delete unlinked chat upload", e);
                }
                release(saved.size());
            })
            .subscribeOn(Schedulers.boundedElastic())
            .then();
    }

    /** Deletes the bytes and the ChatFile resource. */
    public Mono<Void> deleteFileRecord(ChatFile file) {
        return Mono.fromRunnable(() -> {
                try {
                    Files.deleteIfExists(resolveSafe(file.getSpec().getStorageKey()));
                } catch (IOException e) {
                    log.warn("Failed to delete chat file resource", e);
                }
                release(file.getSpec().getSize() == null ? 0 : file.getSpec().getSize());
            })
            .subscribeOn(Schedulers.boundedElastic())
            .then(client.delete(file))
            .then();
    }

    public Mono<Long> cleanupTempFiles() {
        return Mono.fromCallable(() -> {
            var threshold = System.currentTimeMillis() - 3600_000L;
            long deleted = 0;
            try (var stream = Files.list(tempRoot)) {
                for (var path : stream.toList()) {
                    try {
                        if (Files.getLastModifiedTime(path).toMillis() < threshold) {
                            Files.deleteIfExists(path);
                            deleted++;
                        }
                    } catch (IOException ignored) {
                        // ignore single file failures
                    }
                }
            } catch (IOException e) {
                log.debug("Failed to cleanup chat temp directory", e);
            }
            return deleted;
        }).subscribeOn(Schedulers.boundedElastic());
    }

    private String sha256(Path path) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new DigestInputStream(Files.newInputStream(path), digest)) {
            input.transferTo(java.io.OutputStream.nullOutputStream());
        }
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest.digest());
    }

    public static String sanitizeFilename(String filename) {
        if (!StringUtils.hasText(filename)) {
            return "file";
        }
        var name = filename.replace('\\', '/');
        var index = name.lastIndexOf('/');
        if (index >= 0) {
            name = name.substring(index + 1);
        }
        name = name.replaceAll("[\\p{Cntrl}]", "").strip();
        if (name.isEmpty() || ".".equals(name) || "..".equals(name)) {
            return "file";
        }
        return name.length() > 180 ? name.substring(0, 180) : name;
    }

    public static String extensionOf(String filename) {
        if (!StringUtils.hasText(filename)) {
            return "";
        }
        var index = filename.lastIndexOf('.');
        if (index < 0 || index == filename.length() - 1) {
            return "";
        }
        var extension = filename.substring(index).toLowerCase(java.util.Locale.ROOT);
        return extension.matches("^\\.[a-z0-9]{1,10}$") ? extension : "";
    }

    /** Result of storing one multipart file. */
    public record SavedFile(String storageKey, long size, String sha256, String filename,
                            String mediaType) {
    }

    private final class UploadSink {
        private final Path tempFile;
        private final Path target;
        private final FileChannel channel;
        private final String relativeKey;
        private final String originalName;
        private final AtomicLong reserved;
        private final AtomicLong written = new AtomicLong();
        private final AtomicBoolean completed = new AtomicBoolean();
        private boolean targetCreated;

        private UploadSink(Path tempFile, Path target, FileChannel channel, String relativeKey,
                           String originalName, AtomicLong reserved) {
            this.tempFile = tempFile;
            this.target = target;
            this.channel = channel;
            this.relativeKey = relativeKey;
            this.originalName = originalName;
            this.reserved = reserved;
        }

        private SavedFile finish() throws Exception {
            closeChannel();
            long size = written.get();
            if (size <= 0) {
                throw ChatException.badRequest("不能上传空文件");
            }
            Files.createDirectories(target.getParent());
            Files.move(tempFile, target, StandardCopyOption.REPLACE_EXISTING);
            targetCreated = true;
            var digest = sha256(target);
            var mediaType = FileSignature.detect(target);
            completed.set(true);
            return new SavedFile(relativeKey, size, digest, originalName, mediaType);
        }

        private String sha256(Path path) throws Exception {
            var digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = new DigestInputStream(Files.newInputStream(path), digest)) {
                input.transferTo(java.io.OutputStream.nullOutputStream());
            }
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest.digest());
        }

        private void closeChannel() {
            try {
                if (channel.isOpen()) {
                    channel.close();
                }
            } catch (IOException e) {
                log.debug("Failed to close upload channel", e);
            }
        }

        private void cleanup() {
            closeChannel();
            if (!completed.get()) {
                try {
                    Files.deleteIfExists(tempFile);
                    if (targetCreated) {
                        Files.deleteIfExists(target);
                    }
                } catch (IOException e) {
                    log.warn("Failed to clean an incomplete chat upload", e);
                }
                long held = reserved.getAndSet(0);
                release(held);
            }
        }
    }

    private final class QuotaByteChannel implements WritableByteChannel {
        private final UploadSink sink;
        private final long maxSize;
        private final long maxTotal;

        private QuotaByteChannel(UploadSink sink, long maxSize, long maxTotal) {
            this.sink = sink;
            this.maxSize = maxSize;
            this.maxTotal = maxTotal;
        }

        @Override
        public int write(ByteBuffer src) throws IOException {
            int requested = src.remaining();
            if (requested == 0) {
                return 0;
            }
            if (maxSize > 0 && sink.written.get() + requested > maxSize) {
                throw ChatException.payloadTooLarge("文件超过单文件大小限制");
            }
            if (!reserve(requested, maxTotal)) {
                throw ChatException.payloadTooLarge("聊天文件存储空间已满");
            }
            sink.reserved.addAndGet(requested);
            try {
                int written = 0;
                while (src.hasRemaining()) {
                    int count = sink.channel.write(src);
                    if (count <= 0) {
                        break;
                    }
                    written += count;
                    sink.written.addAndGet(count);
                }
                int unused = requested - written;
                if (unused > 0) {
                    sink.reserved.addAndGet(-unused);
                    release(unused);
                }
                return written;
            } catch (IOException | RuntimeException error) {
                int written = requested - src.remaining();
                int unused = requested - written;
                if (unused > 0) {
                    sink.reserved.addAndGet(-unused);
                    release(unused);
                }
                throw error;
            }
        }

        @Override
        public boolean isOpen() {
            return sink.channel.isOpen();
        }

        @Override
        public void close() {
            // The upload sink owns and closes the channel after flushing.
        }
    }
}
