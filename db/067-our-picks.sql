-- Our picks: titles saved to watch with one friend
-- (docs/watch-together.md#our-picks--2026-12-23, issue #1000).

-- One pick per pair of friends and title, which either of them can add or
-- remove and only they can read. It belongs to their friendship, so ending
-- that, as unfriending, a block, and either one's account deletion do, deletes
-- it. The friendship has the pair's IDs in order.
CREATE TABLE watch_pick (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  low_id text NOT NULL,
  high_id text NOT NULL,
  title_id text NOT NULL REFERENCES title(id) ON DELETE CASCADE,
  -- The friend who saved it.
  added_by text NOT NULL CHECK (added_by IN (low_id, high_id)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (low_id, high_id, title_id),
  FOREIGN KEY (low_id, high_id) REFERENCES friendship(low_id, high_id) ON DELETE CASCADE
);
CREATE INDEX watch_pick_title ON watch_pick(title_id);
-- Each entry shows whom its title is saved with (db/040-screen-changes.sql).
CREATE TRIGGER watch_pick_screen_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON watch_pick
FOR EACH STATEMENT EXECUTE FUNCTION screenr_screen_changed();

-- The friend the member last chose to save a title with, whom the button
-- offers first while they are still friends.
ALTER TABLE profile ADD COLUMN last_pick_friend_id text REFERENCES profile(user_id) ON DELETE SET NULL;
CREATE INDEX profile_last_pick_friend ON profile(last_pick_friend_id) WHERE last_pick_friend_id IS NOT NULL;

-- The push setting for a friend's picks, on by default.
ALTER TABLE profile ADD COLUMN push_pick boolean NOT NULL DEFAULT true;

-- A new pick notifies the other friend once, and removing it removes its
-- notification.
ALTER TABLE notification ADD COLUMN pick_id bigint REFERENCES watch_pick(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX notification_pick ON notification(pick_id) WHERE pick_id IS NOT NULL;
ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check
  CHECK (kind IN ('friend_request','friend_accepted','comment','reply','friend_activity','mention','recommendation','pick'));
ALTER TABLE notification ADD CONSTRAINT notification_pick_check
  CHECK ((pick_id IS NOT NULL)=(kind='pick'));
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
  OR (kind IN ('recommendation','pick') AND num_nonnulls(comment_id,friendship_created_at,entry_id)=0));

-- The bell's view, with the title and rule of a pick; other notifications
-- keep the rules of db/065-recommendation-notifications.sql. The previous
-- release shows a pick's notification with a comment's sentence and pushes it
-- as a badge-only update.
CREATE OR REPLACE VIEW bell_notification AS
SELECT n.id,n.recipient_id,p.user_id AS actor_id,n.kind,n.comment_id,n.created_at,n.read_at,n.email_job_id,
  p.username,p.display_name,coalesce(c.title_id,e.title_id,ar.title_id,wp.title_id) AS title_id,t.name AS title_name,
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
LEFT JOIN watch_pick wp ON wp.id=n.pick_id
LEFT JOIN title t ON t.id=coalesce(c.title_id,e.title_id,ar.title_id,wp.title_id)
LEFT JOIN friendship f ON f.low_id=least(n.recipient_id,n.actor_id)
  AND f.high_id=greatest(n.recipient_id,n.actor_id)
  AND f.created_at=n.friendship_created_at
WHERE NOT screenr_blocked(n.recipient_id,p.user_id) AND (
  (n.kind='recommendation' AND ar.waiting>0)
  OR (n.kind='pick' AND screenr_can_read(n.recipient_id,n.actor_id))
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
