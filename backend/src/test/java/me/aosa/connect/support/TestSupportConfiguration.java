package me.aosa.connect.support;

import me.aosa.connect.web.RequestAuditSink;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.web.servlet.function.RouterFunction;
import org.springframework.web.servlet.function.RouterFunctions;
import org.springframework.web.servlet.function.ServerResponse;

@TestConfiguration(proxyBeanMethods = false)
public class TestSupportConfiguration {

    @Bean
    @Primary
    public CapturingRequestAuditSink capturingRequestAuditSink() {
        return new CapturingRequestAuditSink();
    }

    @Bean
    @Primary
    public MutableDatabaseReadiness databaseReadiness() {
        return new MutableDatabaseReadiness();
    }

    @Bean
    public RouterFunction<ServerResponse> testRoutes() {
        return RouterFunctions.route()
            .GET("/api/v1/me", request -> ServerResponse.noContent().build())
            .POST("/api/v1/me", request -> ServerResponse.noContent().build())
            .POST("/api/v1/pairings/redeem", request -> ServerResponse.noContent().build())
            .POST("/mcp", request -> ServerResponse.noContent().build())
            .POST("/oauth2/token", request -> ServerResponse.noContent().build())
            .GET("/.well-known/oauth-authorization-server", request -> ServerResponse.noContent().build())
            .GET("/ws/v1/device", request -> ServerResponse.noContent().build())
            .GET("/api/v1/boom", request -> {
                throw new IllegalStateException("SECRET_SHOULD_NOT_LEAK");
            })
            .build();
    }
}
