-- Friend mentions with @ in replies, title comments, posts, and reviews
-- (docs/product-brief.md#mentions--2026-11-12, issue #666). Each row places
-- one mention in its item's stored body, by UTF-16 code-unit offsets. The
-- stored body holds the friend's display name as of the save, so the
-- previous release, which ignores this table, shows readable names; reads
-- show the friend's current name in its place (docs/title-feed.md#mentions).
-- Title mentions (issue #667) add a column beside member_id and widen
-- mention_target.
CREATE TABLE mention (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  comment_id bigint REFERENCES comment(id) ON DELETE CASCADE,
  title_comment_id uuid REFERENCES title_comment(id) ON DELETE CASCADE,
  discussion_post_id uuid REFERENCES discussion_post(id) ON DELETE CASCADE,
  review_id uuid REFERENCES review(id) ON DELETE CASCADE,
  -- The mentioning entry, whichever table holds it.
  entry_id uuid GENERATED ALWAYS AS (coalesce(title_comment_id,discussion_post_id,review_id)) STORED,
  member_id text REFERENCES profile(user_id) ON DELETE CASCADE,
  start integer NOT NULL CHECK (start>=0),
  length integer NOT NULL CHECK (length>0),
  CONSTRAINT mention_item CHECK (num_nonnulls(comment_id,title_comment_id,discussion_post_id,review_id)=1),
  CONSTRAINT mention_target CHECK (num_nonnulls(member_id)=1)
);
-- Reads find an item's mentions, and erasure and cascades find a member's
-- or an item's (docs/data-and-access.md#account-deletion).
CREATE INDEX mention_comment ON mention(comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX mention_entry ON mention(entry_id) WHERE entry_id IS NOT NULL;
CREATE INDEX mention_title_comment ON mention(title_comment_id) WHERE title_comment_id IS NOT NULL;
CREATE INDEX mention_discussion_post ON mention(discussion_post_id) WHERE discussion_post_id IS NOT NULL;
CREATE INDEX mention_review ON mention(review_id) WHERE review_id IS NOT NULL;
CREATE INDEX mention_member ON mention(member_id) WHERE member_id IS NOT NULL;
-- Feeds read mentions, so a change to them changes their screens.
CREATE TRIGGER mention_screen_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON mention
FOR EACH STATEMENT EXECUTE FUNCTION screenr_screen_changed();

-- A body that changes, such as on removal, an erasure's placeholder, or a
-- review's edit or withdrawal, drops its mentions, whose offsets named the
-- old text; a save then stores the new ones. A dropped mention hides its
-- notification.
CREATE FUNCTION screenr_clear_reply_mentions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM mention WHERE comment_id=OLD.id;
  RETURN NULL;
END
$$;
CREATE FUNCTION screenr_clear_entry_mentions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM mention WHERE entry_id=OLD.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER comment_clear_mentions AFTER UPDATE OF body ON comment
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body) EXECUTE FUNCTION screenr_clear_reply_mentions();
CREATE TRIGGER title_comment_clear_mentions AFTER UPDATE OF body ON title_comment
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body) EXECUTE FUNCTION screenr_clear_entry_mentions();
CREATE TRIGGER discussion_post_clear_mentions AFTER UPDATE OF body ON discussion_post
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body) EXECUTE FUNCTION screenr_clear_entry_mentions();
CREATE TRIGGER review_clear_mentions AFTER UPDATE OF body ON review
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body) EXECUTE FUNCTION screenr_clear_entry_mentions();

-- The Mentions push setting, on by default.
ALTER TABLE profile ADD COLUMN push_mention boolean NOT NULL DEFAULT true;

-- A mention notification names the mentioning reply in comment_id, or the
-- mentioning title comment, post, or review in entry_id. A reply's shares
-- the (recipient_id,comment_id) key with its comment and reply
-- notifications, so a member those already notify gets no second one, and
-- an entry notifies each member at most once, however often its edits
-- mention them. The previous release shows such a notification with a
-- comment's sentence and pushes it as a badge-only update.
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check
  CHECK (kind IN ('friend_request','friend_accepted','comment','reply','friend_activity','mention'));
