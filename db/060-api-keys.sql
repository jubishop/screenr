-- Each member's one personal API key for the member API at /api/v1
-- (docs/data-and-access.md#api-keys, issue #900). The server keeps only the
-- key's SHA-256 hash, which requests look it up by, and its first
-- characters, which Settings shows. Rotating replaces the row, and revoking
-- deletes it; the key goes with the account. The previous release ignores
-- this table.
CREATE TABLE api_key (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  hash text NOT NULL UNIQUE,
  start text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

-- A notice to a member's own address that isn't a sign-in code, such as the
-- email about a new API key. It goes with the account, so deletion leaves no
-- pending email to the address. The previous release's worker sends it like
-- an owner alert.
ALTER TABLE email_job
  ADD COLUMN notice_recipient text REFERENCES "user"(id) ON DELETE CASCADE;
CREATE INDEX email_job_notice_recipient ON email_job(notice_recipient)
  WHERE notice_recipient IS NOT NULL;
