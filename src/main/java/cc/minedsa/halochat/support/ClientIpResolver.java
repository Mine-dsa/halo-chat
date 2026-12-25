package cc.minedsa.halochat.support;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import org.springframework.web.server.ServerWebExchange;

/**
 * Resolves the client address without trusting arbitrary forwarding headers.
 * Forwarded values are only honoured when the direct peer is a loopback or
 * private-network proxy; the rightmost non-proxy hop is used so a client
 * cannot prepend a forged address.
 */
@Slf4j
public final class ClientIpResolver {

    private ClientIpResolver() {
    }

    public static String resolve(ServerWebExchange exchange) {
        var remote = remoteAddress(exchange);
        if (!StringUtils.hasText(remote)) {
            return "unknown";
        }
        if (!isTrustedProxy(remote)) {
            return remote;
        }
        var headers = exchange.getRequest().getHeaders();
        var forwarded = headers.getFirst("X-Forwarded-For");
        if (StringUtils.hasText(forwarded)) {
            var parts = forwarded.split(",");
            for (int i = parts.length - 1; i >= 0; i--) {
                var candidate = normalizeLiteral(parts[i]);
                if (candidate == null) {
                    break;
                }
                if (!isTrustedProxy(candidate)) {
                    return candidate;
                }
            }
        }
        var realIp = normalizeLiteral(headers.getFirst("X-Real-IP"));
        if (realIp != null) {
            return realIp;
        }
        return remote;
    }

    public static boolean isSecure(ServerWebExchange exchange) {
        if ("https".equalsIgnoreCase(exchange.getRequest().getURI().getScheme())) {
            return true;
        }
        var remote = remoteAddress(exchange);
        if (!StringUtils.hasText(remote) || !isTrustedProxy(remote)) {
            return false;
        }
        var forwarded = exchange.getRequest().getHeaders().getFirst("X-Forwarded-Proto");
        if (!StringUtils.hasText(forwarded)) {
            return false;
        }
        var first = forwarded.split(",")[0].strip();
        return "https".equalsIgnoreCase(first);
    }

    public static boolean isTrustedProxy(String ip) {
        var address = parseLiteral(ip);
        if (address == null) {
            return false;
        }
        if (address.isLoopbackAddress() || address.isSiteLocalAddress()
            || address.isLinkLocalAddress()) {
            return true;
        }
        var raw = address.getAddress();
        // fc00::/7 is the IPv6 unique-local proxy network.
        return raw.length == 16 && (raw[0] & 0xfe) == 0xfc;
    }

    public static boolean isIpLiteral(String value) {
        return parseLiteral(value) != null;
    }

    private static String remoteAddress(ServerWebExchange exchange) {
        InetSocketAddress remote = exchange.getRequest().getRemoteAddress();
        if (remote == null || remote.getAddress() == null) {
            return null;
        }
        return stripZone(remote.getAddress().getHostAddress());
    }

    private static String normalizeLiteral(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        var value = raw.strip();
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
            value = value.substring(1, value.length() - 1).strip();
        }
        if (value.startsWith("[")) {
            int close = value.indexOf(']');
            if (close <= 1) {
                return null;
            }
            var rest = value.substring(close + 1);
            if (!rest.isEmpty() && !rest.matches(":\\d{1,5}")) {
                return null;
            }
            value = value.substring(1, close);
        }
        return parseLiteral(value) == null ? null : stripZone(value);
    }

    private static String stripZone(String value) {
        if (value == null) {
            return null;
        }
        int zone = value.indexOf('%');
        return zone > 0 ? value.substring(0, zone) : value;
    }

    private static InetAddress parseLiteral(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        var value = raw.strip();
        boolean ipv4 = value.matches("\\d{1,3}(\\.\\d{1,3}){3}");
        boolean ipv6 = value.indexOf(':') >= 0 && value.matches("[0-9a-fA-F:.]+");
        if (!ipv4 && !ipv6) {
            return null;
        }
        if (ipv4) {
            for (var part : value.split("\\.")) {
                if (Integer.parseInt(part) > 255) {
                    return null;
                }
            }
        }
        try {
            // Only literal syntax reaches getByName, so no DNS lookup is triggered.
            return InetAddress.getByName(value);
        } catch (Exception e) {
            log.debug("Rejected malformed IP literal");
            return null;
        }
    }
}
