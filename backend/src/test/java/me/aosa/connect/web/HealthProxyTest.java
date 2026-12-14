package me.aosa.connect.web;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import me.aosa.connect.support.TestProperties;
import me.aosa.connect.support.TestSupportConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = "TRUST_PROXY_HOPS=1"
)
@Import(TestSupportConfiguration.class)
class HealthProxyTest {

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        TestProperties.registerSecrets(registry);
    }

    @Value("${local.server.port}")
    int port;

    private final HttpClient client = HttpClient.newHttpClient();

    @Test
    void readinessRejectsPublicClientsButAllowsPrivateOnes() throws Exception {
        HttpResponse<String> publicClient = send(Map.of("X-Forwarded-For", "203.0.113.7"));
        assertEquals(403, publicClient.statusCode());
        assertEquals("", publicClient.body());

        HttpResponse<String> privateClient = send(Map.of("X-Forwarded-For", "127.0.0.1"));
        assertEquals(200, privateClient.statusCode());
        assertEquals("{\"status\":\"up\"}", privateClient.body());
    }

    private HttpResponse<String> send(Map<String, String> headers) throws Exception {
        HttpRequest.Builder builder = HttpRequest
            .newBuilder(URI.create("http://127.0.0.1:" + port + "/health/ready"))
            .timeout(Duration.ofSeconds(10))
            .GET();
        headers.forEach(builder::header);
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }
}
