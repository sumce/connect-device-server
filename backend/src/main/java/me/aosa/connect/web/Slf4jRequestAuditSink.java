package me.aosa.connect.web;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class Slf4jRequestAuditSink implements RequestAuditSink {

    private static final Logger log = LoggerFactory.getLogger("me.aosa.connect.audit.http");

    @Override
    public void record(RequestAuditRecord record) {
        String code = record.code() == null ? "-" : record.code();
        if (record.status() >= 500) {
            log.error(
                "event=http.request requestId={} method={} path={} status={} code={} durationMs={}",
                record.requestId(), record.method(), record.path(), record.status(), code, record.durationMs()
            );
        } else if (record.status() >= 400) {
            log.warn(
                "event=http.request requestId={} method={} path={} status={} code={} durationMs={}",
                record.requestId(), record.method(), record.path(), record.status(), code, record.durationMs()
            );
        } else {
            log.info(
                "event=http.request requestId={} method={} path={} status={} code={} durationMs={}",
                record.requestId(), record.method(), record.path(), record.status(), code, record.durationMs()
            );
        }
    }
}
