import { createHash } from "node:crypto";
import { profileFor } from "./profiles";
import { people } from "./relationships";
import {
  conversations,
  conversationURL,
  feedPage,
  friendActivity,
  linkTarget,
  type FeedWindow,
} from "./feed";
import {
  getTitleAvailability,
  getTitlePage,
  getTitleTrailer,
  newTitle,
} from "./catalog";
import { getFilmography } from "./filmography";
import { limitNewTitle } from "./request-limits";
import { listInvitations } from "./invitations";
import { AppError, db, settleAll } from "./db";
import { watchTogether } from "./watch-together";
import { recommends, wantToWatch, watching } from "./profile-lists";
import { titleSuggestions } from "./title-suggestions";
import { friendsRecommend } from "./friends-recommend";
import { forYou } from "./for-you";
import { serviceSettings, streamingServices } from "./streaming-services";
import { withAccess, withViewingOptions } from "./title-viewing";
import { activityEmail, unreadNotifications } from "./notifications";
import { pushSettings } from "./push";
import { appleConfigured } from "./apple";
import { apiKey } from "./api-keys";
import { googleLinked } from "./photos";
import { logFailure, withRequest } from "./log";
import { watchStatus } from "./title-actions";
import { topTen, topTenRanks } from "./top-ten";
import { mentionCards } from "./mention-cards";
import { pickFriends, titlePicks } from "./picks";
import {
  parseMemberRoute,
  type HistoryWindow,
  type MemberRoute,
} from "../member-routes";
import type { FeedItem, Person, Title, WatchStatus } from "../shared";

export async function loadScreen(userId: string, requestedPath: string) {
  const [content, unread] = await settleAll([
    loadContent(userId, parseMemberRoute(requestedPath)),
    unreadNotifications(userId),
  ]);
  return content.kind === "redirect"
    ? content
    : { ...content, unreadNotifications: unread };
}

// The screen API responds with the screen and the reader's own profile.
export function screenResponse(screen: ScreenData, user: Person) {
  return { ...screen, user };
}

// The screen for a client that doesn't show the private Not interested
// status (showsNotInterested in api-route.ts), which reads it as no status.
// Only the reader's own status can hold it: a title page's `watch` and each
// entry's `viewer_status`. Friends recommend never lists such a title, and
// those clients don't read For you.
export function withoutNotInterested(screen: ScreenData): ScreenData {
  const status = <T extends WatchStatus | null>(value: T) =>
    value === "not_interested" ? null : value;
  const entries = (items: FeedItem[]) =>
    items.map((item) => ({
      ...item,
      viewer_status: status(item.viewer_status),
    }));
  if (screen.kind === "title")
    return {
      ...screen,
      watch: { ...screen.watch, status: status(screen.watch.status) },
      conversations: entries(screen.conversations),
    };
  if (screen.kind === "feed" || screen.kind === "profile")
    return { ...screen, conversations: entries(screen.conversations) };
  return screen;
}

// Successful API reads send this weak ETag of their exact JSON body. It covers
// everything the reader receives, including their own profile, so a reader
// that holds the same version already holds the same body. The member page
// sends its first screen's version, and screen refreshes send back the
// version they hold, so an unchanged screen answers 304 without a body.
export function readVersion(body: string) {
  return `W/"${createHash("sha256").update(body).digest("base64url")}"`;
}

// The member page loads its first screen on the server. A failure shows its
// message in the page instead of an error page, and its status tells the page
// to respond 404 and the browser whether to keep polling. Unexpected failures
// are logged with the route kind, not the path, which can name people or
// search terms. The page load counts as one request for failures logged once.
export function initialScreen(userId: string, requestedPath: string) {
  return withRequest(async () => {
    try {
      return {
        data: await loadScreen(userId, requestedPath),
        error: "",
        status: 200,
      };
    } catch (error) {
      if (error instanceof AppError)
        return { data: null, error: error.message, status: error.status };
      logFailure(
        "page failed",
        { route: parseMemberRoute(requestedPath).kind },
        error,
      );
      return {
        data: null,
        error: "This page could not load. Please try again.",
        status: 500,
      };
    }
  });
}

