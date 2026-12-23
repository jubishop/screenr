import { AppError, db, transaction } from "./db";
import { titleColumns } from "./catalog";
import { pickedWith } from "./feed";
import { personColumns } from "./profiles";
import { trackBadges } from "./push";
import { finishAgain } from "./title-actions";
import {
  pickChanges,
  type Person,
  type PickChange,
  type PickFriends,
  type Title,
} from "../shared";

// Our picks (docs/watch-together.md#our-picks--2026-12-23): titles a member
// saves to watch with one friend. Each pick belongs to a pair of accepted
// friends, who alone can read, add, or remove it, and goes when their
// friendship does (db/067-our-picks.sql).

// Saves `titleId` to watch with `friend`, takes it off both people's list, or
// marks it watched together, which also finishes it for the viewer, dated
// `finishedOn` (YYYY-MM-DD) or today in Pacific time. A new pick notifies the
// friend; saving again and the other changes don't.
export async function changePick(
  viewer: string,
  titleId: string,
  friend: string,
  change: unknown,
  finishedOn?: unknown,
) {
  if (!pickChanges.includes(change as PickChange))
    throw new AppError("Invalid pick change.");
  if (finishedOn != null && change !== "watched")
    throw new AppError("Only Watched together takes a finished date.");
  await transaction(async (client) => {
    const { friends } = (
      await client.query<{ friends: boolean }>(
        "SELECT $1<>$2 AND screenr_can_read($1,$2) AS friends",
        [viewer, friend],
      )
    ).rows[0];
    if (!friends) throw new AppError("Friend not found.", 404);
    const pick = [viewer, friend, titleId];
    if (change === "save") {
      const added = await client.query<{ id: string }>(
        `INSERT INTO watch_pick(low_id,high_id,title_id,added_by)
        VALUES(least($1,$2),greatest($1,$2),$3,$1) ON CONFLICT DO NOTHING RETURNING id`,
        pick,
      );
      if (added.rows[0])
        await client.query(
          `INSERT INTO notification(recipient_id,actor_id,kind,pick_id,email_pending)
          SELECT user_id,$2,'pick',$3,activity_email FROM profile WHERE user_id=$1`,
          [friend, viewer, added.rows[0].id],
        );
      await client.query(
        "UPDATE profile SET last_pick_friend_id=$2 WHERE user_id=$1",
        [viewer, friend],
      );
      return;
    }
    // The pick's notification goes with it.
    const queueBadges = await trackBadges(client, [viewer, friend]);
    await client.query(
      `DELETE FROM watch_pick WHERE low_id=least($1,$2)
        AND high_id=greatest($1,$2) AND title_id=$3`,
      pick,
    );
    // The friend may have taken the pick off already; the viewer still
    // watched it.
    if (change === "watched")
      await finishAgain(client, viewer, titleId, finishedOn);
    await queueBadges();
  });
}

// The friends the viewer can save a title with, the last one they chose
// first, then by name, and that friend's ID while they are still friends.
export async function pickFriends(viewer: string): Promise<PickFriends> {
  const { rows } = await db.query<Person & { last: boolean }>(
    `SELECT ${personColumns("p")},
      p.user_id IS NOT DISTINCT FROM (SELECT last_pick_friend_id FROM profile WHERE user_id=$1) AS last
    FROM screenr_friends($1) friend JOIN profile p ON p.user_id=friend.user_id
    ORDER BY last DESC,lower(p.display_name),p.username`,
    [viewer],
  );
  return {
    friends: rows.map(({ last: _last, ...person }) => person),
    lastId: rows[0]?.last ? rows[0].user_id : null,
  };
}

// The user IDs of the friends the viewer's picks save the title with, newest
// pick first.
export async function titlePicks(viewer: string, titleId: string) {
  return (
    await db.query<{ picks: string[] }>(`SELECT ${pickedWith("$2")} AS picks`, [
      viewer,
      titleId,
    ])
  ).rows[0].picks;
}

// The pair's picks, newest first, each with the user ID of the one who added
// it.
export async function sharedPicks(viewer: string, friend: string) {
  return (
    await db.query<Title & { addedBy: string }>(
      `SELECT ${titleColumns("t")},pick.added_by AS "addedBy"
      FROM watch_pick pick JOIN title t ON t.id=pick.title_id
      WHERE pick.low_id=least($1,$2) AND pick.high_id=greatest($1,$2)
        AND screenr_can_read($1,$2)
      ORDER BY pick.id DESC`,
      [viewer, friend],
    )
  ).rows;
}
