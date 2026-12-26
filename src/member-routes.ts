import type { SaveSurface } from "./shared";

// Member pages share one catch-all route. The page, the screen loader, and the
// browser shell read requested paths through this parser, so they agree on
// which screen a URL names and which of its query parameters matter, and every
// member link is built with memberPath. Sign-in accepts only these paths as
// return paths. The iPhone app's Destination and RoutePattern read the same
// paths, and all three run the cases in
// ios/ScreenrKit/SharedCases/member-routes.json. The app doesn't read
// `/filmography/<id>` yet, so its cases are only in
// tests/app/member-routes.test.ts.
type ItemTarget = { item?: string; reply?: string };
// Find a title's tabs. Suggestions is the default, so only the others appear
// in the URL.
const searchTabs = ["friends-recommend", "for-you"] as const;
export type SearchTab = (typeof searchTabs)[number];
// Find a title's list filters, which the server applies before capping each
// list at 50 titles, so a filtered list still fills
// (docs/title-suggestions.md#implementation). My services narrows both
// lists; the title type and hiding finished titles narrow Friends recommend.
// A read without them lists every title, which installed iPhone builds then
// filter themselves. For you's whole list comes with every read, so clients
// filter it; `past` asks for that many of its past recommendations, newest
// first, and a read without it brings none
// (docs/data-and-access.md#recommendations-in-find-a-title). The web keeps
// all of these out of its address; see screenPath.
export type FindFilters = {
  services?: "mine";
  type?: "movie" | "tv";
  finished?: "hidden";
  past?: number;
};
// Want to watch pages' and Watch together's lists. At home is the default, so
// only In theaters appears in the URL, as `mode=theaters`.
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
// The web keeps them out of its address; see screenPath.
export type HistoryWindow = { since?: string; before?: string };
// The newest page, which each visit starts from.
export const newestHistory: HistoryWindow = { before: "now" };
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
export type TitleOrigin = (typeof titleOrigins)[number];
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

// Each visit to the web's Find a title starts with these filters: finished
// titles hidden, as the Show finished switch starts off.
export const initialFindFilters: FindFilters = { finished: "hidden" };

/**
 * The path the web reads for the member screen at `path`: Find a title's
 * with `filters`, and the friends feed's or a profile's with `history`, in
 * place of any in the address, a title's without the list that opened it,
 * which doesn't change its screen, and any other screen's own path.
 */
export function screenPath(
  path: string,
  filters: FindFilters,
  history: HistoryWindow = {},
) {
  const route = parseMemberRoute(path);
  if (route.kind === "search")
    return memberPath({
      kind: "search",
      q: route.q,
      tab: route.tab,
      ...filters,
    });
  if (route.kind === "feed" || route.kind === "profile")
    return memberPath({
      ...route,
      since: history.since,
      before: history.before,
    });
  if (route.kind === "title") return memberPath({ ...route, from: undefined });
  return path;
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
  // Safari before 17, a supported browser, has no URLSearchParams size.
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function segments(...parts: string[]) {
  return parts.map(encodeURIComponent).join("/");
}

/**
 * Returns the canonical member path for a requested return path, or undefined
 * unless it is a root-relative path naming a member screen. Rejecting
 * protocol-relative, backslash, control-character, and unknown paths keeps
 * sign-in redirects on Screenr.
 */
export function returnPath(next: unknown): string | undefined {
  if (
    typeof next !== "string" ||
    !next.startsWith("/") ||
    /^\/\/|[\\\u0000-\u001f\u007f]/.test(next)
  )
    return undefined;
  const url = new URL(next, origin);
  if (url.origin !== origin) return undefined;
  const route = parseMemberRoute(url.pathname + url.search);
  return route.kind === "not-found" ? undefined : memberPath(route);
}

/** The sign-in page, returning to a valid member path other than the feed. */
export function loginPath(next?: string) {
  return withReturn("/login", next);
}

/** The setup page, which continues to a valid member path afterward. */
export function setupPath(next?: string) {
  return withReturn("/setup", next);
}

function withReturn(page: string, next?: string) {
  const path = returnPath(next);
  return path && path !== "/"
    ? `${page}?next=${encodeURIComponent(path)}`
    : page;
}

// Screen data that can name its page: a loaded title, person in its cast and
// crew, profile, or profile title list's owner.
type NamedScreen = {
  kind: string;
  title?: { name: string };
  person?: { name: string };
  profile?: { display_name: string };
  owner?: { display_name: string };
};
// Each profile title list, named with its owner.
const listNames = {
  "want-to-watch": "Want to watch",
  watching: "Watching",
  recommends: "Recommends",
};
const pageNames = {
  feed: "Your circle",
  search: "Find a title",
  people: "Friends",
  invites: "Invite friends",
  account: "Account",
  "watch-together": "Watch together",
  conversation: "Conversation",
  "not-found": "Page not found",
};

/**
 * Returns a member page's document title, such as "Find a title · Screenr".
 * Pages about a title or a person use the loaded name, or the route until it
 * loads.
 */
export function memberTitle(route: MemberRoute, data?: NamedScreen | null) {
  let name: string;
  if (route.kind === "title")
    name =
      (data?.kind === "title" && data.title?.name) ||
      (route.id.startsWith("tv:") ? "TV show" : "Movie");
  else if (route.kind === "filmography")
    name =
      (data?.kind === "filmography" && data.person?.name) || "Movies and shows";
  else if (route.kind === "profile")
    name =
      (data?.kind === "profile" && data.profile?.display_name) ||
      `@${route.username}`;
  else if (
    route.kind === "want-to-watch" ||
    route.kind === "watching" ||
    route.kind === "recommends"
  )
    name = `${listNames[route.kind]} · ${
      (data?.kind === route.kind && data.owner?.display_name) ||
      `@${route.username}`
    }`;
  else name = pageNames[route.kind];
  return `${name} · Screenr`;
}
