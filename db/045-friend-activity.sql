-- Friend activity notifications
-- (docs/notifications.md#friend-activity-notifications--2026-11-09, issue
-- #648). A member turns on notifications for an accepted friend's activity
-- with one row here. Only the member reads it; the friend never does.
CREATE TABLE friend_activity_follow (
  member_id text NOT NULL REFERENCES profile(user_id) ON DELETE CASCADE,
  friend_id text NOT NULL REFERENCES profile(user_id) ON DELETE CASCADE,
  PRIMARY KEY (member_id,friend_id),
  CHECK (member_id<>friend_id)
);
-- A new entry finds the members who follow its owner.
CREATE INDEX friend_activity_follow_friend ON friend_activity_follow(friend_id);
-- Profiles read the setting, so a change to it changes their screens.
CREATE TRIGGER friend_activity_follow_screen_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON friend_activity_follow
FOR EACH STATEMENT EXECUTE FUNCTION screenr_screen_changed();

-- Ending the friendship, by unfriending or a block from either person, ends
-- both members' settings in the same transaction, so becoming friends again
-- starts with them off. The previous release's unfriend and block do too.
CREATE FUNCTION screenr_end_friend_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM friend_activity_follow
  WHERE (member_id=OLD.low_id AND friend_id=OLD.high_id)
    OR (member_id=OLD.high_id AND friend_id=OLD.low_id);
  RETURN NULL;
END
$$;
CREATE TRIGGER friendship_end_friend_activity AFTER DELETE ON friendship
FOR EACH ROW EXECUTE FUNCTION screenr_end_friend_activity();

-- The Friend activity push setting, on by default.
ALTER TABLE profile ADD COLUMN push_friend_activity boolean NOT NULL DEFAULT true;

-- A friend_activity notification names the friend's new feed entry: a watch
-- status, review, Recommend, Want to watch, title comment, or post. Entries
-- live in several tables, so entry_id has no foreign key; the friend's
-- entries go only with their account, which deletes the notification too.
-- The previous release shows such a notification with a comment's sentence
-- and pushes it as a badge-only update.
ALTER TABLE notification ADD COLUMN entry_id uuid;
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check
  CHECK (kind IN ('friend_request','friend_accepted','comment','reply','friend_activity'));
ALTER TABLE notification DROP CONSTRAINT notification_check1;
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK (
  (kind IN ('comment','reply') AND comment_id IS NOT NULL
    AND friendship_created_at IS NULL AND entry_id IS NULL)
  OR (kind IN ('friend_request','friend_accepted') AND comment_id IS NULL
    AND friendship_created_at IS NOT NULL AND entry_id IS NULL)
  OR (kind='friend_activity' AND comment_id IS NULL
    AND friendship_created_at IS NULL AND entry_id IS NOT NULL));

-- A friend's activity shows while its entry is active, the recipient can
-- read the friend's entries, and the recipient hasn't reported the entry.
-- The view's columns gain entry_id from n.*, so it is created again.
DROP VIEW visible_notification;
CREATE VIEW visible_notification AS
SELECT n.*,p.username,p.display_name,coalesce(c.title_id,e.title_id) AS title_id,t.name AS title_name,
  coalesce(cm.feed_item_id,cm.title_comment_id,cm.watch_progress_id,cm.review_id,cm.discussion_post_id,n.entry_id) AS item_id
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

-- A friend's activity pushes about two minutes after it happens, so actions
-- in the same minute, which update one notification, send one alert.
CREATE OR REPLACE FUNCTION screenr_queue_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO push_job(token,notification_id,available_at)
  SELECT token,NEW.id,
    now()+CASE WHEN NEW.kind='friend_activity' THEN interval '2 minutes' ELSE interval '0' END
  FROM push_device WHERE user_id=NEW.recipient_id;
  RETURN NEW;
END
$$;
