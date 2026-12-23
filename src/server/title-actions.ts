import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { AppError, db, transaction } from "./db";
import { viewerStatus } from "./feed";
import { notifyFriendActivity } from "./friend-activity";
import {
  joinTopTen,
  leaveTopTen,
  moveInTopTen,
  moveInTopTenTo,
  recordTopTenEntry,
} from "./top-ten";
import type { SaveSurface, TopTenChange, WatchStatus } from "../shared";
import { saveSurfaces, topTenChanges, watchStatuses } from "../shared";

const pacificToday = "(now() AT TIME ZONE 'America/Los_Angeles')::date";

// The surface of a Want to watch save that usage telemetry leaves out: one
// made with a member's API key, so a script's saves don't swamp the measure
// (docs/usage-telemetry.md#save-attribution). No request body can hold it.
export const unrecordedSave = Symbol("unrecorded save");

// `surface` reports where a Want to watch save was made, for usage telemetry.
export async function updateTitleActivity(
  viewer: string,
  titleId: string,
  field: string,
  value: unknown,
  surface?: unknown,
) {
  if (
    !["recommended", "want_to_watch"].includes(field) ||
    typeof value !== "boolean" ||
    !validSurface(surface)
  )
    throw new AppError("Invalid title action.");
  return transaction(async (client) => {
    await titleKind(client, titleId);
    return setAction(client, viewer, titleId, field, value, surface);
  });
}

// Sets the member's one current status for a title, or clears it with null.
// Finished records `finishedOn` (YYYY-MM-DD), or today in Pacific time.
// Not interested has no entry, so it and clearing return null.
export async function updateWatchStatus(
  viewer: string,
  titleId: string,
  status: unknown,
  finishedOn?: unknown,
  surface?: unknown,
) {
  if (
    (status !== null && !watchStatuses.includes(status as WatchStatus)) ||
    !validSurface(surface)
  )
    throw new AppError("Invalid watch status.");
  if (finishedOn != null && status !== "finished")
    throw new AppError("Only Finished takes a finished date.");
  if (finishedOn != null) validDate(finishedOn);
  return transaction((client) =>
    setWatchStatus(
      client,
      viewer,
      titleId,
      status as WatchStatus | null,
      finishedOn,
      surface,
    ),
  );
}

// Finishes the title in the caller's transaction, as choosing Finished does,
// for a member who watched it with a friend. Choosing the current status again
// changes nothing, so this sets the date too, `finishedOn` or today in Pacific
// time, even for a title finished before
// (docs/watch-together.md#our-picks--2026-12-23).
export async function finishAgain(
  client: PoolClient,
  viewer: string,
  titleId: string,
  finishedOn: unknown,
) {
  if (finishedOn != null) validDate(finishedOn);
  await setWatchStatus(client, viewer, titleId, "finished", finishedOn);
  await client.query(
    `UPDATE watch_progress SET finished_on=coalesce($3::date,${pacificToday})
    WHERE owner_id=$1 AND title_id=$2`,
    [viewer, titleId, finishedOn ?? null],
  );
}

async function setWatchStatus(
  client: PoolClient,
  viewer: string,
  titleId: string,
  status: WatchStatus | null,
  finishedOn: unknown,
  surface?: unknown,
) {
  const kind = await titleKind(client, titleId);
  if (status === "caught_up" && kind !== "tv")
    throw new AppError("Caught up is only for TV shows.");
  if (status === "want_to_watch")
    return setAction(client, viewer, titleId, "want_to_watch", true, surface);
  // Clearing, or choosing another status, switches Want to watch off
  // under its lifecycle, keeping its entry, discussion, and activity date.
  await client.query(
    `UPDATE feed_item SET active=false
    WHERE owner_id=$1 AND title_id=$2 AND item_type='want_to_watch' AND active`,
    [viewer, titleId],
  );
  if (status === "not_interested") {
    await withdrawProgress(client, viewer, titleId);
    await withdrawRecommend(client, viewer, titleId);
    await client.query(
      `INSERT INTO not_interested(user_id,title_id) VALUES($1,$2)
      ON CONFLICT DO NOTHING`,
      [viewer, titleId],
    );
    return null;
  }
  await endNotInterested(client, viewer, titleId);
  if (status === null) {
    await withdrawProgress(client, viewer, titleId);
    return null;
  }
  await anchor(client, viewer, titleId);
  // One progress entry per person and title. A new status updates it in
  // place and moves it up; choosing the current status changes nothing.
  // Choosing Finished sets the date; other progress statuses keep it, as in
  // a rewatch. A withdrawn entry has none to keep.
  const row = (
    await client.query(
      `INSERT INTO watch_progress(id,conversation_id,owner_id,title_id,status,finished_on)
      SELECT $1,id,owner_id,title_id,$4::text,
        CASE WHEN $4='finished' THEN coalesce($5::date,${pacificToday}) END
      FROM conversation WHERE owner_id=$2 AND title_id=$3
      ON CONFLICT(owner_id,title_id) DO UPDATE SET status=excluded.status,active=true,
        finished_on=CASE WHEN excluded.status='finished' AND NOT (watch_progress.active
          AND watch_progress.status='finished') THEN excluded.finished_on ELSE watch_progress.finished_on END,
        activity_at=CASE WHEN watch_progress.active AND watch_progress.status=excluded.status
          THEN watch_progress.activity_at ELSE now() END
      RETURNING id,old.id IS NULL OR NOT old.active OR old.status<>new.status AS acted`,
      [randomUUID(), viewer, titleId, status, finishedOn ?? null],
    )
  ).rows[0];
  // A new or changed status notifies the friends who follow the member.
  if (row.acted) await notifyFriendActivity(client, viewer, row.id);
  // Usage telemetry: the member's earlier saves of this title now count as
  // followed through. Stopped watching alone does not.
  if (status !== "stopped")
    await client.query(
      `UPDATE want_to_watch_save SET followed_through=true
      WHERE user_id=$1 AND title_id=$2 AND NOT followed_through`,
      [viewer, titleId],
    );
  return row.id as string;
}

