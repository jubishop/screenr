import { AppError, db } from "./db";
import { titleColumns } from "./catalog";
import { sharedPicks } from "./picks";
import { personColumns } from "./profiles";
import type { Person, Title } from "../shared";
import type { ListMode } from "../member-routes";
import { atHome, inTheaters, withAccess } from "./title-viewing";

type Listed = Title & { addedBy?: string };
type PairPick = Title & { addedBy: string };
const isPick = <T extends Listed>(title: T): title is T & PairPick =>
  title.addedBy !== undefined;
// A list's picks, which clients show in Our picks, apart from the titles
// everyone wants to watch. A title can be in both, which `titles` keeps for
// clients that don't know `picks`.
const split = <T extends Listed>(listed: T[]) => ({
  picks: listed.filter(isPick),
  titles: listed.filter((title) => !isPick(title)),
});

// Watch together (docs/watch-together.md): the pair's picks, newest first,
// and every title all participants currently want to watch, newest shared
// first. At home leaves out the shared movies only in theaters, but no pick,
// and sorts the rest by the participants' streaming services and the viewer's
// own free services setting; In theaters keeps the picks and shared movies in
// US theaters now and reads no services.
export async function watchTogether(
  viewer: string,
  usernames: string[],
  mode?: ListMode,
) {
  const { participants, titles } = await sharedWantToWatch(viewer, usernames);
  const picks = await sharedPicks(viewer, participants[1].user_id);
  // One read covers both lists' viewing options and release statuses.
  const all: Listed[] = [...picks, ...titles];
  if (mode === "theaters")
    return { mode, participants, ...split(await inTheaters(all)) };
  // Either participant's saved services count, and the viewer's own setting
  // decides whether other free services do, as on their Want to watch pages.
  const {
    rows: [services],
  } = await db.query<{
    serviceIds: string[];
    viewerHasServices: boolean;
    countFreeServices: boolean;
  }>(
    `SELECT array(SELECT DISTINCT service_id FROM member_streaming_service
        WHERE user_id=ANY($1::text[])) AS "serviceIds",
      EXISTS (SELECT 1 FROM member_streaming_service WHERE user_id=$2)
        AS "viewerHasServices",
      (SELECT count_free_services FROM profile WHERE user_id=$2)
        AS "countFreeServices"`,
    [participants.map((person) => person.user_id), viewer],
  );
  const { serviceIds, viewerHasServices, countFreeServices } = services;
  return {
    participants,
    // Prompts the viewer to save services; reveals nothing about the friend's.
    viewerHasServices,
    // Whether the participants share any title, including movies only in
    // theaters, which At home leaves out, so an empty page can say which is
    // the case.
    hasSharedTitles: titles.length > 0,
    // The viewer's own setting, which the page's wording follows.
    countFreeServices,
    // Each title names only the participants' services that offer it, not a
    // friend's full list.
    ...split(
      withAccess(await atHome(all, isPick), { serviceIds, countFreeServices }),
    ),
  };
}

// The viewer and the other participants, who must all be friends the viewer
// can read, and every title they all currently want to watch, newest shared
// first, as Watch together and the member API read them.
export async function sharedWantToWatch(viewer: string, usernames: string[]) {
  const names = usernames.map((name) => name.toLowerCase());
  if (!names.length || new Set(names).size !== names.length)
    throw new AppError("Watch together not found.", 404);

  // Check every participant and read their intersection in one snapshot.
  // The query accepts a set of people; the current page exposes one friend.
  const { rows } = await db.query<{
    participants: Person[];
    titles: Title[];
  }>(
    `WITH participants AS (
      SELECT ${personColumns()}
      FROM profile WHERE user_id=$1 OR username=ANY($2::text[])
    ), eligible AS (
      SELECT count(*)=cardinality($2::text[])+1
        AND bool_and(screenr_can_read($1,user_id)) AS allowed
      FROM participants
    ), matches AS (
      SELECT f.title_id,max(f.activity_at) AS shared_at
      FROM feed_item f JOIN participants p ON p.user_id=f.owner_id
      CROSS JOIN eligible e
      WHERE e.allowed AND f.item_type='want_to_watch' AND f.active
      GROUP BY f.title_id
      HAVING count(*)=(SELECT count(*) FROM participants)
    ), titles AS (
      SELECT ${titleColumns("t")},m.shared_at
      FROM title t JOIN matches m ON m.title_id=t.id
    )
    SELECT
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.user_id<>$1,p.username)
        FROM participants p) AS participants,
      (SELECT coalesce(jsonb_agg(to_jsonb(t)-'shared_at'
        ORDER BY t.shared_at DESC,lower(t.name),t.id),'[]'::jsonb)
        FROM titles t) AS titles
    FROM eligible WHERE allowed`,
    [viewer, names],
  );
  if (!rows[0]) throw new AppError("Watch together not found.", 404);
  return rows[0];
}
