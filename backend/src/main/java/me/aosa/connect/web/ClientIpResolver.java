package me.aosa.connect.web;

import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.List;

public final class ClientIpResolver {

    private ClientIpResolver() {
    }

    public static String resolve(HttpServletRequest request, int trustProxyHops) {
        String remoteAddress = request.getRemoteAddr();
        if (trustProxyHops <= 0) {
            return remoteAddress;
        }

        String forwardedFor = request.getHeader("X-Forwarded-For");
        if (forwardedFor == null || forwardedFor.isBlank()) {
            return remoteAddress;
        }

        List<String> chain = new ArrayList<>();
        chain.add(remoteAddress);
        String[] parts = forwardedFor.split(",");
        for (int i = parts.length - 1; i >= 0; i--) {
            String part = parts[i].trim();
            if (!part.isEmpty()) {
                chain.add(part);
            }
        }

        int index = Math.min(trustProxyHops, chain.size() - 1);
        return chain.get(index);
    }
}
