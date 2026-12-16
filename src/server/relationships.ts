import { AppError, db, transaction } from "./db";
import { trackRelationshipBadges } from "./push";
import type { Person } from "../shared";

export async function people(viewer: string) {
  const connections = (
    await db.query<Person & { requested_by: string; accepted_at: Date | null }>(
      `SELECT p.user_id,p.username,p.display_name,screenr_photo(p.user_id) AS photo,
    f.requested_by,f.accepted_at
    FROM friendship f JOIN profile p ON p.user_id=CASE WHEN f.low_id=$1 THEN f.high_id ELSE f.low_id END
    WHERE $1 IN (f.low_id,f.high_id) AND NOT screenr_blocked($1,p.user_id) ORDER BY p.username`,
      [viewer],
    )
  ).rows;
  // Blocking hides the profile, and with it the photo. A suspended member is
  // hidden from everyone, so they leave this list until the suspension is
  // lifted.
  const blocked = (
    await db.query<Person>(
      `SELECT p.user_id,p.username,p.display_name,NULL AS photo FROM block b
    JOIN profile p ON p.user_id=b.blocked_id WHERE b.blocker_id=$1
      AND NOT EXISTS (SELECT 1 FROM member_suspension s WHERE s.user_id=p.user_id)
    ORDER BY p.username`,
      [viewer],
    )
  ).rows;
  const suggestions = (
    await db.query<Person & { mutual_friends: Person[] }>(
      `WITH direct AS (
        SELECT p.user_id,p.username,p.display_name
        FROM screenr_friends($1) friend JOIN profile p ON p.user_id=friend.user_id
      )
      SELECT candidate.user_id,candidate.username,candidate.display_name,
        screenr_photo(candidate.user_id) AS photo,
        jsonb_agg(jsonb_build_object(
          'user_id',mutual.user_id,'username',mutual.username,'display_name',mutual.display_name,
          'photo',screenr_photo(mutual.user_id)
        ) ORDER BY mutual.username) AS mutual_friends
      FROM direct mutual CROSS JOIN screenr_friends(mutual.user_id) friend
      JOIN profile candidate ON candidate.user_id=friend.user_id
      WHERE candidate.user_id<>$1
        AND NOT screenr_blocked($1,candidate.user_id)
        AND NOT EXISTS (
          SELECT 1 FROM friendship existing
          WHERE existing.low_id=least($1,candidate.user_id)
            AND existing.high_id=greatest($1,candidate.user_id)
        )
      GROUP BY candidate.user_id,candidate.username,candidate.display_name
      ORDER BY count(*) DESC,candidate.username`,
      [viewer],
    )
  ).rows;
  return { connections, blocked, suggestions };
}
export async function changeRelationship(
  viewer: string,
  target: string,
  action: string,
) {
  if (!["request", "accept", "remove", "block", "unblock"].includes(action))
    throw new AppError("Unknown friendship action.");
  if (viewer === target) throw new AppError("Choose another person.");
  await transaction(async (client) => {
    if (
      !(await client.query("SELECT 1 FROM profile WHERE user_id=$1", [target]))
        .rowCount
    )
      throw new AppError("Person not found.", 404);
    const pair = [viewer, target];
    // A request back to someone whose own request is pending accepts it, as
    // Accept does: clients offer Accept then, so a stale page's or another
    // client's request means the same.
    const change =
      action === "request" &&
      (
        await client.query(
          `SELECT 1 FROM friendship WHERE low_id=least($1,$2)
          AND high_id=greatest($1,$2) AND requested_by=$2 AND accepted_at IS NULL`,
          pair,
        )
      ).rowCount
        ? "accept"
        : action;
    // A request's own push carries the count; the other changes can hide or
    // restore notifications (docs/notifications.md#badge-only-updates).
    const queueBadges =
      change === "request"
        ? undefined
        : await trackRelationshipBadges(client, viewer, target);
    if (change === "block") {
      await client.query(
        "INSERT INTO block(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [viewer, target],
      );
      await client.query(
        "DELETE FROM friendship WHERE low_id=least($1,$2) AND high_id=greatest($1,$2)",
        pair,
      );
      // A block can hide notifications from any member's activity email, such
      // as comments in mutual friends' conversations, so an email being sent
      // now becomes stale: if its send fails, it is never retried
      // (docs/notifications.md#activity-email-sends-without-the-write-lock--2026-11-01).
      await client.query(
        "UPDATE email_job SET generation=generation+1 WHERE notification_recipient IS NOT NULL AND sent_at IS NULL",
      );
    } else if (change === "unblock") {
      await client.query(
        "DELETE FROM block WHERE blocker_id=$1 AND blocked_id=$2",
        [viewer, target],
      );
    } else if (change === "remove") {
      await client.query(
        "DELETE FROM friendship WHERE low_id=least($1,$2) AND high_id=greatest($1,$2)",
        pair,
      );
    } else {
      if (
        (
          await client.query("SELECT screenr_blocked($1,$2) AS blocked", [
            viewer,
            target,
          ])
        ).rows[0].blocked
      )
        throw new AppError("Person not found.", 404);
      if (change === "request") {
        await client.query(
          "INSERT INTO friendship(low_id,high_id,requested_by) VALUES(least($1,$2),greatest($1,$2),$3) ON CONFLICT DO NOTHING",
          [...pair, viewer],
        );
      } else {
        const result = await client.query(
          "UPDATE friendship SET accepted_at=now() WHERE low_id=least($1,$2) AND high_id=greatest($1,$2) AND requested_by=$3 AND accepted_at IS NULL",
          [...pair, target],
        );
        if (!result.rowCount)
          throw new AppError("Friend request not found.", 404);
      }
    }
    await queueBadges?.();
  });
}
