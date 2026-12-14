package me.aosa.connect.support;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

public record TestSecrets(Path dbPassword, Path oauthClientSecret, Path pairingHmacKey) {

    public static TestSecrets create(Path directory) throws IOException {
        return create(directory, "db-password");
    }

    public static TestSecrets create(Path directory, String databasePassword) throws IOException {
        Files.createDirectories(directory);
        Path dbPassword = Files.writeString(
            directory.resolve("db_password"), databasePassword + "\n", StandardCharsets.UTF_8
        );
        Path oauthClientSecret = Files.writeString(
            directory.resolve("oauth_client_secret"), "oauth-secret\n", StandardCharsets.UTF_8
        );
        Path pairingHmacKey = Files.writeString(
            directory.resolve("pairing_hmac_key"), "pairing-hmac-key\n", StandardCharsets.UTF_8
        );
        return new TestSecrets(dbPassword, oauthClientSecret, pairingHmacKey);
    }
}