ALTER TABLE notification DROP CONSTRAINT notification_subject_check;
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK (
  (kind IN ('comment','reply') AND comment_id IS NOT NULL
    AND friendship_created_at IS NULL AND entry_id IS NULL)
  OR (kind IN ('friend_request','friend_accepted') AND comment_id IS NULL
    AND friendship_created_at IS NOT NULL AND entry_id IS NULL)
  OR (kind='friend_activity' AND comment_id IS NULL
    AND friendship_created_at IS NULL AND entry_id IS NOT NULL)
  OR (kind='mention' AND friendship_created_at IS NULL
    AND num_nonnulls(comment_id,entry_id)=1));
-- One mention notification per entry and recipient, which an edit that
-- mentions them again restores; led by the entry for its removal's lookup.
CREATE UNIQUE INDEX notification_entry_mention ON notification(entry_id,recipient_id) WHERE kind='mention';

-- A mention shows under its reply's or entry's rules while the item still
-- mentions the recipient. entry_type, added last, names a mentioning
-- entry's kind for the notification's sentence.
CREATE OR REPLACE VIEW visible_notification AS
SELECT n.*,p.username,p.display_name,coalesce(c.title_id,e.title_id) AS title_id,t.name AS title_name,
  coalesce(cm.feed_item_id,cm.title_comment_id,cm.watch_progress_id,cm.review_id,cm.discussion_post_id,cm.top_ten_entry_id,n.entry_id) AS item_id,
  e.item_type AS entry_type
FROM notification n JOIN profile p ON p.user_id=n.actor_id
LEFT JOIN comment cm ON cm.id=n.comment_id
LEFT JOIN conversation c ON c.id=cm.conversation_id
LEFT JOIN discussion_post dp ON dp.id=cm.discussion_post_id
LEFT JOIN LATERAL (
  SELECT title_id,active,item_type FROM feed_item WHERE id=n.entry_id
  UNION ALL SELECT title_id,active,'progress' FROM watch_progress WHERE id=n.entry_id
  UNION ALL SELECT title_id,active,'review' FROM review WHERE id=n.entry_id
  UNION ALL SELECT title_id,removed_at IS NULL,'comment' FROM title_comment WHERE id=n.entry_id
  UNION ALL SELECT NULL,removed_at IS NULL,'post' FROM discussion_post WHERE id=n.entry_id
  UNION ALL SELECT title_id,active,'top_ten' FROM top_ten_entry WHERE id=n.entry_id
) e ON true
LEFT JOIN title t ON t.id=coalesce(c.title_id,e.title_id)
LEFT JOIN friendship f ON f.low_id=least(n.recipient_id,n.actor_id)
  AND f.high_id=greatest(n.recipient_id,n.actor_id)
  AND f.created_at=n.friendship_created_at
WHERE NOT screenr_blocked(n.recipient_id,n.actor_id) AND (
  (n.kind='friend_request' AND f.accepted_at IS NULL AND f.requested_by=n.actor_id)
  OR (n.kind='friend_accepted' AND f.accepted_at IS NOT NULL)
  OR ((n.kind IN ('comment','reply') OR (n.kind='mention' AND n.comment_id IS NOT NULL))
    AND cm.removed_at IS NULL
    AND screenr_can_read(n.recipient_id,coalesce(c.owner_id,dp.owner_id))
    AND screenr_can_read(n.actor_id,coalesce(c.owner_id,dp.owner_id))
    AND NOT EXISTS (SELECT 1 FROM content_report r WHERE r.reporter_id=n.recipient_id
      AND (r.comment_id=cm.id OR r.entry_id IN (cm.title_comment_id,cm.review_id,cm.discussion_post_id)))
    AND (n.kind<>'mention' OR EXISTS (SELECT 1 FROM mention m
      WHERE m.comment_id=cm.id AND m.member_id=n.recipient_id)))
  OR ((n.kind='friend_activity' OR (n.kind='mention' AND n.entry_id IS NOT NULL)) AND e.active
    AND screenr_can_read(n.recipient_id,n.actor_id)
    AND NOT EXISTS (SELECT 1 FROM content_report r WHERE r.reporter_id=n.recipient_id
      AND r.entry_id=n.entry_id)
    AND (n.kind<>'mention' OR EXISTS (SELECT 1 FROM mention m
      WHERE m.entry_id=n.entry_id AND m.member_id=n.recipient_id)))
);
