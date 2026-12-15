-- Who is hidden from whom as if blocked
-- (docs/data-and-access.md#shared-feeds-and-access-checks, issue #593): a
-- block either way, the demo circle and real members, and a suspended member
-- and everyone. screenr_blocked answers it for one pair, and screenr_hidden
-- lists everyone hidden from one person, which feed reads take once per
-- statement. The two say the same thing, as
-- tests/app/discussion-access.test.ts checks, so a new rule changes both
-- here, side by side.
--
-- screenr_blocked keeps its own per-pair form, since it runs for each row of
-- many reads and writes, where reading it through screenr_hidden took about
-- twice as long. This migration restates it unchanged.
CREATE OR REPLACE FUNCTION screenr_blocked(a text, b text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM block WHERE
    (blocker_id = a AND blocked_id = b) OR
    (blocker_id = b AND blocked_id = a))
  OR (EXISTS (SELECT 1 FROM profile WHERE user_id = a AND demo)
    <> EXISTS (SELECT 1 FROM profile WHERE user_id = b AND demo))
  OR EXISTS (SELECT 1 FROM member_suspension WHERE user_id IN (a, b))
$$;

-- Everyone `person` has blocked or been blocked by, every profile on the
-- other side of the demo circle, and every suspended member, or everyone
-- while `person` is suspended. It may list someone twice.
--
-- It stays a single STABLE, non-STRICT SQL SELECT so that PostgreSQL inlines
-- it into each calling query, where a condition on user_id reaches each part
-- as an index lookup. A part that holds only for some people, the demo
-- circle's or a suspended person's, reads nothing for anyone else. The
-- previous release ignores it.
CREATE FUNCTION screenr_hidden(person text) RETURNS TABLE (user_id text)
LANGUAGE sql STABLE AS $$
  SELECT b.blocked_id FROM block b WHERE b.blocker_id = person
  UNION ALL SELECT b.blocker_id FROM block b WHERE b.blocked_id = person
  UNION ALL SELECT p.user_id FROM profile p WHERE p.demo
    AND NOT EXISTS (SELECT 1 FROM profile o WHERE o.user_id = person AND o.demo)
  UNION ALL SELECT p.user_id FROM profile p WHERE NOT p.demo
    AND EXISTS (SELECT 1 FROM profile o WHERE o.user_id = person AND o.demo)
  UNION ALL SELECT s.user_id FROM member_suspension s
  UNION ALL SELECT p.user_id FROM profile p
    WHERE EXISTS (SELECT 1 FROM member_suspension s WHERE s.user_id = person)
$$;

-- A real member's set reads the demo circle's few profiles, not every one.
-- The table is small, so the build blocks profile writes only briefly.
CREATE INDEX profile_demo ON profile(user_id) WHERE demo;
