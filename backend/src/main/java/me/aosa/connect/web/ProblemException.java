package me.aosa.connect.web;

public class ProblemException extends RuntimeException {

    private final int status;
    private final ProblemCode code;

    public ProblemException(int status, ProblemCode code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public int status() {
        return status;
    }

    public ProblemCode code() {
        return code;
    }
}
