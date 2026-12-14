package me.aosa.connect.config;

public enum RegistrationMode {
    OPEN("open"),
    FIRST("first"),
    CLOSED("closed");

    private final String value;

    RegistrationMode(String value) {
        this.value = value;
    }

    public String value() {
        return value;
    }

    public static RegistrationMode parse(String value) {
        return switch (value) {
            case "open" -> OPEN;
            case "first" -> FIRST;
            case "closed" -> CLOSED;
            default -> throw new ConfigException("REGISTRATION must be one of: open, first, closed");
        };
    }
}
