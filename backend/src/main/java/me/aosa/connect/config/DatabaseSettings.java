package me.aosa.connect.config;

public record DatabaseSettings(
    String host,
    int port,
    String name,
    String user,
    String password,
    int poolMax
) {

    @Override
    public String toString() {
        return "DatabaseSettings[host=" + host
            + ", port=" + port
            + ", name=" + name
            + ", user=" + user
            + ", password=***"
            + ", poolMax=" + poolMax + "]";
    }
}
