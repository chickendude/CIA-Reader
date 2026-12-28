CREATE TABLE signup_honeypot_hits (
  minute timestamptz PRIMARY KEY DEFAULT date_trunc('minute', statement_timestamp()),
  hits integer NOT NULL DEFAULT 1
);
