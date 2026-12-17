CREATE TABLE client_secrets (
  client_id text NOT NULL REFERENCES applications (client_id) ON DELETE CASCADE,
  secret_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (client_id, secret_hash)
);
CREATE INDEX client_secrets_active_idx
  ON client_secrets (client_id, expires_at)
  WHERE revoked_at IS NULL;

INSERT INTO client_secrets (client_id, secret_hash)
SELECT client_id, client_secret_hash FROM applications
ON CONFLICT (client_id, secret_hash) DO NOTHING;
