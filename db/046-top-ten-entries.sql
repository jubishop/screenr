-- Feed entries for profile top 10 additions and moves
-- (docs/profile-top-ten.md#feed-entries-for-top-10-changes--2026-11-09, issue
-- #649). Each person has at most one top 10 entry per title, storing the rank
-- its latest add or move gave the title and when it most recently entered the
-- list (`added_at`, null when first created by a move on a pre-existing list
-- entry). Existing lists create no entries. Top 10 entries live outside
-- feed_item, so the preceding release ignores them and their replies.
CREATE TABLE top_ten_entry (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL,
  owner_id text NOT NULL,
  title_id text NOT NULL,
  rank smallint NOT NULL CHECK (rank BETWEEN 1 AND 10),
  added_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  activity_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id,owner_id,title_id) REFERENCES conversation(id,owner_id,title_id),
  UNIQUE (owner_id,title_id),
  UNIQUE (id,conversation_id)
);
CREATE INDEX top_ten_entry_title ON top_ten_entry(title_id);

-- A reply belongs to exactly one entry, inside the same person/title
-- conversation.
ALTER TABLE comment ADD COLUMN top_ten_entry_id uuid;
ALTER TABLE comment ADD CONSTRAINT comment_top_ten_entry
  FOREIGN KEY (top_ten_entry_id,conversation_id) REFERENCES top_ten_entry(id,conversation_id);
ALTER TABLE comment DROP CONSTRAINT comment_one_entry;
ALTER TABLE comment ADD CONSTRAINT comment_one_entry
  CHECK (num_nonnulls(feed_item_id,title_comment_id,watch_progress_id,review_id,discussion_post_id,top_ten_entry_id)=1);
CREATE INDEX comment_top_ten_activity ON comment(top_ten_entry_id,created_at,id);

ALTER TABLE reaction ADD COLUMN top_ten_entry_id uuid REFERENCES top_ten_entry(id) ON DELETE CASCADE;
ALTER TABLE reaction ADD CONSTRAINT reaction_top_ten_entry_id_user_id_key UNIQUE (top_ten_entry_id,user_id);
ALTER TABLE reaction DROP CONSTRAINT reaction_check;
ALTER TABLE reaction ADD CONSTRAINT reaction_check
  CHECK (num_nonnulls(feed_item_id,title_comment_id,comment_id,watch_progress_id,review_id,discussion_post_id,top_ten_entry_id)=1);

-- Feeds and profiles read top 10 entries, so writes to them advance the
-- screen change mark.
CREATE TRIGGER top_ten_entry_screen_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON top_ten_entry
FOR EACH STATEMENT EXECUTE FUNCTION screenr_screen_changed();

-- Comment and friend activity notifications on a top 10 entry resolve to that
-- entry and follow its active state.
CREATE OR REPLACE VIEW visible_notification AS
SELECT n.*,p.username,p.display_name,coalesce(c.title_id,e.title_id) AS title_id,t.name AS title_name,
  coalesce(cm.feed_item_id,cm.title_comment_id,cm.watch_progress_id,cm.review_id,cm.discussion_post_id,cm.top_ten_entry_id,n.entry_id) AS item_id
FROM notification n JOIN profile p ON p.user_id=n.actor_id
LEFT JOIN comment cm ON cm.id=n.comment_id
LEFT JOIN conversation c ON c.id=cm.conversation_id
LEFT JOIN discussion_post dp ON dp.id=cm.discussion_post_id
LEFT JOIN LATERAL (
  SELECT title_id,active FROM feed_item WHERE id=n.entry_id
  UNION ALL SELECT title_id,active FROM watch_progress WHERE id=n.entry_id
  UNION ALL SELECT title_id,active FROM review WHERE id=n.entry_id
  UNION ALL SELECT title_id,removed_at IS NULL FROM title_comment WHERE id=n.entry_id
  UNION ALL SELECT NULL,removed_at IS NULL FROM discussion_post WHERE id=n.entry_id
  UNION ALL SELECT title_id,active FROM top_ten_entry WHERE id=n.entry_id
) e ON true
LEFT JOIN title t ON t.id=coalesce(c.title_id,e.title_id)
LEFT JOIN friendship f ON f.low_id=least(n.recipient_id,n.actor_id)
  AND f.high_id=greatest(n.recipient_id,n.actor_id)
  AND f.created_at=n.friendship_created_at
WHERE NOT screenr_blocked(n.recipient_id,n.actor_id) AND (
  (n.kind='friend_request' AND f.accepted_at IS NULL AND f.requested_by=n.actor_id)
  OR (n.kind='friend_accepted' AND f.accepted_at IS NOT NULL)
  OR (n.kind IN ('comment','reply') AND cm.removed_at IS NULL
    AND screenr_can_read(n.recipient_id,coalesce(c.owner_id,dp.owner_id))
    AND screenr_can_read(n.actor_id,coalesce(c.owner_id,dp.owner_id))
    AND NOT EXISTS (SELECT 1 FROM content_report r WHERE r.reporter_id=n.recipient_id
      AND (r.comment_id=cm.id OR r.entry_id IN (cm.title_comment_id,cm.review_id,cm.discussion_post_id))))
  OR (n.kind='friend_activity' AND e.active
    AND screenr_can_read(n.recipient_id,n.actor_id)
    AND NOT EXISTS (SELECT 1 FROM content_report r WHERE r.reporter_id=n.recipient_id
      AND r.entry_id=n.entry_id))
);
