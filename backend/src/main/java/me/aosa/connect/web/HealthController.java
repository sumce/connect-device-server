package me.aosa.connect.web;

import jakarta.servlet.http.HttpServletRequest;
import me.aosa.connect.config.AppSettings;
import me.aosa.connect.database.DatabaseReadiness;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    private final DatabaseReadiness databaseReadiness;
    private final AppSettings settings;

    public HealthController(DatabaseReadiness databaseReadiness, AppSettings settings) {
        this.databaseReadiness = databaseReadiness;
        this.settings = settings;
    }

    @GetMapping("/health/ready")
    public ResponseEntity<?> readiness(HttpServletRequest request) {
        String clientAddress = ClientIpResolver.resolve(request, settings.trustProxyHops());
        if (!IpAddresses.isPrivate(clientAddress)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }

        try {
            databaseReadiness.check();
            return ResponseEntity.ok(new HealthStatus("up"));
        } catch (Exception exception) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(new HealthStatus("down"));
        }
    }

    public record HealthStatus(String status) {
    }
}