// Changes the member's profile top 10 (docs/profile-top-ten.md). Adding
// recommends the title through the usual Recommend path, which clears Want
// to watch; a full list needs `replace`, the listed title to remove, which
// stays recommended. Removing keeps the Recommend and withdraws the top 10
// feed entry without moving it up. Adding and moving to a new rank create or
// refresh only that title's top 10 feed entry and notify followers; shifted
// titles and removals don't.
export async function updateTopTen(
  viewer: string,
  titleId: string,
  change: unknown,
  { replace, rank }: { replace?: unknown; rank?: unknown } = {},
) {
  if (
    !topTenChanges.includes(change as TopTenChange) ||
    (replace != null && typeof replace !== "string") ||
    (change === "move" && !Number.isInteger(rank))
  )
    throw new AppError("Invalid top 10 change.");
  return transaction(async (client) => {
    if (change === "remove") {
      await leaveTopTen(client, viewer, titleId);
      return null;
    }
    if (change === "up" || change === "down" || change === "move") {
      const movedRank =
        change === "move"
          ? await moveInTopTenTo(client, viewer, titleId, rank as number)
          : await moveInTopTen(client, viewer, titleId, change);
      if (movedRank === null) return null;
      await anchor(client, viewer, titleId);
      const id = await recordTopTenEntry(
        client,
        viewer,
        titleId,
        movedRank,
        false,
      );
      await notifyFriendActivity(client, viewer, id);
      return id;
    }
    await titleKind(client, titleId);
    const addedRank = await joinTopTen(
      client,
      viewer,
      titleId,
      replace ?? null,
    );
    if (addedRank === null) return null;
    await setAction(client, viewer, titleId, "recommended", true);
    const id = await recordTopTenEntry(
      client,
      viewer,
      titleId,
      addedRank,
      true,
    );
    await notifyFriendActivity(client, viewer, id);
    return id;
  });
}

// Changes or clears (null) the last-finished date without moving the entry.
// Only a current progress status has a date.
export async function setFinishedDate(
  viewer: string,
  titleId: string,
  date: unknown,
) {
  if (date !== null) validDate(date);
  await transaction(async (client) => {
    const result = await client.query(
      "UPDATE watch_progress SET finished_on=$3 WHERE owner_id=$1 AND title_id=$2 AND active",
      [viewer, titleId, date],
    );
    if (!result.rowCount)
      throw new AppError(
        "Choose a watch status before adding a finished date.",
      );
  });
}

// The member's own current status and its last-finished date for a title.
export async function watchStatus(
  viewer: string,
  titleId: string,
): Promise<{ status: WatchStatus | null; finished_on: string | null }> {
  return (
    await db.query(
      `SELECT ${viewerStatus("$2")} AS status,
      (SELECT finished_on::text FROM watch_progress
        WHERE owner_id=$1 AND title_id=$2 AND active) AS finished_on`,
      [viewer, titleId],
    )
  ).rows[0];
}

function validSurface(surface: unknown) {
  return (
    surface == null ||
    surface === unrecordedSave ||
    saveSurfaces.includes(surface as SaveSurface)
  );
}

// A real calendar date from 1900 through today in the earliest time zone.
function validDate(value: unknown) {
  const latest = new Date(Date.now() + 14 * 3_600_000)
    .toISOString()
    .slice(0, 10);
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value ||
    value < "1900-01-01" ||
    value > latest
  )
    throw new AppError("Enter a finished date from 1900 through today.");
}

async function titleKind(client: PoolClient, titleId: string) {
  const title = (
    await client.query("SELECT kind FROM title WHERE id=$1", [titleId])
  ).rows[0];
  if (!title) throw new AppError("Title not found.", 404);
  return title.kind as "movie" | "tv";
}

