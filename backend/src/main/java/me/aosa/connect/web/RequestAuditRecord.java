package me.aosa.connect.web;

public record RequestAuditRecord(
    String requestId,
    String method,
    String path,
    int status,
    String code,
    double durationMs
) {
}
