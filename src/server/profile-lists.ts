import { AppError, db, settleAll } from "./db";
import { titleColumns } from "./catalog";
import { personColumns } from "./profiles";
import type { Person, ProgressStatus, Title, ViewingTitle } from "../shared";
import type { ListMode } from "../member-routes";
import { serviceSettings } from "./streaming-services";
import {
  atHome,
  inTheaters,
  withAccess,
  withViewingOptions,
} from "./title-viewing";

// A profile's title lists (docs/want-to-watch.md): every one of the owner's
// current Want to watch, Watching and Caught up, or Recommend titles, newest
// first by when each entered its status, then by name and ID, though Want to
// watch's At home leaves out the movies only in theaters. Each title carries
// the viewer's access to it and the viewer's saved services that carry it,
// which the page marks and its My services filter reads. The viewer's
// services and free services setting decide, even on a friend's page; the
// owner's are never read. In theaters lists the owner's Want to watch movies
// in US theaters now instead, whatever services anyone saved.

// Both statuses mean the owner still follows the title.
export type WatchingStatus = Extract<ProgressStatus, "watching" | "caught_up">;

// The owner's titles in one list. `entries` selects each title's columns and
// the `activity_at` that orders it from the accessible owner `o`. Access and
// the titles come from one statement, so from one snapshot. The viewer always
// reads their own lists; others need an accepted friendship and no block, as
// private feeds do. Otherwise the list is `missing`.
async function ownerTitles<T extends Title>(
  viewer: string,
  username: string,
  entries: string,
  missing: string,
) {
  const { rows } = await db.query<{ owner: Person; titles: T[] }>(
    `WITH owner AS (
      SELECT ${personColumns()}
      FROM profile WHERE username=$2 AND screenr_can_read($1,user_id)
    ), titles AS (${entries})
    SELECT to_jsonb(o) AS owner,
      (SELECT coalesce(jsonb_agg(to_jsonb(t)-'activity_at'
        ORDER BY t.activity_at DESC,lower(t.name),t.id),'[]'::jsonb)
        FROM titles t) AS titles
    FROM owner o`,
    [viewer, username.toLowerCase()],
  );
  if (!rows[0]) throw new AppError(missing, 404);
  return rows[0];
}

// The owner's active Recommend or Want to watch entries.
const actionEntries = (itemType: "recommended" | "want_to_watch") =>
  `SELECT ${titleColumns("t")},f.activity_at
  FROM owner o JOIN feed_item f ON f.owner_id=o.user_id
  JOIN title t ON t.id=f.title_id
  WHERE f.item_type='${itemType}' AND f.active`;

// Adds each title's viewing options and the viewer's access to it. `options`
// reads the viewing options, leaving some titles out, as atHome does.
async function forViewer<T extends Title>(
  viewer: string,
  titles: T[],
  options: (titles: T[]) => Promise<ViewingTitle<T>[]> = withViewingOptions,
) {
  const [services, viewing] = await settleAll([
    serviceSettings(viewer),
    options(titles),
  ]);
  return {
    // Prompts the viewer to save services.
    viewerHasServices: services.serviceIds.length > 0,
    // Whether the viewer's access counts free services, which the page's
    // wording follows.
    countFreeServices: services.countFreeServices,
    titles: withAccess(viewing, services),
  };
}

export async function wantToWatch(
  viewer: string,
  username: string,
  mode?: ListMode,
) {
  const { owner, titles } = await ownerTitles(
    viewer,
    username,
    actionEntries("want_to_watch"),
    "Want to watch not found.",
  );
  // Whether the owner wants to watch anything, including shows and movies
  // not in theaters, or At home, movies only in theaters, so an empty page
  // can say which is the case.
  const hasWantToWatch = titles.length > 0;
  if (mode === "theaters")
    return {
      mode,
      owner,
      hasWantToWatch,
      titles: await inTheaters(titles),
    };
  const listed = await forViewer(viewer, titles, atHome);
  return {
    owner,
    viewerHasServices: listed.viewerHasServices,
    countFreeServices: listed.countFreeServices,
    hasWantToWatch,
    titles: listed.titles,
  };
}

// Each title's `status` tells a Caught up show, which the page marks, from
// a title the owner is watching.
export async function watching(viewer: string, username: string) {
  const { owner, titles } = await ownerTitles<
    Title & { status: WatchingStatus }
  >(
    viewer,
    username,
    `SELECT ${titleColumns("t")},w.status,w.activity_at
    FROM owner o JOIN watch_progress w ON w.owner_id=o.user_id
    JOIN title t ON t.id=w.title_id
    WHERE w.active AND w.status IN ('watching','caught_up')`,
    "Watching not found.",
  );
  const listed = await forViewer(viewer, titles);
  return {
    owner,
    viewerHasServices: listed.viewerHasServices,
    countFreeServices: listed.countFreeServices,
    hasWatching: titles.length > 0,
    titles: listed.titles,
  };
}

export async function recommends(viewer: string, username: string) {
  const { owner, titles } = await ownerTitles(
    viewer,
    username,
    actionEntries("recommended"),
    "Recommends not found.",
  );
  const listed = await forViewer(viewer, titles);
  return {
    owner,
    viewerHasServices: listed.viewerHasServices,
    countFreeServices: listed.countFreeServices,
    hasRecommends: titles.length > 0,
    titles: listed.titles,
  };
}