async function withdrawProgress(
  client: PoolClient,
  viewer: string,
  titleId: string,
) {
  // The removal does not move the entry; it keeps its replies and erases
  // its last-finished date, which exists only alongside a progress status.
  await client.query(
    `UPDATE watch_progress SET active=false,finished_on=NULL
    WHERE owner_id=$1 AND title_id=$2 AND active`,
    [viewer, titleId],
  );
}

// Withdraws Recommend, as turning it off does: its top 10 place goes, and its
// entry keeps its replies and activity date for a later Recommend.
async function withdrawRecommend(
  client: PoolClient,
  viewer: string,
  titleId: string,
) {
  await leaveTopTen(client, viewer, titleId);
  await client.query(
    `UPDATE feed_item SET active=false
    WHERE owner_id=$1 AND title_id=$2 AND item_type='recommended' AND active`,
    [viewer, titleId],
  );
}

// Not interested is exclusive with every other status and with Recommend, so
// choosing any of them, or clearing the status, ends it.
async function endNotInterested(
  client: PoolClient,
  viewer: string,
  titleId: string,
) {
  await client.query(
    "DELETE FROM not_interested WHERE user_id=$1 AND title_id=$2",
    [viewer, titleId],
  );
}

// The person/title conversation row anchors entries and old links.
async function anchor(client: PoolClient, viewer: string, titleId: string) {
  await client.query(
    `INSERT INTO conversation(id,owner_id,title_id) VALUES($1,$2,$3)
    ON CONFLICT(owner_id,title_id) DO NOTHING`,
    [randomUUID(), viewer, titleId],
  );
}

async function setAction(
  client: PoolClient,
  viewer: string,
  titleId: string,
  field: string,
  value: boolean,
  surface?: unknown,
) {
  // Withdrawing changes only an existing entry, which keeps its replies and
  // activity date for a later switch back, and returns it. An action never
  // set has no entry to change, so withdrawing it writes nothing, not even a
  // conversation, which would keep the title from catalog pruning. A top 10
  // entry is a current Recommend, so withdrawing the Recommend removes the
  // entry and closes its gap.
  if (!value) {
    if (field === "recommended") await leaveTopTen(client, viewer, titleId);
    const withdrawn = await client.query<{ id: string }>(
      `UPDATE feed_item SET active=false
      WHERE owner_id=$1 AND title_id=$2 AND item_type=$3 RETURNING id`,
      [viewer, titleId, field],
    );
    return withdrawn.rows[0]?.id ?? null;
  }
  const other = field === "recommended" ? "want_to_watch" : "recommended";
  // A save turns Want to watch on. Store only whether any direct friend
  // recommends the title now, never who.
  if (field === "want_to_watch" && surface !== unrecordedSave)
    await client.query(
      `INSERT INTO want_to_watch_save(user_id,title_id,surface,friend_recommending)
      SELECT $1,$2,$3,EXISTS (
        SELECT 1 FROM feed_item f WHERE f.title_id=$2 AND f.item_type='recommended'
          AND f.active AND f.owner_id<>$1 AND screenr_can_read($1,f.owner_id))
      WHERE NOT EXISTS (
        SELECT 1 FROM feed_item own WHERE own.owner_id=$1 AND own.title_id=$2
          AND own.item_type='want_to_watch' AND own.active)`,
      [viewer, titleId, surface ?? null],
    );
  await anchor(client, viewer, titleId);
  await endNotInterested(client, viewer, titleId);
  // Switching to Want to watch removes the top 10 entry, a current
  // Recommend, and closes its gap.
  if (field === "want_to_watch") await leaveTopTen(client, viewer, titleId);
  // Recommend and Want to watch are exclusive. Withdraw the other entry
  // first so the unique active-action index holds; it keeps its replies
  // and activity date for a later switch back. Want to watch is also a
  // status, so it replaces any progress status.
  await client.query(
    `UPDATE feed_item SET active=false
    WHERE owner_id=$1 AND title_id=$2 AND item_type=$3 AND active`,
    [viewer, titleId, other],
  );
  if (field === "want_to_watch")
    await withdrawProgress(client, viewer, titleId);
  const row = (
    await client.query(
      `INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active)
      SELECT $1,id,owner_id,title_id,$4,true FROM conversation WHERE owner_id=$2 AND title_id=$3
      ON CONFLICT(owner_id,title_id,item_type) DO UPDATE SET active=true,
      activity_at=CASE WHEN feed_item.active THEN feed_item.activity_at ELSE now() END
      RETURNING id,old.id IS NULL OR NOT old.active AS acted`,
      [randomUUID(), viewer, titleId, field],
    )
  ).rows[0];
  // Turning Recommend or Want to watch on notifies the friends who follow
  // the member; withdrawing it doesn't.
  if (row.acted) await notifyFriendActivity(client, viewer, row.id);
  return row.id as string;
}
