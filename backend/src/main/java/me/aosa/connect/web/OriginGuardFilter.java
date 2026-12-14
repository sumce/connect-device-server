package me.aosa.connect.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import me.aosa.connect.config.AppSettings;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(1)
public class OriginGuardFilter extends OncePerRequestFilter {

    private static final Set<String> WRITE_METHODS = Set.of("POST", "PUT", "PATCH", "DELETE");
    private static final String ORIGIN_REJECTED_MESSAGE = "请求来源校验失败。";

    private final String publicUrl;

    public OriginGuardFilter(AppSettings settings) {
        this.publicUrl = settings.publicUrl();
    }

    @Override
    protected void doFilterInternal(
        HttpServletRequest request,
        HttpServletResponse response,
        FilterChain filterChain
    ) throws ServletException, IOException {
        String method = request.getMethod();
        boolean options = "OPTIONS".equals(method);
        if (!WRITE_METHODS.contains(method) && !options) {
            filterChain.doFilter(request, response);
            return;
        }

        if (isExempt(RequestPaths.path(request))) {
            filterChain.doFilter(request, response);
            return;
        }

        if (options
            || !publicUrl.equals(request.getHeader("Origin"))
            || !"1".equals(request.getHeader("X-Connect-Device"))) {
            reject(request, response);
            return;
        }

        filterChain.doFilter(request, response);
    }

    private static boolean isExempt(String path) {
        return path.equals("/api/v1/pairings/redeem")
            || path.equals("/mcp") || path.startsWith("/mcp/")
            || path.equals("/ws/v1/device")
            || path.equals("/oauth2") || path.startsWith("/oauth2/")
            || path.equals("/.well-known") || path.startsWith("/.well-known/");
    }

    private static void reject(HttpServletRequest request, HttpServletResponse response) throws IOException {
        String requestId = request.getAttribute(RequestAttributes.REQUEST_ID) instanceof String id
            ? id
            : UUID.randomUUID().toString();
        request.setAttribute(RequestAttributes.PROBLEM_CODE, ProblemCode.ORIGIN_REJECTED.name());

        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType("application/json;charset=UTF-8");
        response.setHeader("X-Request-Id", requestId);
        response.getWriter().write(
            "{\"code\":\"ORIGIN_REJECTED\",\"message\":\"" + ORIGIN_REJECTED_MESSAGE
                + "\",\"requestId\":\"" + requestId + "\"}"
        );
    }
}
