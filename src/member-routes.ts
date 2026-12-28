import type { SaveSurface } from "./shared";

// The member screens' paths. The iPhone app reads each screen by its path, and
// member links name it by the same path on screenr.club, where they open the
// app. The screen loader reads requested paths through this parser, the
// website uses it to tell a member link from a page that doesn't exist, and
// every member link is built with memberPath. The app's Destination and
// RoutePattern read the same paths, and both run the cases in
// ios/ScreenrKit/SharedCases/member-routes.json.
type ItemTarget = { item?: string; reply?: string };
// Find a title's tabs. Suggestions is the default, so only the others appear
// in the path.
const searchTabs = ["friends-recommend", "for-you"] as const;
type SearchTab = (typeof searchTabs)[number];
// Find a title's list filters, which the server applies before capping each
// list at 50 titles, so a filtered list still fills
// (docs/title-suggestions.md#implementation). My services narrows both
// lists; the title type and hiding finished titles narrow Friends recommend.
// A read without them lists every title, which installed iPhone builds then
// filter themselves. For you's whole list comes with every read, so the app
// filters it; `past` asks for that many of its past recommendations, newest
// first, and a read without it brings none
// (docs/data-and-access.md#recommendations-in-find-a-title).
export type FindFilters = {
  services?: "mine";
  type?: "movie" | "tv";
  finished?: "hidden";
  past?: number;
};
// Want to watch pages' and Watch together's lists. At home is the default, so
// only In theaters appears in the path, as `mode=theaters`.
export type ListMode = "theaters";
// A profile's other title lists beside Want to watch, each at
// `/people/<username>/<list>` (docs/want-to-watch.md#watching-and-recommends).
const profileLists = ["watching", "recommends"] as const;
export type ProfileList = (typeof profileLists)[number];
// A paged read of the friends feed or a profile
// (docs/title-feed.md#paged-histories): `before` asks for the page of
// entries older than a time, or than `now` for the newest page, with every
// newer entry; `since` asks for every entry at or after the time that a
// paged read's response named. A read with neither reads the newest page.
export type HistoryWindow = { since?: string; before?: string };
// The lists that open title pages with `from`, so a Want to watch save there
// reports where the member found the title (docs/usage-telemetry.md). A
// title page ignores any other value.
const titleOrigins = [
  "friends_recommend",
  "suggestion_recommendation",
  "suggestion",
  "watch_together",
  "for_you",
] as const satisfies readonly SaveSurface[];
type TitleOrigin = (typeof titleOrigins)[number];
export type MemberRoute =
  | ({ kind: "feed" } & ItemTarget & HistoryWindow)
  | ({ kind: "search"; q?: string; tab?: SearchTab } & FindFilters)
  | { kind: "people" }
  | { kind: "invites" }
  | { kind: "account" }
  | { kind: "watch-together"; with: string[]; mode?: ListMode }
  | ({ kind: "title"; id: string; from?: TitleOrigin } & ItemTarget)
  // Someone in a title's cast and crew, by TMDB person ID. A member is a
  // `profile`.
  | { kind: "filmography"; id: string }
  | ({ kind: "profile"; username: string } & HistoryWindow)
  | { kind: "want-to-watch"; username: string; mode?: ListMode }
  | { kind: ProfileList; username: string }
  | { kind: "conversation"; id: string; reply?: string }
  | { kind: "not-found"; path: string };

const pages = ["people", "invites", "account"] as const;
const origin = "http://screenr.local";

