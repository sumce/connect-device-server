package me.aosa.connect.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "SCHEMA_ASSERT_DB_URL", matches = ".+")
class SchemaAssertionTest {

    private static final List<String> EXPECTED_TABLES = List.of(
        "users", "sessions", "pairings", "devices", "oauth_clients", "oauth_flows",
        "oauth_codes", "grants", "grant_devices", "oauth_tokens", "events"
    );
    private static final Map<String, List<String>> REQUIRED_COLUMNS = Map.of(
        "grants", List.of("current_scope", "expires_at", "revoked_at"),
        "oauth_tokens", List.of("kind", "rotated_from", "consumed_at", "expires_at"),
        "oauth_codes", List.of("code_challenge", "code_challenge_method", "consumed_at"),
        "sessions", List.of("id", "token_hash", "expires_at"),
        "events", List.of("request_id", "device_id", "action", "outcome", "at")
    );

    @Test
    void schemaHasExpectedTablesColumnsAndCascade() throws Exception {
        String url = System.getenv("SCHEMA_ASSERT_DB_URL");
        String user = env("SCHEMA_ASSERT_DB_USER", "connect");
        String password = env("SCHEMA_ASSERT_DB_PASSWORD", "connect");

        try (Connection connection = DriverManager.getConnection(url, user, password)) {
            Set<String> tables = queryStrings(
                connection,
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
                null
            );
            for (String table : EXPECTED_TABLES) {
                assertTrue(tables.contains(table), "missing table " + table);
            }

            for (Map.Entry<String, List<String>> entry : REQUIRED_COLUMNS.entrySet()) {
                Set<String> columns = queryStrings(
                    connection,
                    "SELECT column_name FROM information_schema.columns "
                        + "WHERE table_schema = 'public' AND table_name = ?",
                    entry.getKey()
                );
                for (String column : entry.getValue()) {
                    assertTrue(columns.contains(column), entry.getKey() + " missing column " + column);
                }
            }

            String probe = "cascade_probe_" + UUID.randomUUID();
            UUID userId = UUID.randomUUID();
            UUID deviceId = UUID.randomUUID();
            try (PreparedStatement insertUser = connection.prepareStatement(
                "INSERT INTO users (id, username, normalized_name, password_hash, recovery_hash) "
                    + "VALUES (?, ?, ?, 'x', 'y')"
            )) {
                insertUser.setObject(1, userId);
                insertUser.setString(2, probe);
                insertUser.setString(3, probe);
                insertUser.executeUpdate();
            }
            try (PreparedStatement insertDevice = connection.prepareStatement(
                "INSERT INTO devices (id, owner_id, name, platform, token_hash) VALUES (?, ?, 'probe', 'test', ?)"
            )) {
                insertDevice.setObject(1, deviceId);
                insertDevice.setObject(2, userId);
                insertDevice.setString(3, "probe-token-" + UUID.randomUUID());
                insertDevice.executeUpdate();
            }
            try (PreparedStatement insertSession = connection.prepareStatement(
                "INSERT INTO sessions (id, owner_id, token_hash, expires_at) "
                    + "VALUES (?, ?, ?, now() + interval '1 day')"
            )) {
                insertSession.setObject(1, UUID.randomUUID());
                insertSession.setObject(2, userId);
                insertSession.setString(3, "probe-session-" + UUID.randomUUID());
                insertSession.executeUpdate();
            }
            try (PreparedStatement deleteUser = connection.prepareStatement("DELETE FROM users WHERE id = ?")) {
                deleteUser.setObject(1, userId);
                deleteUser.executeUpdate();
            }

            Map<String, Long> leftovers = new HashMap<>();
            try (PreparedStatement count = connection.prepareStatement(
                "SELECT (SELECT count(*) FROM devices WHERE owner_id = ?) AS devices, "
                    + "(SELECT count(*) FROM sessions WHERE owner_id = ?) AS sessions"
            )) {
                count.setObject(1, userId);
                count.setObject(2, userId);
                try (ResultSet rows = count.executeQuery()) {
                    assertTrue(rows.next());
                    leftovers.put("devices", rows.getLong("devices"));
                    leftovers.put("sessions", rows.getLong("sessions"));
                }
            }
            assertEquals(0L, leftovers.get("devices"), "devices were not cascaded");
            assertEquals(0L, leftovers.get("sessions"), "sessions were not cascaded");
        }
    }

    private static Set<String> queryStrings(
        Connection connection,
        String sql,
        String parameter
    ) throws Exception {
        Set<String> values = new HashSet<>();
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            if (parameter != null) {
                statement.setString(1, parameter);
            }
            try (ResultSet rows = statement.executeQuery()) {
                while (rows.next()) {
                    values.add(rows.getString(1));
                }
            }
        }
        return values;
    }

    private static String env(String name, String defaultValue) {
        String value = System.getenv(name);
        return value == null || value.isEmpty() ? defaultValue : value;
    }
}
