package me.aosa.connect.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestAuditFilter extends OncePerRequestFilter {

    private final RequestAuditSink sink;

    public RequestAuditFilter(RequestAuditSink sink) {
        this.sink = sink;
    }

    @Override
    protected void doFilterInternal(
        HttpServletRequest request,
        HttpServletResponse response,
        FilterChain filterChain
    ) throws ServletException, IOException {
        String requestId = UUID.randomUUID().toString();
        request.setAttribute(RequestAttributes.REQUEST_ID, requestId);
        response.setHeader("X-Request-Id", requestId);
        long startedAt = System.nanoTime();

        try {
            filterChain.doFilter(request, response);
        } finally {
            Object code = request.getAttribute(RequestAttributes.PROBLEM_CODE);
            double durationMs = Math.round((System.nanoTime() - startedAt) / 1_000.0) / 1000.0;
            sink.record(new RequestAuditRecord(
                requestId,
                request.getMethod(),
                RequestPaths.path(request),
                response.getStatus(),
                code instanceof String value ? value : null,
                durationMs
            ));
        }
    }
}
