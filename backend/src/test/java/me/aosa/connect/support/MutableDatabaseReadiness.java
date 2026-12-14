package me.aosa.connect.support;

import me.aosa.connect.database.DatabaseReadiness;

public class MutableDatabaseReadiness implements DatabaseReadiness {

    private volatile boolean ready = true;

    @Override
    public void check() {
        if (!ready) {
            throw new IllegalStateException("database unavailable");
        }
    }

    public void setReady(boolean ready) {
        this.ready = ready;
    }
}
