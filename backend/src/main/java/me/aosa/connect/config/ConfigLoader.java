package me.aosa.connect.config;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

public final class ConfigLoader {

    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]", "::1");

    private ConfigLoader() {
    }

    public static AppSettings load(Map<String, String> environment) {
        return load(environment::get);
    }

    public static AppSettings load(Function<String, String> values) {
        return new AppSettings(
            parsePublicUrl(value(values, "PUBLIC_URL")),
            parseRegistration(value(values, "REGISTRATION")),
            parseInteger("TRUST_PROXY_HOPS", value(values, "TRUST_PROXY_HOPS"), 0, 0, null),
            parseInteger("AUDIT_RETENTION_DAYS", value(values, "AUDIT_RETENTION_DAYS"), 30, 1, null),
            new DatabaseSettings(
                valueOrDefault(values, "DB_HOST", "db"),
                parseInteger("DB_PORT", value(values, "DB_PORT"), 5432, 1, 65535),
                valueOrDefault(values, "DB_NAME", "connect"),
                valueOrDefault(values, "DB_USER", "connect_app"),
                readSecretFile(values, "DB_PASSWORD_FILE"),
                parseInteger("DB_POOL_MAX", value(values, "DB_POOL_MAX"), 10, 1, null)
            ),
            new SecretSettings(
                readSecretFile(values, "OAUTH_CLIENT_SECRET_FILE"),
                readSecretFile(values, "PAIRING_HMAC_KEY_FILE")
            )
        );
    }

    private static String value(Function<String, String> values, String name) {
        String raw = values.apply(name);
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String valueOrDefault(Function<String, String> values, String name, String defaultValue) {
        String value = value(values, name);
        return value == null ? defaultValue : value;
    }

    private static String parsePublicUrl(String raw) {
        if (raw == null) {
            throw new ConfigException("PUBLIC_URL is required");
        }

        URI uri;
        try {
            uri = new URI(raw);
        } catch (URISyntaxException exception) {
            throw new ConfigException("PUBLIC_URL must be a valid absolute URL");
        }
        if (!uri.isAbsolute() || uri.getHost() == null) {
            throw new ConfigException("PUBLIC_URL must be a valid absolute URL");
        }
        if (uri.getRawUserInfo() != null) {
            throw new ConfigException("PUBLIC_URL must not contain credentials");
        }

        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        boolean https = scheme.equals("https");
        boolean localHttp = scheme.equals("http") && LOOPBACK_HOSTS.contains(host);
        if (!https && !localHttp) {
            throw new ConfigException("PUBLIC_URL must be an HTTPS origin (HTTP is allowed only for localhost)");
        }

        String path = uri.getPath();
        boolean rootPath = path == null || path.isEmpty() || path.equals("/");
        if (!rootPath
            || uri.getRawQuery() != null
            || uri.getRawFragment() != null
            || raw.contains("?")
            || raw.contains("#")) {
            throw new ConfigException("PUBLIC_URL must not include a path, query, or fragment");
        }

        int port = uri.getPort();
        boolean defaultPort = (https && port == 443) || (scheme.equals("http") && port == 80);
        StringBuilder origin = new StringBuilder(scheme).append("://").append(host);
        if (port != -1 && !defaultPort) {
            origin.append(':').append(port);
        }
        return origin.toString();
    }

    private static RegistrationMode parseRegistration(String raw) {
        return RegistrationMode.parse(raw == null ? "first" : raw);
    }

    private static int parseInteger(
        String name,
        String raw,
        int defaultValue,
        int min,
        Integer max
    ) {
        if (raw == null) {
            return defaultValue;
        }
        if (!raw.matches("\\d+")) {
            throw new ConfigException(name + " must be an integer");
        }

        final int value;
        try {
            value = Integer.parseInt(raw);
        } catch (NumberFormatException exception) {
            throw new ConfigException(name + " must be an integer");
        }

        if (value < min || (max != null && value > max)) {
            String range = max != null
                ? "between " + min + " and " + max
                : "at least " + min;
            throw new ConfigException(name + " must be " + range);
        }
        return value;
    }

    private static String readSecretFile(Function<String, String> values, String name) {
        String pathValue = value(values, name);
        if (pathValue == null) {
            throw new ConfigException(name + " is required");
        }

        String content;
        try {
            content = Files.readString(Path.of(pathValue), StandardCharsets.UTF_8);
        } catch (IOException | InvalidPathException exception) {
            throw new ConfigException(name + " is not readable: " + pathValue);
        }

        if (content.endsWith("\r\n")) {
            content = content.substring(0, content.length() - 2);
        } else if (content.endsWith("\n")) {
            content = content.substring(0, content.length() - 1);
        }
        if (content.isBlank()) {
            throw new ConfigException(name + " is empty: " + pathValue);
        }
        return content;
    }
}