/** Parses a member path and its query, such as `/titles/movie/1?item=…`. */
export function parseMemberRoute(path: string): MemberRoute {
  let url: URL;
  try {
    url = new URL(path, origin);
  } catch {
    // A request can name any text, such as `//[`, which no URL parses.
    return { kind: "not-found", path };
  }
  const param = (key: string) => url.searchParams.get(key) || undefined;
  const target = () => ({ item: param("item"), reply: param("reply") });
  const history = () => ({ since: param("since"), before: param("before") });
  const mode = param("mode") === "theaters" ? "theaters" : undefined;
  const type = param("type");
  const past = param("past");
  const from = titleOrigins.find((surface) => surface === param("from"));
  let parts: string[];
  try {
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return { kind: "not-found", path: url.pathname };
  }
  // No stored name or ID holds U+0000, which PostgreSQL text can't, so a
  // segment or value that decodes to it names nothing. The app's parser has
  // no such rule, and the screen it reads for such a path is not found.
  if ([...parts, ...url.searchParams.values()].some((s) => s.includes("\0")))
    return { kind: "not-found", path: url.pathname };
  const [section, ...rest] = parts;
  if (!parts.length) return { kind: "feed", ...target(), ...history() };
  if (!rest.length) {
    // Search trims its query, so whitespace alone names no search.
    if (section === "search")
      return {
        kind: section,
        q: param("q")?.trim() || undefined,
        tab: searchTabs.find((tab) => tab === param("tab")),
        services: param("services") === "mine" ? "mine" : undefined,
        type: type === "movie" || type === "tv" ? type : undefined,
        finished: param("finished") === "hidden" ? "hidden" : undefined,
        past: past && /^[1-9]\d{0,5}$/.test(past) ? Number(past) : undefined,
      };
    if (section === "watch-together")
      return { kind: section, with: url.searchParams.getAll("with"), mode };
    const page = pages.find((name) => name === section);
    if (page) return { kind: page };
  }
  if (section === "titles" && rest.length === 2)
    return { kind: "title", id: rest.join(":"), ...target(), from };
  if (section === "filmography" && rest.length === 1)
    return { kind: section, id: rest[0] };
  if (section === "people" && rest.length === 1)
    return { kind: "profile", username: rest[0], ...history() };
  if (section === "people" && rest.length === 2) {
    if (rest[1] === "want-to-watch")
      return { kind: "want-to-watch", username: rest[0], mode };
    const list = profileLists.find((name) => name === rest[1]);
    if (list) return { kind: list, username: rest[0] };
  }
  if (section === "conversations" && rest.length === 1)
    return { kind: "conversation", id: rest[0], reply: param("reply") };
  return { kind: "not-found", path: url.pathname };
}

/** Returns a route's canonical path, keeping only the parameters it uses. */
export function memberPath(route: MemberRoute): string {
  switch (route.kind) {
    case "feed":
      return withQuery("/", route);
    case "title": {
      const [kind, ...tmdbId] = route.id.split(":");
      return withQuery(`/titles/${segments(kind, tmdbId.join(":"))}`, route);
    }
    case "filmography":
      return `/filmography/${segments(route.id)}`;
    case "search":
      return withQuery("/search", route);
    case "watch-together":
      return withQuery("/watch-together", {
        with: route.with,
        mode: route.mode,
      });
    case "profile":
      return withQuery(`/people/${segments(route.username)}`, {
        since: route.since,
        before: route.before,
      });
    case "want-to-watch":
      return withQuery(`/people/${segments(route.username)}/want-to-watch`, {
        mode: route.mode,
      });
    case "watching":
    case "recommends":
      return `/people/${segments(route.username)}/${route.kind}`;
    case "conversation":
      return withQuery(`/conversations/${segments(route.id)}`, {
        reply: route.reply,
      });
    case "not-found":
      return route.path;
    default:
      return `/${route.kind}`;
  }
}

/**
 * A feed entry's permalink: its title page, or the friends feed for a post
 * without a title, optionally at one of its replies.
 */
export function entryPath(
  entry: { id: string; title_id: string | null },
  reply?: string,
) {
  return memberPath(
    entry.title_id
      ? { kind: "title", id: entry.title_id, item: entry.id, reply }
      : { kind: "feed", item: entry.id, reply },
  );
}

function withQuery(
  path: string,
  {
    item,
    reply,
    from,
    tab,
    q,
    with: usernames = [],
    mode,
    services,
    type,
    finished,
    past,
    since,
    before,
  }: ItemTarget &
    FindFilters &
    HistoryWindow & {
      from?: TitleOrigin;
      tab?: SearchTab;
      q?: string;
      with?: string[];
      mode?: ListMode;
    },
) {
  const query = new URLSearchParams();
  if (item) query.set("item", item);
  if (reply) query.set("reply", reply);
  if (from) query.set("from", from);
  if (tab) query.set("tab", tab);
  if (q) query.set("q", q);
  for (const username of usernames) query.append("with", username);
  if (mode) query.set("mode", mode);
  if (services) query.set("services", services);
  if (type) query.set("type", type);
  if (finished) query.set("finished", finished);
  if (past) query.set("past", String(past));
  if (since) query.set("since", since);
  if (before) query.set("before", before);
  return query.size ? `${path}?${query}` : path;
}

function segments(...parts: string[]) {
  return parts.map(encodeURIComponent).join("/");
}
