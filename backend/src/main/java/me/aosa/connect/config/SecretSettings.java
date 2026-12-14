package me.aosa.connect.config;

public record SecretSettings(String oauthClientSecret, String pairingHmacKey) {

    @Override
    public String toString() {
        return "SecretSettings[oauthClientSecret=***, pairingHmacKey=***]";
    }
}
