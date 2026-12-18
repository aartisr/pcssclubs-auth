CREATE TABLE client_registration_requests (
  id text PRIMARY KEY,
  client_id text NOT NULL UNIQUE,
  owner_user_id text NOT NULL REFERENCES users (id),
  club_name text NOT NULL,
  campus text NOT NULL,
  advisor_email text NOT NULL,
  redirect_uri text NOT NULL,
  logout_uri text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied', 'claimed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by_user_id text REFERENCES users (id),
  reviewed_at timestamptz,
  claimed_at timestamptz
);
CREATE INDEX client_registration_requests_owner_idx
  ON client_registration_requests (owner_user_id, created_at DESC);
CREATE INDEX client_registration_requests_status_idx
  ON client_registration_requests (status, created_at DESC);
