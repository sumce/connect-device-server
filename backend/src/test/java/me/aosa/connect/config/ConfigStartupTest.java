package me.aosa.connect.config;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import me.aosa.connect.ConnectDeviceServerApplication;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;

class ConfigStartupTest {

    @Test
    void startupFailsWithReadableConfigErrors() {
        List<String> invalidPublicUrls = List.of(
            "",
            "https://connect.example.com/path",
            "http://connect.example.com"
        );

        for (String publicUrl : invalidPublicUrls) {
            SpringApplication application = new SpringApplication(ConnectDeviceServerApplication.class);
            application.setWebApplicationType(WebApplicationType.NONE);
            Throwable failure = assertThrows(
                Throwable.class,
                () -> application.run("--PUBLIC_URL=" + publicUrl)
            );
            Throwable root = failure;
            while (root.getCause() != null) {
                root = root.getCause();
            }
            assertTrue(root instanceof ConfigException, String.valueOf(root));
            assertTrue(root.getMessage().contains("PUBLIC_URL"), root.getMessage());
        }
    }
}
