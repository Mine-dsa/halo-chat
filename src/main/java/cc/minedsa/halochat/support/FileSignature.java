package cc.minedsa.halochat.support;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Set;

/**
 * Detects the small set of raster image formats that may be rendered inline.
 * Everything else is always downloaded as an opaque attachment, so the
 * declared filename and multipart Content-Type are never trusted for MIME.
 */
public final class FileSignature {

    private static final byte[] PNG = {(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};
    private static final Set<String> INLINE_IMAGES = Set.of(
        "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"
    );

    private FileSignature() {
    }

    public static String detect(Path path) {
        try (var input = Files.newInputStream(path)) {
            return detect(input.readNBytes(32));
        } catch (IOException e) {
            return null;
        }
    }

    public static String detect(byte[] header) {
        if (header == null) {
            return null;
        }
        if (header.length >= PNG.length) {
            boolean png = true;
            for (int i = 0; i < PNG.length; i++) {
                if (header[i] != PNG[i]) {
                    png = false;
                    break;
                }
            }
            if (png) {
                return "image/png";
            }
        }
        if (header.length >= 3 && (header[0] & 0xFF) == 0xFF && (header[1] & 0xFF) == 0xD8
            && (header[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if (startsWith(header, "GIF87a") || startsWith(header, "GIF89a")) {
            return "image/gif";
        }
        if (header.length >= 12 && startsWith(header, "RIFF")
            && ascii(header, 8, 4).equals("WEBP")) {
            return "image/webp";
        }
        if (header.length >= 12 && ascii(header, 4, 4).equals("ftyp")) {
            var brand = ascii(header, 8, 4);
            if (brand.equals("avif") || brand.equals("avis")) {
                return "image/avif";
            }
        }
        if (header.length >= 2 && ascii(header, 0, 2).equals("BM")) {
            return "image/bmp";
        }
        return null;
    }

    public static String inlineImageType(String mediaType) {
        if (mediaType == null) {
            return null;
        }
        var normalized = mediaType.strip().toLowerCase(java.util.Locale.ROOT);
        return INLINE_IMAGES.contains(normalized) ? normalized : null;
    }

    private static boolean startsWith(byte[] data, String prefix) {
        var expected = prefix.getBytes(StandardCharsets.US_ASCII);
        return data.length >= expected.length
            && Arrays.equals(data, 0, expected.length, expected, 0, expected.length);
    }

    private static String ascii(byte[] data, int offset, int length) {
        if (data.length < offset + length) {
            return "";
        }
        return new String(data, offset, length, StandardCharsets.US_ASCII);
    }
}
