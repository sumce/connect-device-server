package me.aosa.connect.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import me.aosa.connect.support.TcpProxy;
import me.aosa.connect.support.TestSecrets;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@EnabledIfEnvironmentVariable(named = "TEST_DB_HOST", matches = ".+")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ReadinessDatabaseIntegrationTest {

    private static TcpProxy proxy;
    private static TestSecrets secrets;
    private static String targetHost;
    private static int targetPort;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) throws IOException {
        targetHost = env("TEST_DB_HOST", "127.0.0.1");
        targetPort = Integer.parseInt(env("TEST_DB_PORT", "5432"));
        Path directory = Files.createTempDirectory("cd-db-integration-");
        secrets = TestSecrets.create(directory, env("TEST_DB_PASSWORD", "connect"));
        proxy = TcpProxy.start(targetHost, targetPort);

        registry.add("PUBLIC_URL", () -> "http://localhost:3000");
        registry.add("DB_HOST", () -> "127.0.0.1");
        registry.add("DB_PORT", () -> String.valueOf(proxy.port()));
        registry.add("DB_NAME", () -> env("TEST_DB_NAME", "connect"));
        registry.add("DB_USER", () -> env("TEST_DB_USER", "connect"));
        registry.add("DB_PASSWORD_FILE", () -> secrets.dbPassword().toString());
        registry.add("DB_POOL_MAX", () -> "2");
        registry.add("OAUTH_CLIENT_SECRET_FILE", () -> secrets.oauthClientSecret().toString());
        registry.add("PAIRING_HMAC_KEY_FILE", () -> secrets.pairingHmacKey().toString());
    }

    @Value("${local.server.port}")
    int port;

    private final HttpClient client = HttpClient.newHttpClient();

    @AfterAll
    static void stopProxy() {
        if (proxy != null) {
            proxy.close();
        }
    }

    @Test
    @Timeout(30)
    void readinessGoesDownAndRecoversWithTheSameApp() throws Exception {
        assertEquals(200, readiness().statusCode());
        assertEquals("{\"status\":\"up\"}", readiness().body());

        int proxyPort = proxy.port();
        proxy.close();
        assertEquals(503, readiness().statusCode());
        assertEquals("{\"status\":\"down\"}", readiness().body());

        proxy = TcpProxy.start(targetHost, targetPort, proxyPort);
        HttpResponse<String> recovered = null;
        long deadline = System.nanoTime() + 5_000_000_000L;
        while (System.nanoTime() < deadline) {
            recovered = readiness();
            if (recovered.statusCode() == 200) {
                break;
            }
            Thread.sleep(100);
        }
        assertNotNull(recovered);
        assertEquals(200, recovered.statusCode());
        assertEquals("{\"status\":\"up\"}", recovered.body());
    }

    private HttpResponse<String> readiness() throws Exception {
        HttpRequest request = HttpRequest
            .newBuilder(URI.create("http://127.0.0.1:" + port + "/health/ready"))
            .timeout(Duration.ofSeconds(10))
            .GET()
            .build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private static String env(String name, String defaultValue) {
        String value = System.getenv(name);
        return value == null || value.isEmpty() ? defaultValue : value;
    }
}
