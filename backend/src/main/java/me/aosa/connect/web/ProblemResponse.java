package me.aosa.connect.web;

public record ProblemResponse(ProblemCode code, String message, String requestId) {
}