// The window a feed or profile read names. A read without one, or with a
// time that does not parse, reads the newest page
// (docs/title-feed.md#paged-histories).
function historyWindow({ since, before }: HistoryWindow): FeedWindow {
  const time = (value?: string) => {
    const parsed = value ? new Date(value) : null;
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  };
  if (since) {
    const at = time(since);
    return at ? { since: at } : { before: Infinity };
  }
  return { before: time(before) ?? Infinity };
}

async function loadContent(userId: string, route: MemberRoute) {
  if (route.kind === "feed") {
    // Links to posts without a title open them here, even when the entry is
    // older than the page. Each read adds the window it sent and whether
    // older entries remain.
    const [{ conversations: threads, since, older }, picking] = await settleAll(
      [
        feedPage(userId, historyWindow(route), { item: route.item }),
        pickFriends(userId),
      ],
    );
    return {
      kind: "feed" as const,
      conversations: threads,
      ...linkTarget(threads, route),
      since,
      older,
      pickFriends: picking,
    };
  }
  if (route.kind === "search") {
    // Every Find a title tab loads together, so switching tabs needs no new
    // read, and one availability and release read covers titles on any list.
    // Suggestions and Friends recommend are capped, with the read's filters
    // applied first (docs/title-suggestions.md#implementation), and only
    // listed titles read or refresh viewing options.
    const settings = await serviceSettings(userId);
    const services = route.services === "mine" ? settings : null;
    const hideFinished = route.finished === "hidden";
    const [
      suggestions,
      { titles: recommendations, total, finished },
      { waiting, ...past },
    ] = await settleAll([
      titleSuggestions(userId, services),
      friendsRecommend(userId, { type: route.type, services, hideFinished }),
      forYou(userId, route.past),
    ]);
    const waitingTitles = waiting.map((item) => item.title);
    const listed = new Map(
      (
        await withViewingOptions([
          ...suggestions,
          ...recommendations,
          ...waitingTitles,
        ])
      ).map(({ id, viewing, release, tmdb_score, comingServices }) => [
        id,
        { viewing, release, tmdb_score, comingServices },
      ]),
    );
    const withViewing = <T extends Title>(titles: T[]) =>
      withAccess(
        titles.map((title) => ({ ...title, ...listed.get(title.id)! })),
        settings,
      );
    const waitingAccess = withViewing(waitingTitles);
    return {
      kind: "search" as const,
      suggestions: withViewing(suggestions),
      recommendations: withViewing(recommendations),
      // The viewer's saved services and whether free services count, which
      // decided each title's access.
      ...settings,
      // How many Friends recommend titles pass the read's filters, including
      // those past the cap on `recommendations`.
      recommendationCount: total,
      // How many Friends recommend titles the read left out because the
      // viewer finished them. Only a read that hides them has it; installed
      // iPhone builds read without hiding them and hide them themselves.
      ...(hideFinished && { finishedRecommendations: finished }),
      // For you, the titles that the viewer's own AI agent recommends to
      // them, which no filter leaves out.
      forYou: {
        waiting: waiting.map((item, index) => ({
          ...item,
          title: waitingAccess[index],
        })),
        ...past,
      },
    };
  }
  if (route.kind === "people")
    return { kind: "people" as const, ...(await people(userId)) };
  if (route.kind === "watch-together") {
    const usernames = route.with;
    if (usernames.length !== 1 || !usernames[0])
      throw new AppError("Choose one friend from their profile.");
    return {
      kind: "watch-together" as const,
      ...(await watchTogether(userId, usernames, route.mode)),
    };
  }
  if (route.kind === "invites")
    return {
      kind: "invites" as const,
      invitations: await listInvitations(userId),
    };
  if (route.kind === "account")
    return {
      kind: "account" as const,
      // Where sign-in codes go, including the one that confirms deletion.
      email: (
        await db.query<{ email: string }>(
          'SELECT email FROM "user" WHERE id=$1',
          [userId],
        )
      ).rows[0].email,
      activityEmail: await activityEmail(userId),
      // The iPhone app's per-kind push settings.
      pushSettings: await pushSettings(userId),
      services: streamingServices,
      // The viewer's saved services and whether free services count.
      ...(await serviceSettings(userId)),
      googleEnabled: !!(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ),
      googleConnected: await googleLinked(userId),
      // Sign in with Apple, which only the iPhone app offers and links.
      appleEnabled: appleConfigured(),
      appleConnected: !!(
        await db.query(
          'SELECT 1 FROM account WHERE "userId"=$1 AND "providerId"=$2 LIMIT 1',
          [userId, "apple"],
        )
      ).rowCount,
      // The member's API key's start and dates, or null without one.
      apiKey: await apiKey(userId),
    };
  if (route.kind === "title") {
    const { id } = route;
    // A title never stored spends TMDB quota on each read, so its page takes
    // a token from the reader's limit first; polls of a stored title take
    // none (docs/data-and-access.md#request-limits).
    if (await newTitle(id)) limitNewTitle(userId);
    // Catalog requests run together to fit the client's refresh deadline.
    const stored = getTitlePage(id);
    const [
      {
        title,
        release,
        tmdb_score,
        content_rating,
        rotten_tomatoes_id,
        credits,
      },
      threads,
      trailer,
      availability,
      watch,
      own,
      ranks,
      mentionedIn,
      picks,
      picking,
    ] = await settleAll([
      stored,
      conversations(userId, { title: id }),
      getTitleTrailer(id, stored),
      getTitleAvailability(id, Infinity, stored),
      watchStatus(userId, id),
      topTen(userId),
      topTenRanks(id),
      mentionCards(userId, id),
      titlePicks(userId, id),
      pickFriends(userId),
    ]);
    return {
      kind: "title" as const,
      title,
      trailer,
      availability,
      // The US release status, which Where to watch shows, and the TMDB user
      // score, which goes above the synopsis.
      release,
      tmdb_score,
      // The US content rating, such as PG-13, at the end of the kind-and-year
      // line, or null.
      content_rating,
      // The title's Rotten Tomatoes ID, such as m/fight_club, which the
      // page links to beside the TMDB user score, or null.
      rotten_tomatoes_id,
      // The people in the cast and crew row, in its order, or none.
      credits,
      watch,
      // The viewer's own top 10, for its control and full-list prompt.
      topTen: own,
      conversations: threads,
      // The mentioned-in cards, apart from the entries so that iPhone builds
      // that don't know them never show one as an entry
      // (docs/title-feed.md#mentioned-in-cards).
      mentionedIn,
      friends: friendActivity(userId, threads, ranks),
      ...linkTarget(threads, route),
      // The user IDs of the friends the viewer's picks save the title with,
      // newest pick first, among `pickFriends`.
      picks,
      pickFriends: picking,
    };
  }
  if (route.kind === "filmography")
    return {
      kind: "filmography" as const,
      // A person never stored draws on the same limit as a title.
      ...(await getFilmography(route.id, () => limitNewTitle(userId))),
    };
  if (route.kind === "profile") {
    const profile = await profileFor(userId, route.username);
    // The top 10 is visible to every member who can see the profile; the
    // entries and discussions behind it stay friends-only.
    const [list, page, picking] = await settleAll([
      topTen(profile.user_id),
      profile.can_read
        ? feedPage(userId, historyWindow(route), { owner: profile.user_id })
        : { conversations: [], since: null, older: false },
      pickFriends(userId),
    ]);
    return {
      kind: "profile" as const,
      profile,
      topTen: list,
      conversations: page.conversations,
      since: page.since,
      older: page.older,
      pickFriends: picking,
    };
  }
  if (route.kind === "want-to-watch")
    return {
      kind: "want-to-watch" as const,
      ...(await wantToWatch(userId, route.username, route.mode)),
    };
  if (route.kind === "watching")
    return {
      kind: "watching" as const,
      ...(await watching(userId, route.username)),
    };
  if (route.kind === "recommends")
    return {
      kind: "recommends" as const,
      ...(await recommends(userId, route.username)),
    };
  if (route.kind === "conversation")
    return {
      kind: "redirect" as const,
      url: await conversationURL(userId, route.id, route.reply),
    };
  throw new AppError("Page not found.", 404);
}
export type ScreenData = Awaited<ReturnType<typeof loadScreen>>;
