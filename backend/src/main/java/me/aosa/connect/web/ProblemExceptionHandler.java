package me.aosa.connect.web;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class ProblemExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemExceptionHandler.class);

    @ExceptionHandler(ProblemException.class)
    public ResponseEntity<ProblemResponse> handleProblem(ProblemException exception, HttpServletRequest request) {
        return respond(request, exception.status(), exception.code(), exception.getMessage());
    }

    @ExceptionHandler({
        NoResourceFoundException.class,
        NoHandlerFoundException.class,
        HttpRequestMethodNotSupportedException.class
    })
    public ResponseEntity<ProblemResponse> handleNotFound(Exception exception, HttpServletRequest request) {
        return respond(request, 404, ProblemCode.NOT_FOUND, "资源不存在。");
    }

    @ExceptionHandler({
        HttpMessageNotReadableException.class,
        MissingServletRequestParameterException.class,
        MethodArgumentNotValidException.class
    })
    public ResponseEntity<ProblemResponse> handleInvalidInput(Exception exception, HttpServletRequest request) {
        return respond(request, 400, ProblemCode.INVALID_INPUT, "请求无效。");
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ProblemResponse> handleUnexpected(Exception exception, HttpServletRequest request) {
        String requestId = requestId(request);
        log.error(
            "event=http.error requestId={} errorName={}",
            requestId, exception.getClass().getName()
        );
        return respond(request, 500, ProblemCode.INTERNAL_ERROR, "服务暂时不可用，请稍后重试。");
    }

    private static ResponseEntity<ProblemResponse> respond(
        HttpServletRequest request,
        int status,
        ProblemCode code,
        String message
    ) {
        String requestId = requestId(request);
        request.setAttribute(RequestAttributes.PROBLEM_CODE, code.name());
        return ResponseEntity.status(status)
            .contentType(MediaType.APPLICATION_JSON)
            .body(new ProblemResponse(code, message, requestId));
    }

    private static String requestId(HttpServletRequest request) {
        Object value = request.getAttribute(RequestAttributes.REQUEST_ID);
        return value instanceof String id && !id.isEmpty() ? id : UUID.randomUUID().toString();
    }
}
