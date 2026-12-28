CREATE TABLE deleted_signup_networks (
  network text PRIMARY KEY,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
