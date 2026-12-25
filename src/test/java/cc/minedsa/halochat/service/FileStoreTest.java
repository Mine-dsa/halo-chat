package cc.minedsa.halochat.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import cc.minedsa.halochat.support.ChatException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DefaultDataBufferFactory;
import org.springframework.http.codec.multipart.FilePart;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import run.halo.app.extension.ReactiveExtensionClient;
import run.halo.app.plugin.PluginsRootGetter;

class FileStoreTest {

    @TempDir
    Path tempDir;

    FileStore store;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        ReactiveExtensionClient client = mock(ReactiveExtensionClient.class);
        ObjectProvider<PluginsRootGetter> provider = mock(ObjectProvider.class);
        PluginsRootGetter getter = mock(PluginsRootGetter.class);
        when(provider.getIfAvailable()).thenReturn(getter);
        when(getter.get()).thenReturn(tempDir.resolve("plugins"));
        store = new FileStore(client, provider, mock(Environment.class));
    }

    @Test
    void streamsFileDetectsRasterTypeAndReservesBytes() throws Exception {
        byte[] png = {(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3};
        var saved = store.save(part("photo.png", chunks(png)), 1024, 1024).block();
        assertThat(saved).isNotNull();
        assertThat(saved.mediaType()).isEqualTo("image/png");
        assertThat(saved.size()).isEqualTo(png.length);
        assertThat(saved.filename()).isEqualTo("photo.png");
        assertThat(Files.readAllBytes(store.root().resolve(saved.storageKey()))).isEqualTo(png);
        assertThat(store.usedBytes()).isEqualTo(png.length);
        assertThat(list(store.root().resolve("tmp"))).isEmpty();
    }

    @Test
    void rejectsOversizedChunkedUploadAndReleasesReservation() throws Exception {
        var part = part("big.bin", chunks("123456".getBytes(StandardCharsets.UTF_8),
            "789012".getBytes(StandardCharsets.UTF_8)));
        var error = catchThrowableOfType(() -> store.save(part, 10, 100).block(),
            ChatException.class);
        assertThat(error).isNotNull();
        assertThat(error.getStatus().value()).isEqualTo(413);
        assertThat(store.usedBytes()).isZero();
        assertThat(list(store.root().resolve("tmp"))).isEmpty();
        assertThat(list(store.root().resolve("files"))).isEmpty();
    }

    @Test
    void enforcesTotalQuotaBeforeWritingMoreBytes() throws Exception {
        var first = store.save(part("a.png", chunks(new byte[8])), 100, 10).block();
        assertThat(first).isNotNull();
        assertThat(store.usedBytes()).isEqualTo(8);
        var error = catchThrowableOfType(() -> store.save(part("b.png", chunks(new byte[5])),
            100, 10).block(), ChatException.class);
        assertThat(error).isNotNull();
        assertThat(error.getStatus().value()).isEqualTo(413);
        assertThat(store.usedBytes()).isEqualTo(8);
        assertThat(Files.exists(store.root().resolve(first.storageKey()))).isTrue();
        assertThat(list(store.root().resolve("tmp"))).isEmpty();
    }

    @Test
    void acceptsFileExactlyAtSingleFileLimitAndRejectsOneByteMore() throws Exception {
        var exact = store.save(part("exact.bin", chunks(new byte[10])), 10, 100).block();
        assertThat(exact).isNotNull();
        assertThat(exact.size()).isEqualTo(10);
        assertThat(store.usedBytes()).isEqualTo(10);
        assertThat(Files.size(store.root().resolve(exact.storageKey()))).isEqualTo(10);
        var error = catchThrowableOfType(() -> store.save(part("over.bin", chunks(new byte[11])),
            10, 100).block(), ChatException.class);
        assertThat(error).isNotNull();
        assertThat(error.getStatus().value()).isEqualTo(413);
        assertThat(store.usedBytes()).isEqualTo(10);
        assertThat(Files.exists(store.root().resolve(exact.storageKey()))).isTrue();
        assertThat(list(store.root().resolve("tmp"))).isEmpty();
    }

    @Test
    void acceptsFileExactlyFillingTotalQuotaAndRejectsNextByte() throws Exception {
        var first = store.save(part("a.bin", chunks(new byte[8])), 100, 10).block();
        var second = store.save(part("b.bin", chunks(new byte[2])), 100, 10).block();
        assertThat(first).isNotNull();
        assertThat(second).isNotNull();
        assertThat(store.usedBytes()).isEqualTo(10);
        var error = catchThrowableOfType(() -> store.save(part("c.bin", chunks(new byte[1])),
            100, 10).block(), ChatException.class);
        assertThat(error).isNotNull();
        assertThat(error.getStatus().value()).isEqualTo(413);
        assertThat(store.usedBytes()).isEqualTo(10);
        assertThat(Files.exists(store.root().resolve(first.storageKey()))).isTrue();
        assertThat(Files.exists(store.root().resolve(second.storageKey()))).isTrue();
        assertThat(list(store.root().resolve("tmp"))).isEmpty();
    }

    @Test
    void zeroLimitsMeanUnlimitedForSingleFileAndTotal() throws Exception {
        var first = store.save(part("a.bin", chunks(new byte[4096])), 0, 0).block();
        var second = store.save(part("b.bin", chunks(new byte[4096])), 0, 0).block();
        assertThat(first).isNotNull();
        assertThat(second).isNotNull();
        assertThat(store.usedBytes()).isEqualTo(8192);
    }

    @Test
    void rejectsEmptyFilesWithoutLeavingQuotaOrTempData() throws Exception {
        var error = catchThrowableOfType(() -> store.save(part("empty.txt", Flux.empty()),
            100, 100).block(), ChatException.class);
        assertThat(error).isNotNull();
        assertThat(error.getStatus().value()).isEqualTo(400);
        assertThat(store.usedBytes()).isZero();
        assertThat(list(store.root().resolve("tmp"))).isEmpty();
        assertThat(list(store.root().resolve("files"))).isEmpty();
    }

    @Test
    void concurrentReservationsNeverExceedTotalLimit() throws Exception {
        int tasks = 40;
        var pool = Executors.newFixedThreadPool(8);
        var start = new CountDownLatch(1);
        var accepted = new AtomicInteger();
        var futures = new ArrayList<java.util.concurrent.Future<?>>();
        try {
            for (int i = 0; i < tasks; i++) {
                futures.add(pool.submit(() -> {
                    try {
                        start.await();
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        return null;
                    }
                    if (store.reserve(1, 10)) {
                        accepted.incrementAndGet();
                    }
                    return null;
                }));
            }
            start.countDown();
            for (var future : futures) {
                future.get(10, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(accepted.get()).isEqualTo(10);
        assertThat(store.usedBytes()).isEqualTo(10);
    }

    private static List<DataBuffer> chunks(byte[]... items) {
        var factory = DefaultDataBufferFactory.sharedInstance;
        var buffers = new ArrayList<DataBuffer>();
        for (var item : items) {
            buffers.add(factory.wrap(item));
        }
        return buffers;
    }

    private static FilePart part(String filename, List<DataBuffer> buffers) {
        FilePart part = Mockito.mock(FilePart.class);
        when(part.filename()).thenReturn(filename);
        when(part.content()).thenReturn(Flux.fromIterable(buffers));
        return part;
    }

    private static FilePart part(String filename, Flux<DataBuffer> content) {
        FilePart part = Mockito.mock(FilePart.class);
        when(part.filename()).thenReturn(filename);
        when(part.content()).thenReturn(content);
        return part;
    }

    private static List<Path> list(Path directory) throws Exception {
        try (var stream = Files.list(directory)) {
            return stream.toList();
        }
    }
}
