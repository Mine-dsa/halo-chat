package cc.minedsa.halochat.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class FileSignatureTest {

    @Test
    void detectsOnlyKnownSafeRasterHeaders() {
        assertThat(FileSignature.detect(new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}))
            .isEqualTo("image/png");
        assertThat(FileSignature.detect(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0x00}))
            .isEqualTo("image/jpeg");
        assertThat(FileSignature.detect("GIF89a".getBytes(StandardCharsets.US_ASCII)))
            .isEqualTo("image/gif");
        assertThat(FileSignature.detect("RIFF0000WEBP".getBytes(StandardCharsets.US_ASCII)))
            .isEqualTo("image/webp");
        assertThat(FileSignature.detect("0000ftypavif".getBytes(StandardCharsets.US_ASCII)))
            .isEqualTo("image/avif");
        assertThat(FileSignature.detect("BM000000".getBytes(StandardCharsets.US_ASCII)))
            .isEqualTo("image/bmp");
    }

    @Test
    void doesNotTrustActiveOrDeclaredContentTypes() {
        assertThat(FileSignature.detect("<svg onload=alert(1)>".getBytes(StandardCharsets.UTF_8)))
            .isNull();
        assertThat(FileSignature.detect("<html><script>".getBytes(StandardCharsets.UTF_8)))
            .isNull();
        assertThat(FileSignature.detect("MZ".getBytes(StandardCharsets.US_ASCII))).isNull();
        assertThat(FileSignature.inlineImageType("image/svg+xml")).isNull();
        assertThat(FileSignature.inlineImageType("text/html")).isNull();
        assertThat(FileSignature.inlineImageType(" IMAGE/PNG ")).isEqualTo("image/png");
    }
}
