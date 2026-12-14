package me.aosa.connect.support;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.test.context.DynamicPropertyRegistry;

public final class TestProperties {

    private TestProperties() {
    }

    public static void registerSecrets(DynamicPropertyRegistry registry) {
        try {
            Path directory = Files.createTempDirectory("cd-test-secrets-");
            TestSecrets secrets = TestSecrets.create(directory);
            registry.add("PUBLIC_URL", () -> "https://connect.example.com");
            registry.add("DB_HOST", () -> "127.0.0.1");
            registry.add("DB_PORT", () -> "1");
            registry.add("DB_PASSWORD_FILE", () -> secrets.dbPassword().toString());
            registry.add("OAUTH_CLIENT_SECRET_FILE", () -> secrets.oauthClientSecret().toString());
            registry.add("PAIRING_HMAC_KEY_FILE", () -> secrets.pairingHmacKey().toString());
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }
}
