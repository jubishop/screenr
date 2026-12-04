-- Each person's agreement to the terms of use, with their confirmation that
-- they are 18 or older (docs/data-and-access.md#terms-agreement, issue #558):
-- when they agreed and the version they agreed to, which is the terms'
-- effective date. A person agrees before setting up a profile, so the row
-- belongs to the account, and goes with it. Agreeing again to a later version
-- replaces the row. The previous release ignores this table.
CREATE TABLE terms_agreement (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  version date NOT NULL,
  agreed_at timestamptz NOT NULL DEFAULT now()
);
