package me.aosa.connect.config;

public record AppSettings(
    String publicUrl,
    RegistrationMode registration,
    int trustProxyHops,
    int auditRetentionDays,
    DatabaseSettings db,
    SecretSettings secrets
) {

    @Override
    public String toString() {
        return "AppSettings[publicUrl=" + publicUrl
            + ", registration=" + registration
            + ", trustProxyHops=" + trustProxyHops
            + ", auditRetentionDays=" + auditRetentionDays
            + ", db=" + db
            + ", secrets=" + secrets + "]";
    }
}
