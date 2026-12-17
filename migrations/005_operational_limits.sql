CREATE TABLE rate_limit_windows (
  bucket_hash text NOT NULL,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (bucket_hash, window_start)
);
CREATE INDEX rate_limit_windows_expiry_idx ON rate_limit_windows (expires_at);
