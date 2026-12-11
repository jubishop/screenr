import type { PoolClient } from "pg";
import { AppError, transaction } from "./db";
import { cardEntries } from "./feed";

// Friend activity notifications
// (docs/notifications.md#friend-activity-notifications--2026-11-09): a
// member's private setting for each accepted friend, and a notification for
// each new feed entry that friend creates while it is on.

// Turns notifications about `friend`'s activity on or off for the viewer.
// Only an accepted friend's can be turned on. Ending the friendship deletes
// the setting (db/045-friend-activity.sql).
export async function saveActivityNotifications(
  viewer: string,
  friend: string,
  enabled: unknown,
) {
  if (typeof enabled !== "boolean")
    throw new AppError(
      "Choose whether to be notified about this friend's activity.",
    );
  await transaction(async (client) => {
    if (!enabled) {
      await client.query(
        "DELETE FROM friend_activity_follow WHERE member_id=$1 AND friend_id=$2",
        [viewer, friend],
      );
      return;
    }
    const { friends } = (
      await client.query<{ friends: boolean }>(
        "SELECT $1<>$2 AND screenr_can_read($1,$2) AS friends",
        [viewer, friend],
      )
    ).rows[0];
    if (!friends) throw new AppError("Friend not found.", 404);
    await client.query(
      `INSERT INTO friend_activity_follow(member_id,friend_id) VALUES($1,$2)
      ON CONFLICT DO NOTHING`,
      [viewer, friend],
    );
  });
  return { activityNotifications: enabled };
}

// Notifies each member who follows `owner`'s activity, and can still read
// their entries, about `entry`, a new action of theirs: a watch status
// change, a new review or rating, Recommend, Want to watch, a title comment,
// or a post. Call it in the action's transaction. An action that joins the
// combined card of an entry whose notification a member hasn't read moves
// that notification to the newest action's time instead of adding one, so
// its pending push, which waits two minutes, sends one alert for the card.
// Like a card's actions, it must fall within 24 hours of the notification's
// last action: an entry that acts again days later, such as a show's next
// status, notifies again. A follower the entry mentions gets only its mention
// notification (docs/title-feed.md#mentions), so call it after storing the
// entry's mentions.
export async function notifyFriendActivity(
  client: PoolClient,
  owner: string,
  entry: string,
) {
  const followers = `SELECT f.member_id,p.activity_email FROM friend_activity_follow f
    JOIN profile p ON p.user_id=f.member_id
    WHERE f.friend_id=$1 AND screenr_can_read(f.member_id,$1)
      AND NOT EXISTS (SELECT 1 FROM mention m WHERE m.entry_id=$2::uuid AND m.member_id=f.member_id)`;
  if (!(await client.query(followers, [owner, entry])).rowCount) return;
  const card = (await cardEntries([entry], client))
    .get(entry)
    ?.map(({ id }) => id) ?? [entry];
  await client.query(
    `WITH followers AS (${followers}), updated AS (
      UPDATE notification n SET created_at=now() FROM followers f
      WHERE n.recipient_id=f.member_id AND n.actor_id=$1 AND n.kind='friend_activity'
        AND n.read_at IS NULL AND n.entry_id=ANY($3::uuid[])
        AND n.created_at>=now()-interval '24 hours'
      RETURNING n.recipient_id
    )
    INSERT INTO notification(recipient_id,actor_id,kind,entry_id,email_pending)
    SELECT f.member_id,$1,'friend_activity',$2,f.activity_email FROM followers f
    WHERE f.member_id NOT IN (SELECT recipient_id FROM updated)`,
    [owner, entry, card],
  );
}
