package me.aosa.connect.web;

public interface RequestAuditSink {

    void record(RequestAuditRecord record);
}
