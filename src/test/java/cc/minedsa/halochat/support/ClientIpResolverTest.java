package cc.minedsa.halochat.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import org.junit.jupiter.api.Test;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;

class ClientIpResolverTest {

    @Test
    void ignoresForwardedHeadersFromPublicPeers() throws Exception {
        var exchange = exchange("198.51.100.7", "1.2.3.4", null);
        assertThat(ClientIpResolver.resolve(exchange)).isEqualTo("198.51.100.7");
        assertThat(ClientIpResolver.isSecure(exchange)).isFalse();
    }

    @Test
    void trustedProxyUsesRightmostNonProxyHopAndCannotBeSpoofedByLeftmostValue()
        throws Exception {
        var exchange = exchange("127.0.0.1", "1.2.3.4, 198.51.100.23, 10.0.0.2", "https");
        assertThat(ClientIpResolver.resolve(exchange)).isEqualTo("198.51.100.23");
        assertThat(ClientIpResolver.isSecure(exchange)).isTrue();
    }

    @Test
    void invalidForwardedValueFallsBackToDirectProxyAddress() throws Exception {
        var exchange = exchange("127.0.0.1", "not-an-ip", null);
        assertThat(ClientIpResolver.resolve(exchange)).isEqualTo("127.0.0.1");
    }

    @Test
    void recognizesTrustedProxyNetworks() {
        assertThat(ClientIpResolver.isTrustedProxy("127.0.0.1")).isTrue();
        assertThat(ClientIpResolver.isTrustedProxy("10.1.2.3")).isTrue();
        assertThat(ClientIpResolver.isTrustedProxy("192.168.1.5")).isTrue();
        assertThat(ClientIpResolver.isTrustedProxy("172.16.0.8")).isTrue();
        assertThat(ClientIpResolver.isTrustedProxy("fd00::1")).isTrue();
        assertThat(ClientIpResolver.isTrustedProxy("8.8.8.8")).isFalse();
        assertThat(ClientIpResolver.isTrustedProxy("example.com")).isFalse();
    }

    private static MockServerWebExchange exchange(String remote, String forwarded, String proto)
        throws Exception {
        var builder = MockServerHttpRequest.get("/")
            .remoteAddress(new InetSocketAddress(InetAddress.getByName(remote), 43210));
        if (forwarded != null) {
            builder.header("X-Forwarded-For", forwarded);
        }
        if (proto != null) {
            builder.header("X-Forwarded-Proto", proto);
        }
        return MockServerWebExchange.from(builder.build());
    }
}
