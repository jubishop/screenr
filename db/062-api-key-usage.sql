-- How many requests each member's API key has made on `day`, a UTC date, for
-- the daily limit (docs/data-and-access.md#api-key-limits, issue #941). It
-- belongs to the member rather than the key, so rotating or revoking the key
-- keeps it, and it goes with the account. The next day's first save replaces
-- it. The previous release ignores this table.
CREATE TABLE api_key_usage (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  day date NOT NULL,
  requests integer NOT NULL
);
