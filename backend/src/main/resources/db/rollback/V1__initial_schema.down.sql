-- Manual rollback for V1__initial_schema.sql.
-- Flyway Community runs forward migrations only; execute this file explicitly.

DROP TABLE IF EXISTS events, oauth_tokens, oauth_codes, grant_devices, grants,
  oauth_flows, oauth_clients, devices, pairings, sessions, users CASCADE;
