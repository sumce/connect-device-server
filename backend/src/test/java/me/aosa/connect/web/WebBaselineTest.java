package me.aosa.connect.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import me.aosa.connect.support.CapturingRequestAuditSink;
import me.aosa.connect.support.MutableDatabaseReadiness;
import me.aosa.connect.support.TestProperties;
import me.aosa.connect.support.TestSupportConfiguration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestSupportConfiguration.class)
class WebBaselineTest {

    private static final String PUBLIC_URL = "https://connect.example.com";
    private static final String ORIGIN_REJECTED_MESSAGE = "请求来源校验失败。";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        TestProperties.registerSecrets(registry);
    }

    @Value("${local.server.port}")
    int port;

    @Autowired
    CapturingRequestAuditSink audit;

    @Autowired
    MutableDatabaseReadiness readiness;

    private final HttpClient client = HttpClient.newHttpClient();

    @BeforeEach
    void reset() {
        audit.clear();
        readiness.setReady(true);
    }

    @Test
    void problemBodiesAndAuditLog() throws Exception {
        HttpResponse<String> missing = send("GET", "/api/v1/missing?token=SECRET_QUERY", Map.of());
        String missingRequestId = assertProblem(missing, 404, "NOT_FOUND", "资源不存在。");
        assertEquals("no-store", header(missing, "Cache-Control"));

        RequestAuditRecord missingLog = audit.await(missingRequestId);
        assertEquals("GET", missingLog.method());
        assertEquals("/api/v1/missing", missingLog.path());
        assertEquals(404, missingLog.status());
        assertEquals("NOT_FOUND", missingLog.code());
        assertFalse(missingLog.path().contains("?"));
        assertFalse(audit.records().toString().contains("SECRET_QUERY"));

        HttpResponse<String> boom = send("GET", "/api/v1/boom", Map.of());
        String boomRequestId = assertProblem(boom, 500, "INTERNAL_ERROR", "服务暂时不可用，请稍后重试。");
        assertFalse(boom.body().contains("SECRET_SHOULD_NOT_LEAK"));

        RequestAuditRecord boomLog = audit.await(boomRequestId);
        assertEquals("/api/v1/boom", boomLog.path());
        assertEquals(500, boomLog.status());
        assertEquals("INTERNAL_ERROR", boomLog.code());
        assertFalse(audit.records().toString().contains("SECRET_SHOULD_NOT_LEAK"));
    }

    @Test
    void writeRequestsRequireOriginAndMarker() throws Exception {
        HttpResponse<String> missingOrigin = send("POST", "/api/v1/me", Map.of());
        String rejectedRequestId = assertProblem(
            missingOrigin, 403, "ORIGIN_REJECTED", ORIGIN_REJECTED_MESSAGE
        );
        RequestAuditRecord rejectedLog = audit.await(rejectedRequestId);
        assertEquals("ORIGIN_REJECTED", rejectedLog.code());
        assertEquals(403, rejectedLog.status());

        assertEquals(
            403,
            send("POST", "/api/v1/me", Map.of(
                "Origin", "https://evil.example",
                "X-Connect-Device", "1"
            )).statusCode()
        );
        assertEquals(
            403,
            send("POST", "/api/v1/me", Map.of("Origin", PUBLIC_URL)).statusCode()
        );
        assertEquals(
            204,
            send("POST", "/api/v1/me", Map.of(
                "Origin", PUBLIC_URL,
                "X-Connect-Device", "1"
            )).statusCode()
        );
        assertEquals(204, send("GET", "/api/v1/me", Map.of()).statusCode());

        HttpResponse<String> preflight = send("OPTIONS", "/api/v1/me", Map.of(
            "Origin", "https://evil.example",
            "Access-Control-Request-Method", "POST"
        ));
        assertProblem(preflight, 403, "ORIGIN_REJECTED", ORIGIN_REJECTED_MESSAGE);

        List<Map.Entry<String, String>> exempt = List.of(
            Map.entry("POST", "/api/v1/pairings/redeem"),
            Map.entry("POST", "/mcp"),
            Map.entry("POST", "/oauth2/token"),
            Map.entry("GET", "/.well-known/oauth-authorization-server"),
            Map.entry("GET", "/ws/v1/device")
        );
        for (Map.Entry<String, String> route : exempt) {
            assertEquals(
                204,
                send(route.getKey(), route.getValue(), Map.of()).statusCode(),
                route.getKey() + " " + route.getValue()
            );
        }
    }

    @Test
    void readinessReportsDatabaseState() throws Exception {
        HttpResponse<String> up = send("GET", "/health/ready", Map.of());
        assertEquals(200, up.statusCode());
        assertEquals("up", MAPPER.readTree(up.body()).get("status").asText());

        readiness.setReady(false);
        HttpResponse<String> down = send("GET", "/health/ready", Map.of());
        assertEquals(503, down.statusCode());
        assertEquals("down", MAPPER.readTree(down.body()).get("status").asText());

        readiness.setReady(true);
        HttpResponse<String> recovered = send("GET", "/health/ready", Map.of());
        assertEquals(200, recovered.statusCode());
        assertEquals("up", MAPPER.readTree(recovered.body()).get("status").asText());
    }

    @Test
    void securityHeadersAndNoStoreAreApplied() throws Exception {
        HttpResponse<String> api = send("GET", "/api/v1/me", Map.of());
        assertEquals(204, api.statusCode());
        assertNoStore(api);
        assertSecurityHeaders(api);

        HttpResponse<String> notFound = send("GET", "/api/v1/missing", Map.of());
        assertEquals(404, notFound.statusCode());
        assertNoStore(notFound);
        assertSecurityHeaders(notFound);

        HttpResponse<String> rejected = send("POST", "/api/v1/me", Map.of());
        assertEquals(403, rejected.statusCode());
        assertNoStore(rejected);
        assertSecurityHeaders(rejected);

        HttpResponse<String> health = send("GET", "/health/ready", Map.of());
        assertEquals(200, health.statusCode());
        assertSecurityHeaders(health);
    }

    private HttpResponse<String> send(String method, String path, Map<String, String> headers) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
            .timeout(Duration.ofSeconds(10))
            .method(method, HttpRequest.BodyPublishers.noBody());
        headers.forEach(builder::header);
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static String assertProblem(
        HttpResponse<String> response,
        int expectedStatus,
        String expectedCode,
        String expectedMessage
    ) {
        assertEquals(expectedStatus, response.statusCode());
        JsonNode body;
        try {
            body = MAPPER.readTree(response.body());
        } catch (Exception exception) {
            throw new AssertionError("Response is not JSON: " + response.body(), exception);
        }
        assertEquals(3, body.size());
        assertTrue(body.has("code"));
        assertTrue(body.has("message"));
        assertTrue(body.has("requestId"));
        assertEquals(expectedCode, body.get("code").asText());
        assertEquals(expectedMessage, body.get("message").asText());

        String requestId = body.get("requestId").asText();
        UUID parsed = UUID.fromString(requestId);
        assertEquals(4, parsed.version());
        assertEquals(requestId, header(response, "X-Request-Id"));
        return requestId;
    }

    private static String header(HttpResponse<String> response, String name) {
        return response.headers().firstValue(name).orElse(null);
    }

    private static void assertNoStore(HttpResponse<String> response) {
        assertEquals("no-store", header(response, "Cache-Control"));
    }

    private static void assertSecurityHeaders(HttpResponse<String> response) {
        assertEquals("nosniff", header(response, "X-Content-Type-Options"));
        assertEquals("DENY", header(response, "X-Frame-Options"));
        assertNotNull(header(response, "Content-Security-Policy"));
        assertTrue(header(response, "Content-Security-Policy").contains("default-src 'self'"));
        assertEquals("no-referrer", header(response, "Referrer-Policy"));
        assertNull(header(response, "X-Powered-By"));
    }
}
