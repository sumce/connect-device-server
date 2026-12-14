package me.aosa.connect.support;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import me.aosa.connect.web.RequestAuditRecord;
import me.aosa.connect.web.RequestAuditSink;

public class CapturingRequestAuditSink implements RequestAuditSink {

    private final List<RequestAuditRecord> records = new CopyOnWriteArrayList<>();

    @Override
    public void record(RequestAuditRecord record) {
        records.add(record);
    }

    public List<RequestAuditRecord> records() {
        return records;
    }

    public void clear() {
        records.clear();
    }

    public RequestAuditRecord await(String requestId) throws InterruptedException {
        long deadline = System.nanoTime() + 2_000_000_000L;
        while (System.nanoTime() < deadline) {
            for (RequestAuditRecord record : records) {
                if (record.requestId().equals(requestId)) {
                    return record;
                }
            }
            Thread.sleep(5);
        }
        throw new AssertionError("Audit record not found for request " + requestId);
    }
}
