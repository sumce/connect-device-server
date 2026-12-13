-- Initial schema for connect-device-server.
-- Data model: docs/ARCHITECTURE.md; OAuth constraints: docs/research/0002-oidc-provider.md.

-- Up Migration

CREATE TABLE users (
  id uuid PRIMARY KEY,
  username text NOT NULL,
  normalized_name text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  recovery_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_owner ON sessions(owner_id);

CREATE TABLE pairings (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE devices (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  platform text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_owner ON devices(owner_id);

CREATE TABLE oauth_clients (
  client_id text PRIMARY KEY,
  secret_hash text NOT NULL,
  redirect_uri text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_flows (
  id uuid PRIMARY KEY,
  browser_binding text NOT NULL,
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  params jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX oauth_flows_expires ON oauth_flows(expires_at);

-- current_scope is narrowed atomically on refresh; expires_at is the immutable
-- 30-day absolute grant deadline and must not drift with token rotation.
CREATE TABLE grants (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  resource text NOT NULL,
  current_scope text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT grants_scope_nonempty CHECK (cardinality(current_scope) > 0),
  CONSTRAINT grants_scope_known CHECK (current_scope <@ ARRAY['devices:read', 'files:read']::text[])
);
CREATE INDEX grants_owner ON grants(owner_id);

CREATE TABLE grant_devices (
  grant_id uuid NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (grant_id, device_id)
);
CREATE INDEX grant_devices_device ON grant_devices(device_id);

CREATE TABLE oauth_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_id uuid REFERENCES grants(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  resource text NOT NULL,
  scope text[] NOT NULL,
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL CHECK (code_challenge_method = 'S256'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX oauth_codes_expires ON oauth_codes(expires_at);

-- rotated_from + consumed_at keep rotated refresh digests until grant expiry so
-- reuse of an old value can be detected; see docs/research/0002-oidc-provider.md.
CREATE TABLE oauth_tokens (
  token_hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
  grant_id uuid NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  rotated_from text
);
CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX oauth_tokens_rotated ON oauth_tokens(rotated_from);

-- device_id intentionally has no foreign key: history survives device unpair.
CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  device_id uuid,
  action text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('ok', 'denied', 'failed', 'timeout')),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_owner_at ON events(owner_id, at DESC, id DESC);
CREATE INDEX events_request ON events(request_id);

-- Down Migration

DROP TABLE IF EXISTS events, oauth_tokens, oauth_codes, grant_devices, grants,
  oauth_flows, oauth_clients, devices, pairings, sessions, users CASCADE;
