package me.aosa.connect.database;

import java.sql.Connection;
import java.sql.Statement;
import javax.sql.DataSource;
import org.springframework.stereotype.Component;

@Component
public class JdbcDatabaseReadiness implements DatabaseReadiness {

    private final DataSource dataSource;

    public JdbcDatabaseReadiness(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    @Override
    public void check() throws Exception {
        try (Connection connection = dataSource.getConnection();
             Statement statement = connection.createStatement()) {
            statement.setQueryTimeout(2);
            statement.execute("SELECT 1");
        }
    }
}
