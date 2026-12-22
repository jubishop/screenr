-- Notifications of new recommendations from the member's own AI agent
-- (docs/notifications.md#new-recommendations, issue #940). One names every
-- recommendation the agent added while it was unread.

-- The push setting for them, on by default.
ALTER TABLE profile ADD COLUMN push_recommendation boolean NOT NULL DEFAULT true;

-- They come from the member's agent rather than another member, so they
-- alone have no actor.
ALTER TABLE notification ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE notification ADD CONSTRAINT notification_actor_check
  CHECK ((actor_id IS NULL)=(kind='recommendation'));
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check
  CHECK (kind IN ('friend_request','friend_accepted','comment','reply','friend_activity','mention','recommendation'));
ALTER TABLE notification DROP CONSTRAINT notification_subject_check;
ALTER TABLE notification ADD CONSTRAINT notification_subject_check CHECK (
  (kind IN ('comment','reply') AND comment_id IS NOT NULL
    AND friendship_created_at IS NULL AND entry_id IS NULL)
  OR (kind IN ('friend_request','friend_accepted') AND comment_id IS NULL
    AND friendship_created_at IS NOT NULL AND entry_id IS NULL)
  OR (kind='friend_activity' AND comment_id IS NULL
    AND friendship_created_at IS NULL AND entry_id IS NOT NULL)
  OR (kind='mention' AND friendship_created_at IS NULL
    AND num_nonnulls(comment_id,entry_id)=1)
  OR (kind='recommendation' AND num_nonnulls(comment_id,friendship_created_at,entry_id)=0));

-- The notification that told the member about each recommendation. One the
-- previous release adds has none, and notifies no one.
ALTER TABLE recommendation ADD COLUMN notification_id bigint REFERENCES notification(id) ON DELETE SET NULL;
CREATE INDEX recommendation_notification ON recommendation(notification_id) WHERE notification_id IS NOT NULL;
-- Dismissing or withdrawing one can hide its notification, which changes the
-- unread count that the feed and profile screens carry
-- (db/040-screen-changes.sql).
CREATE TRIGGER recommendation_screen_change AFTER UPDATE OF state ON recommendation
FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.notification_id IS NOT NULL)
EXECUTE FUNCTION screenr_screen_changed();

-- What the bell, counts, emails, and pushes show, in place of
-- visible_notification, which stays as it is for the previous release: its
-- join with the actor leaves out notifications that have none, so that
-- release never lists, counts, emails, or pushes one, whose sentence it
-- doesn't know. Other notifications keep the rules of
-- db/049-mentions.sql.
--
-- A recommendation notification shows while any of its recommendations waits.
-- `recommended` counts those, and a lone one gives the title. Its actor is
-- the recipient, for whom the agent acts, so readers always have a member, and
-- a suspended recipient's hides as their other notifications do.
CREATE VIEW bell_notification AS
SELECT n.id,n.recipient_id,p.user_id AS actor_id,n.kind,n.comment_id,n.created_at,n.read_at,n.email_job_id,
  p.username,p.display_name,coalesce(c.title_id,e.title_id,ar.title_id) AS title_id,t.name AS title_name,
  coalesce(cm.feed_item_id,cm.title_comment_id,cm.watch_progress_id,cm.review_id,cm.discussion_post_id,cm.top_ten_entry_id,n.entry_id) AS item_id,
  e.item_type AS entry_type,ar.waiting AS recommended
FROM notification n JOIN profile p ON p.user_id=coalesce(n.actor_id,n.recipient_id)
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
CROSS JOIN LATERAL (
  SELECT count(*)::int AS waiting,CASE WHEN count(*)=1 THEN min(title_id) END AS title_id
  FROM recommendation WHERE n.kind='recommendation' AND notification_id=n.id AND state='waiting'
) ar
LEFT JOIN title t ON t.id=coalesce(c.title_id,e.title_id,ar.title_id)
LEFT JOIN friendship f ON f.low_id=least(n.recipient_id,n.actor_id)
  AND f.high_id=greatest(n.recipient_id,n.actor_id)
  AND f.created_at=n.friendship_created_at
WHERE NOT screenr_blocked(n.recipient_id,p.user_id) AND (
  (n.kind='recommendation' AND ar.waiting>0)
  OR (n.kind='friend_request' AND f.accepted_at IS NULL AND f.requested_by=n.actor_id)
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

-- New recommendations push about two minutes after the first, as a friend's
-- activity does, so those added in that time send one alert.
CREATE OR REPLACE FUNCTION screenr_queue_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO push_job(token,notification_id,available_at)
  SELECT token,NEW.id,
    now()+CASE WHEN NEW.kind IN ('friend_activity','recommendation') THEN interval '2 minutes' ELSE interval '0' END
  FROM push_device WHERE user_id=NEW.recipient_id;
  RETURN NEW;
END
$$;
