package me.aosa.connect.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ConfigLoaderTest {

    private static final List<String> SECRET_NAMES = List.of(
        "DB_PASSWORD_FILE", "OAUTH_CLIENT_SECRET_FILE", "PAIRING_HMAC_KEY_FILE"
    );
    private static final Map<String, String> SECRET_VALUES = Map.of(
        "DB_PASSWORD_FILE", "db-password",
        "OAUTH_CLIENT_SECRET_FILE", "oauth-secret",
        "PAIRING_HMAC_KEY_FILE", "pairing-hmac-key"
    );

    @TempDir
    Path directory;

    private Map<String, String> environment;

    @BeforeEach
    void setUp() throws IOException {
        environment = new HashMap<>();
        environment.put("PUBLIC_URL", "https://connect.example.com");
        for (String name : SECRET_NAMES) {
            Path file = Files.writeString(
                directory.resolve(name),
                SECRET_VALUES.get(name).toLowerCase(Locale.ROOT) + "\n"
            );
            environment.put(name, file.toString());
        }
    }

    @Test
    void loadsDocumentedDefaultsAndReadsSecretFiles() {
        AppSettings settings = ConfigLoader.load(environment);

        assertEquals("https://connect.example.com", settings.publicUrl());
        assertEquals(RegistrationMode.FIRST, settings.registration());
        assertEquals(0, settings.trustProxyHops());
        assertEquals(30, settings.auditRetentionDays());
        assertEquals("db", settings.db().host());
        assertEquals(5432, settings.db().port());
        assertEquals("connect", settings.db().name());
        assertEquals("connect_app", settings.db().user());
        assertEquals("db-password", settings.db().password());
        assertEquals(10, settings.db().poolMax());
        assertEquals("oauth-secret", settings.secrets().oauthClientSecret());
        assertEquals("pairing-hmac-key", settings.secrets().pairingHmacKey());
    }

    @Test
    void redactsSecretsFromToString() {
        AppSettings settings = ConfigLoader.load(environment);

        assertFalse(settings.toString().contains("db-password"));
        assertFalse(settings.toString().contains("oauth-secret"));
        assertFalse(settings.toString().contains("pairing-hmac-key"));
        assertTrue(settings.toString().contains("password=***"));
    }

    @Test
    void acceptsExplicitOverrides() {
        environment.put("REGISTRATION", "closed");
        environment.put("TRUST_PROXY_HOPS", "2");
        environment.put("AUDIT_RETENTION_DAYS", "7");
        environment.put("DB_HOST", "127.0.0.1");
        environment.put("DB_PORT", "6543");
        environment.put("DB_NAME", "other");
        environment.put("DB_USER", "app");
        environment.put("DB_POOL_MAX", "4");

        AppSettings settings = ConfigLoader.load(environment);

        assertEquals(RegistrationMode.CLOSED, settings.registration());
        assertEquals(2, settings.trustProxyHops());
        assertEquals(7, settings.auditRetentionDays());
        assertEquals("127.0.0.1", settings.db().host());
        assertEquals(6543, settings.db().port());
        assertEquals("other", settings.db().name());
        assertEquals("app", settings.db().user());
        assertEquals(4, settings.db().poolMax());
    }

    @Test
    void rejectsMissingOrMalformedPublicUrl() {
        environment.remove("PUBLIC_URL");
        assertConfigError(() -> ConfigLoader.load(environment), "PUBLIC_URL is required");

        List<String> invalid = List.of(
            "not a url",
            "https://connect.example.com/path",
            "https://connect.example.com/?x=1",
            "https://connect.example.com/#fragment",
            "http://connect.example.com",
            "https://user:password@connect.example.com"
        );
        for (String value : invalid) {
            Map<String, String> copy = new HashMap<>(environment);
            copy.put("PUBLIC_URL", value);
            ConfigException exception = assertThrows(
                ConfigException.class,
                () -> ConfigLoader.load(copy),
                value
            );
            assertFalse(exception.getMessage().contains("password"), exception.getMessage());
        }
    }

    @Test
    void allowsHttpOnlyForLoopbackOrigins() {
        for (String value : List.of("http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000")) {
            Map<String, String> copy = new HashMap<>(environment);
            copy.put("PUBLIC_URL", value);
            AppSettings settings = ConfigLoader.load(copy);
            assertEquals(value, settings.publicUrl());
        }

        Map<String, String> copy = new HashMap<>(environment);
        copy.put("PUBLIC_URL", "https://connect.example.com/");
        assertEquals("https://connect.example.com", ConfigLoader.load(copy).publicUrl());

        copy.put("PUBLIC_URL", "https://connect.example.com:443");
        assertEquals("https://connect.example.com", ConfigLoader.load(copy).publicUrl());
    }

    @Test
    void rejectsInvalidEnumsAndNumbers() {
        Map<String, String> registration = new HashMap<>(environment);
        registration.put("REGISTRATION", "everyone");
        assertConfigError(() -> ConfigLoader.load(registration), "REGISTRATION must be one of");

        Map<String, String> copy;
        for (String value : List.of("-1", "abc", "1.5")) {
            copy = new HashMap<>(environment);
            copy.put("TRUST_PROXY_HOPS", value);
            Map<String, String> current = copy;
            assertConfigError(() -> ConfigLoader.load(current), "TRUST_PROXY_HOPS must be");
        }
        for (String value : List.of("0", "-1", "abc")) {
            copy = new HashMap<>(environment);
            copy.put("AUDIT_RETENTION_DAYS", value);
            Map<String, String> current = copy;
            assertConfigError(() -> ConfigLoader.load(current), "AUDIT_RETENTION_DAYS must be");
        }
        for (String value : List.of("0", "70000", "abc")) {
            copy = new HashMap<>(environment);
            copy.put("DB_PORT", value);
            Map<String, String> current = copy;
            assertConfigError(() -> ConfigLoader.load(current), "DB_PORT must be");
        }
        copy = new HashMap<>(environment);
        copy.put("DB_POOL_MAX", "0");
        Map<String, String> current = copy;
        assertConfigError(() -> ConfigLoader.load(current), "DB_POOL_MAX must be");
    }

    @Test
    void rejectsBadSecretFilesWithoutLeakingContents() throws IOException {
        Map<String, String> withoutDbPassword = new HashMap<>(environment);
        withoutDbPassword.remove("DB_PASSWORD_FILE");
        assertConfigError(() -> ConfigLoader.load(withoutDbPassword), "DB_PASSWORD_FILE is required");

        Map<String, String> copy;
        copy = new HashMap<>(environment);
        copy.put("DB_PASSWORD_FILE", directory.resolve("missing").toString());
        Map<String, String> missing = copy;
        assertConfigError(() -> ConfigLoader.load(missing), "DB_PASSWORD_FILE is not readable");

        Path empty = Files.writeString(directory.resolve("empty"), "\n");
        for (String name : List.of("OAUTH_CLIENT_SECRET_FILE", "PAIRING_HMAC_KEY_FILE")) {
            copy = new HashMap<>(environment);
            copy.put(name, empty.toString());
            Map<String, String> current = copy;
            assertConfigError(() -> ConfigLoader.load(current), name + " is empty");
        }

        String marker = "TOP-SECRET-VALUE";
        Path markerFile = Files.writeString(directory.resolve("marker"), marker);
        copy = new HashMap<>(environment);
        copy.put("PUBLIC_URL", "https://connect.example.com/path");
        copy.put("DB_PASSWORD_FILE", markerFile.toString());
        Map<String, String> markerEnvironment = copy;
        ConfigException exception = assertThrows(ConfigException.class, () -> ConfigLoader.load(markerEnvironment));
        assertFalse(exception.getMessage().contains(marker));
    }

    private static void assertConfigError(Runnable action, String expectedMessagePart) {
        ConfigException exception = assertThrows(ConfigException.class, action::run);
        assertTrue(exception.getMessage().contains(expectedMessagePart), exception.getMessage());
    }
}
