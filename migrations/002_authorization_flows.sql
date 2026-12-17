CREATE TABLE authorization_flows (
  state_hash text PRIMARY KEY,
  client_state text NOT NULL,
  client_id text NOT NULL REFERENCES applications (client_id),
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  verifier_ciphertext text NOT NULL,
  upstream_nonce text NOT NULL,
  downstream_nonce text NOT NULL,
  scopes text[] NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX authorization_flows_expiry_idx ON authorization_flows (expires_at);

ALTER TABLE authorization_codes
  ADD COLUMN nonce text NOT NULL DEFAULT '',
  ADD COLUMN scopes text[] NOT NULL DEFAULT ARRAY['openid']::text[];
