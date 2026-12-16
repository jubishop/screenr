import {
  test,
  before,
  after,
  beforeEach,
  afterEach,
  mock,
  type TestContext,
} from "node:test";
import assert from "node:assert/strict";
import {
  captureFailures,
  captureLog,
  clientAddress,
  db,
  failureEvents,
  useDatabase,
} from "./social-fixture";
import {
  labelToken,
  saveDatabase,
  verifyFixture,
  verifyNoStaleFixtures,
  type Fixture,
  type PushFixture,
} from "./ios-fixtures";
import { fakeGoogle, serve } from "./identity-providers";
import {
  buildWorld,
  jpeg,
  mention,
  seedDemo,
  startCatalog,
  topTenTitles,
  type Viewer,
  type World,
} from "./ios-fixture-world";
import { catalogClock } from "./catalog-clock";
import type { Action, ActionName } from "../../src/server/actions";
import type { Apns, ApnsPush } from "../../src/server/apns";
import type { MemberRoute } from "../../src/member-routes";
import { reportReasons } from "../../src/shared";

// Checks the iPhone app's API fixtures (docs/testing.md#iphone-api-fixtures)
// against real API responses, or writes them with `npm run fixtures:ios`:
// every screen route and every action, with the optional and edge states the
// app must decode. Each file below names one case.

const { GET, POST } = await import("../../src/app/api/screenr/[action]/route");
const { findAction } = await import("../../src/server/actions");
const { readVersion } = await import("../../src/server/screens");
const { memberPath, parseMemberRoute } =
  await import("../../src/member-routes");
const { changeRelationship } = await import("../../src/server/relationships");
const { updateTitleActivity, updateTopTen, updateWatchStatus } =
  await import("../../src/server/title-actions");
const { addComment, createDiscussionPost, createTitleComment } =
  await import("../../src/server/comments");
const { saveReview } = await import("../../src/server/reviews");
// Separates writes in time, so their order doesn't rest on a tie.
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 2));
const { deliverPushes, queueBadgePush } = await import("../../src/server/push");
const { createAuth } = await import("../../src/server/auth");
const { completeSignup } = await import("../../src/server/invitations");
const { uploadPhoto } = await import("../../src/server/photos");
const { saveServices } = await import("../../src/server/streaming-services");
const { seal } = await import("../../src/server/sealing");
const { transaction } = await import("../../src/server/db");
const { suspend } = await import("../../src/server/suspensions");
const { refillRequestLimits } = await import("../../src/server/request-limits");

type Query = Record<string, string | string[]>;
type Body = Record<string, unknown>;
type ApiRequest = {
  action: string;
  query?: Query;
  headers?: Record<string, string>;
  body?: Body;
  upload?: { contentType: string; bytes: Buffer };
};
type Case = {
  method: "GET" | "POST";
  description: string;
  viewer: Viewer | null;
  status: number;
  request: (world: World) => ApiRequest | Promise<ApiRequest>;
  // A read whose request changes the world, so it starts from the saved
  // world like a write.
  changesWorld?: true;
  // The failure events that answering the request logs, which the case
  // captures and checks.
  failures?: string[];
  // What answering the request prints with console.log, such as an account
  // deletion's journal record, which the case captures and checks.
  logs?: (world: World) => unknown[];
};
type Maybe<T> = T | ((world: World) => T | Promise<T>);
const resolve = <T>(value: Maybe<T>, world: World) =>
  typeof value === "function"
    ? (value as (world: World) => T | Promise<T>)(world)
    : value;

const screen = (
  viewer: Viewer | null,
  path: Maybe<string>,
  description: string,
  status = 200,
): Case => ({
  method: "GET",
  description,
  viewer,
  status,
  request: async (world) => ({
    action: "screen",
    query: { path: await resolve(path, world) },
  }),
});
const read = (
  action: string,
  viewer: Viewer | null,
  query: Maybe<Query>,
  description: string,
  status = 200,
): Case => ({
  method: "GET",
  description,
  viewer,
  status,
  request: async (world) => ({ action, query: await resolve(query, world) }),
});
const write = (
  action: string,
  viewer: Viewer,
  body: Maybe<Body>,
  description: string,
  status = 200,
): Case => ({
  method: "POST",
  description,
  viewer,
  status,
  request: async (world) => ({ action, body: await resolve(body, world) }),
});

// A case whose request also sends these headers.
const withHeaders = (
  item: Case,
  headers: Maybe<Record<string, string>>,
): Case => ({
  ...item,
  request: async (world) => ({
    ...(await item.request(world)),
    headers: await resolve(headers, world),
  }),
});

// A case whose request first changes the world with `change`, so it starts
// from the saved world like a write.
const changed = (
  item: Case,
  change: (world: World) => Promise<unknown>,
): Case => ({
  ...item,
  changesWorld: true,
  request: async (world) => {
    await change(world);
    return item.request(world);
  },
});

// A read after Pat joins through Alice's one-signup link, which makes them
// friends, as the iPhone app's invitation journey ends.
const afterPatJoins = (item: Case): Case => ({
  ...item,
  changesWorld: true,
  request: async (world) => {
    await completeSignup(
      world.users.pat,
      "Pat Morgan",
      "pat",
      world.invitations.spare,
    );
    return item.request(world);
  },
});

// A read after Alice finishes the two movies her friends recommend, Night
// Crossing and Winter Garden, so Find a title's Movies filter has only
// finished titles for her.
const afterAliceFinishesMovies = (item: Case): Case => ({
  ...item,
  changesWorld: true,
  request: async (world) => {
    for (const title of ["movie:101", "movie:105"])
      await updateWatchStatus(
        world.users.alice,
        title,
        "finished",
        "2026-10-02",
      );
    return item.request(world);
  },
});

// A read by the demo circle's reviewer after the circle for Apple's review is
// seeded, which the App Store screenshots show
// (docs/running-screenr.md#app-store-listing).
const demo = (path: string, description: string) =>
  changed(screen("demo_reviewer", path, description), seedDemo);

// Nora and Ben become friends, and Ben posts 51 times, so Nora's feed holds
// more than a page (docs/title-feed.md#paged-histories): the newest page is
// Ben's 50 latest posts, and the page before it his first post and the
// entries he had.
async function longFeed(world: World) {
  await changeRelationship(world.users.nora, world.users.ben, "request");
  await changeRelationship(world.users.ben, world.users.nora, "accept");
  const posts: string[] = [];
  for (let n = 1; n <= 51; n++)
    posts.push(await createDiscussionPost(world.users.ben, `Post ${n}`, false));
  // A second apart and after everything else, so each page is the same.
  await db.query(
    `UPDATE discussion_post p SET created_at=now()+t.n*interval '1 second'
    FROM unnest($1::uuid[]) WITH ORDINALITY t(id,n) WHERE p.id=t.id`,
    [posts],
  );
}

// A time in a member path, as URLSearchParams writes it, and in the API path
// that names that member path.
const inPath = (time: string) =>
  new URLSearchParams({ t: time }).toString().slice(2);
const inApiPath = (time: string) =>
  new URLSearchParams({ t: inPath(time) }).toString().slice(2);

const origin = process.env.BETTER_AUTH_URL!;
async function send(
  world: World,
  viewer: Viewer | null,
  request: ApiRequest,
  method: Case["method"],
) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query ?? {}))
    for (const item of [value].flat()) query.append(name, item);
  const path = `/api/screenr/${request.action}${query.size ? `?${query}` : ""}`;
  // Like the app, a request names its session with a bearer token and sends
  // no cookie or Origin.
  const headers = new Headers(request.headers);
  if (viewer) headers.set("Authorization", `Bearer ${world.tokens[viewer]}`);
  const context = { params: Promise.resolve({ action: request.action }) };
  let response: Response;
  if (method === "GET")
    response = await GET(new Request(origin + path, { headers }), context);
  else {
    headers.set(
      "Content-Type",
      request.upload?.contentType ?? "application/json",
    );
    response = await POST(
      new Request(origin + path, {
        method,
        headers,
        body: request.upload
          ? new Uint8Array(request.upload.bytes)
          : JSON.stringify(request.body ?? {}),
      }),
      context,
    );
  }
  const text = await response.text();
  return {
    path,
    status: response.status,
    etag: response.headers.get("ETag"),
    body: text ? (JSON.parse(text) as unknown) : null,
  };
}

// Ben's new reply on his Night Crossing Recommend mentions Alice. Its
// notification, the newest, is hers alone, so the cases that need it add it
// and the shared world's notifications keep their IDs.
async function benMentionsAlice(world: World) {
  const body = "Alice Park, the last crossing is your kind of ending.";
  await addComment(
    world.users.ben,
    world.ids.benNight,
    body,
    false,
    undefined,
    [mention(body, "Alice Park", world.users.alice)],
  );
  const { rows } = await db.query<{ id: string }>(
    "SELECT max(id)::text AS id FROM notification WHERE recipient_id=$1 AND kind='mention'",
    [world.users.alice],
  );
  return rows[0].id;
}

// Ben answers Alice's post 30 times, so her notifications fill more than a
// page.
async function manyNotifications(world: World) {
  for (let reply = 1; reply <= 30; reply++)
    await addComment(
      world.users.ben,
      world.ids.alicePost,
      `Another pick: number ${reply}.`,
      false,
    );
}

const screens: Record<MemberRoute["kind"], Record<string, Case>> = {
  feed: {
    demo: demo(
      "/",
      "The demo reviewer's feed: the demo friends' recommendations, reviews, watch statuses, and conversation.",
    ),
    default: screen(
      "alice",
      "/",
      "Alice's feed: Recommends with top 10 ranks, Want to watch, progress, an edited spoiler review, TV comments with season and episode labels, spoiler and removed replies, a blocked author's reply shown as unavailable, reactions, a post, and a deleted post that keeps its reply.",
    ),
    empty: screen("nora", "/", "A member with no friends or activity."),
    // Every fixture time is the same instant, so Ben's new post, whose ID is
    // the first numbered placeholder, sorts above the other entries.
    incoming: {
      ...screen(
        "alice",
        "/",
        "Alice's feed after Ben posts a discussion, as a poll brings it while she reads.",
      ),
      changesWorld: true,
      request: async (world) => {
        await createDiscussionPost(
          world.users.ben,
          "Who wants to rewatch the Harbor Lights finale on Sunday?",
          false,
        );
        return { action: "screen", query: { path: "/" } };
      },
    },
    joined: afterPatJoins(
      screen(
        "pat",
        "/",
        "Pat's feed after joining through Alice's link: Alice is his friend, so her entries appear.",
      ),
    ),
    "linked-reply": screen(
      "hana",
      (world) =>
        `/?item=${world.ids.alicePost}&reply=${world.ids.benSuggestion}`,
      "Hana, Alice's friend, follows a link to a reply on Alice's post without a title.",
    ),
    "unavailable-link": screen(
      "nora",
      (world) => `/?item=${world.ids.alicePost}`,
      "A link to an entry the viewer cannot see reports the target unavailable.",
    ),
    page: screen(
      "alice",
      "/?before=now",
      "Alice's feed as a paged read: its newest page holds her whole feed, so it names where the window starts and has nothing older.",
    ),
    "newest-page": {
      ...screen(
        "nora",
        "/?before=now",
        "Nora's newest page after she and Ben become friends and he posts 51 times: 50 entries, with older ones remaining.",
      ),
      changesWorld: true,
      request: async (world) => {
        await longFeed(world);
        return { action: "screen", query: { path: "/?before=now" } };
      },
    },
    "older-page": {
      ...screen(
        "nora",
        "/",
        "Show older on that feed: the window extended by the page before the newest page's start, with nothing older.",
      ),
      changesWorld: true,
      request: async (world) => {
        await longFeed(world);
        const newest = { action: "screen", query: { path: "/?before=now" } };
        const { since } = (await send(world, "nora", newest, "GET")).body as {
          since: string;
        };
        // The newest page's `since` becomes the placeholder instant, which
        // the app then sends back.
        const instant = "2026-10-13T12:00:00.000Z";
        world.placeholders.add(inPath(since), inPath(instant));
        world.placeholders.add(inApiPath(since), inApiPath(instant));
        return {
          action: "screen",
          query: { path: memberPath({ kind: "feed", before: since }) },
        };
      },
    },
    "not-modified": {
      method: "GET",
      description:
        "A refresh that sends the version it holds gets 304 without a body.",
      viewer: "alice",
      status: 304,
      request: async (world) => {
        const request = { action: "screen", query: { path: "/" } };
        const first = await send(world, "alice", request, "GET");
        world.placeholders.add(
          first.etag!,
          readVersion(JSON.stringify(world.placeholders.scrub(first.body))),
        );
        return { ...request, headers: { "If-None-Match": first.etag! } };
      },
    },
  },
  search: {
    demo: demo(
      "/search",
      "Find a title for the demo reviewer, with the demo friends' recommendations.",
    ),
    default: screen(
      "alice",
      "/search",
      "Find a title: suggestions and Friends recommend, with viewing options and saved services.",
    ),
    empty: screen("nora", "/search", "Find a title with no friends' activity."),
    "viewer-statuses": {
      ...screen(
        "cam",
        "/search",
        "Cam's Find a title: his own Want to watch and Caught up on friends' recommendations, free options, unknown availability, a title without a poster, and no saved services.",
      ),
      // The unknown availability's provider request fails.
      failures: ["catalog request failed"],
    },
    "without-free": {
      ...changed(
        screen(
          "cam",
          "/search?services=mine",
          "Cam's Find a title with My services after he turned off Count free services: Paper Lanterns, free on Tubi and Pluto TV, no longer counts, and he has saved no services.",
        ),
        (world) => saveServices(world.users.cam, { countFreeServices: false }),
      ),
      // The unknown availability's provider request fails.
      failures: ["catalog request failed"],
    },
    // The iPhone app sends Find's filters in the path, as the web does.
    "finished-hidden": afterAliceFinishesMovies(
      screen(
        "alice",
        "/search?type=movie&finished=hidden",
        "Find a title with Movies on and finished titles hidden, after Alice finishes both movies her friends recommend: none listed, and how many the read left out.",
      ),
    ),
    "finished-shown": afterAliceFinishesMovies(
      screen(
        "alice",
        "/search?type=movie",
        "The same read with Show finished on: both finished movies.",
      ),
    ),
  },
  people: {
    default: screen(
      "alice",
      "/people",
      "Friends, requests in both directions, a blocked member, and a suggestion with mutual friends.",
    ),
    empty: screen("nora", "/people", "A member with no connections."),
  },
  invites: {
    default: screen(
      "alice",
      "/invites",
      "An invitation link that one friend joined through, and an unused link.",
    ),
    empty: screen("nora", "/invites", "A member with no open invitations."),
  },
  account: {
    default: screen(
      "alice",
      "/account",
      "Account settings with Google connected, Apple not connected, activity email off, saved services, and every push kind on.",
    ),
  },
  "watch-together": {
    default: screen(
      "alice",
      "/watch-together?with=ben",
      "Titles Alice and Ben both want to watch: one on her services, one with unknown availability.",
    ),
    "nothing-shared": screen(
      "alice",
      "/watch-together?with=cam",
      "A friend with no shared Want to watch titles.",
    ),
    "missing-friend": screen(
      "alice",
      "/watch-together",
      "Watch together without a friend.",
      400,
    ),
    theaters: screen(
      "alice",
      "/watch-together?with=ben&mode=theaters",
      "In theaters: the movies Alice and Ben both want to watch, one in US theaters now and one whose release data could not be loaded.",
    ),
    "theaters-nothing-shared": screen(
      "alice",
      "/watch-together?with=cam&mode=theaters",
      "In theaters with a friend who shares no Want to watch movies.",
    ),
    unmatched: {
      ...changed(
        screen(
          "alice",
          "/watch-together?with=ben",
          "Alice and Ben also want to watch Copper Coast, which streams on none of her services.",
        ),
        async (world) => {
          for (const owner of [world.users.alice, world.users.ben])
            await updateTitleActivity(
              owner,
              "movie:301",
              "want_to_watch",
              true,
            );
        },
      ),
      // Glass Meridian's availability check fails, as in the saved world it
      // has not been tried yet.
      failures: ["catalog request failed"],
    },
    "without-free": {
      ...changed(
        screen(
          "alice",
          "/watch-together?with=ben",
          "Alice and Ben also want to watch Paper Lanterns, free on Tubi and Pluto TV, after Alice turned off Count free services: in her view it streams on neither's services.",
        ),
        async (world) => {
          for (const owner of [world.users.alice, world.users.ben])
            await updateTitleActivity(
              owner,
              "movie:102",
              "want_to_watch",
              true,
            );
          await saveServices(world.users.alice, { countFreeServices: false });
        },
      ),
      failures: ["catalog request failed"],
    },
  },
  "want-to-watch": {
    own: screen(
      "alice",
      "/people/alice/want-to-watch",
      "Alice's own Want to watch page: a title with unknown availability, newest, and one on her services.",
    ),
    friend: screen(
      "alice",
      "/people/ben/want-to-watch",
      "Ben's Want to watch page as Alice sees it: her saved services decide, so a title on Netflix, which only she has saved, is ready to watch.",
    ),
    "nothing-to-watch": screen(
      "cam",
      "/people/cam/want-to-watch",
      "Cam's own page: his only Want to watch title is on a service he has not saved, and he has saved none.",
    ),
    coming: changed(
      screen(
        "alice",
        "/people/cam/want-to-watch",
        "Cam's Want to watch page as Alice sees it, with a show that premieres on Hulu ahead and lists no services yet: it is coming to Hulu, which she saved.",
      ),
      async (world) => {
        await db.query("UPDATE title SET release=$1 WHERE id='tv:202'", [
          {
            premiere: "2026-11-04",
            network: "Hulu",
            network_id: 453,
            seasons: [],
          },
        ]);
        await updateTitleActivity(
          world.users.cam,
          "tv:202",
          "want_to_watch",
          true,
        );
      },
    ),
    empty: screen(
      "nora",
      "/people/nora/want-to-watch",
      "A member with no Want to watch titles.",
    ),
    "not-friends": screen(
      "alice",
      "/people/erin/want-to-watch",
      "A member who is not Alice's friend: no page.",
      404,
    ),
    "theaters-own": screen(
      "alice",
      "/people/alice/want-to-watch?mode=theaters",
      "Alice's own page In theaters: a movie in US theaters now and one whose release data could not be loaded.",
    ),
    "theaters-friend": screen(
      "alice",
      "/people/ben/want-to-watch?mode=theaters",
      "Ben's page In theaters as Alice sees it: his movie whose theatrical run ended years ago is left out.",
    ),
    "theaters-nothing": screen(
      "cam",
      "/people/cam/want-to-watch?mode=theaters",
      "Cam's own page In theaters: his only Want to watch movie is not in theaters.",
    ),
    "theaters-empty": screen(
      "nora",
      "/people/nora/want-to-watch?mode=theaters",
      "In theaters for a member with no Want to watch titles.",
    ),
  },
  watching: {
    own: screen(
      "alice",
      "/people/alice/watching",
      "Alice's own Watching page: the show she is watching.",
    ),
    friend: screen(
      "alice",
      "/people/cam/watching",
      "Cam's Watching page as Alice sees it: a show he is watching and one he is caught up on, with her saved services deciding.",
    ),
    empty: screen(
      "nora",
      "/people/nora/watching",
      "A member with no Watching titles or Caught up shows.",
    ),
    "not-friends": screen(
      "alice",
      "/people/erin/watching",
      "A member who is not Alice's friend: no page.",
      404,
    ),
  },
  recommends: {
    own: screen(
      "alice",
      "/people/alice/recommends",
      "Alice's own Recommends page, including her top 10 titles.",
    ),
    friend: screen(
      "alice",
      "/people/ben/recommends",
      "Ben's Recommends page as Alice sees it, with her saved services deciding.",
    ),
    "without-free": changed(
      screen(
        "alice",
        "/people/alice/recommends",
        "Alice's own Recommends page after she turned off Count free services: Paper Lanterns, free on Tubi and Pluto TV, which she hasn't saved, no longer counts.",
      ),
      (world) => saveServices(world.users.alice, { countFreeServices: false }),
    ),
    empty: screen(
      "nora",
      "/people/nora/recommends",
      "A member who recommends nothing.",
    ),
    "not-friends": screen(
      "alice",
      "/people/erin/recommends",
      "A member who is not Alice's friend: no page.",
      404,
    ),
  },
  title: {
    demo: demo(
      "/titles/tv/97546",
      "Ted Lasso for the demo reviewer, who wants to watch it: Priya recommends it, Theo is watching it, and Priya replied to the reviewer.",
    ),
    movie: screen(
      "alice",
      "/titles/movie/101",
      "A movie rated PG-13 with a Rotten Tomatoes page, a trailer, streaming and rental offers, friends who recommend it (with a top 10 rank) and want to watch it, Alice's top 10, and a blocked author's reply.",
    ),
    tv: screen(
      "alice",
      "/titles/tv/201",
      "A TV show rated TV-MA with a Rotten Tomatoes page, an edited spoiler review, season and episode labels, spoiler and removed replies, a progress entry, and an offer through a reseller.",
    ),
    "unknown-availability": screen(
      "alice",
      "/titles/movie/104",
      "A title with no poster or trailer whose availability could not be checked.",
    ),
    "in-theaters": screen(
      "alice",
      "/titles/movie/103",
      "A movie back in US theaters, with its first digital release ahead and a TMDB user score of 73%.",
    ),
    "finished-review": screen(
      "alice",
      "/titles/movie/102",
      "A movie Alice finished on a date, reviewed, and ranks #2 in her top 10, with free options only.",
    ),
    "full-top-ten": {
      ...screen(
        "alice",
        "/titles/movie/105",
        "A movie a friend recommends while Alice's top 10 is full, so adding it asks which title to replace.",
      ),
      changesWorld: true,
      request: async (world) => {
        for (const title of topTenTitles.slice(0, 7))
          await updateTopTen(world.users.alice, title.id, "add");
        return { action: "screen", query: { path: "/titles/movie/105" } };
      },
    },
    // Entries from before entries had kinds keep their discussions as
    // earlier discussions.
    earlier: changed(
      screen(
        "alice",
        "/titles/movie/101",
        "A friend's discussion from before entries had kinds, shown as an earlier discussion with its reply.",
      ),
      (world) =>
        db.query(
          `WITH earlier AS (
            INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type)
            SELECT id,id,owner_id,title_id,'earlier' FROM conversation
            WHERE owner_id=$1 AND title_id='movie:101' RETURNING id)
          INSERT INTO comment(conversation_id,feed_item_id,author_id,body,spoiler)
          SELECT id,id,$1,'Finally saw it on the big screen.',false FROM earlier`,
          [world.users.ben],
        ),
    ),
    // Ben mentions Winter Garden, which he wants to watch, in a post, a
    // spoiler review of Harbor Lights, and a reply on Alice's post, and in
    // a title comment on Winter Garden itself, which shows as an entry with
    // a title mention of Night Crossing, not as a card.
    mentioned: changed(
      screen(
        "alice",
        "/titles/movie/105",
        "Mentioned-in cards for a friend's post, spoiler review, and reply that mention Winter Garden, beside his own comment on it that mentions another title.",
      ),
      async (world) => {
        const ben = world.users.ben;
        const garden = (body: string) => ({
          type: "title",
          start: body.indexOf("Winter Garden"),
          length: "Winter Garden".length,
          titleId: "movie:105",
        });
        const post = "Winter Garden is next on my list.";
        await createDiscussionPost(ben, post, false, [garden(post)]);
        await pause();
        const review =
          "The keeper's twist is better than the one in Winter Garden.";
        await saveReview(ben, "tv:201", 5, review, true, [garden(review)]);
        await pause();
        const reply = "Or Winter Garden, if you want snow.";
        await addComment(ben, world.ids.alicePost, reply, false, undefined, [
          garden(reply),
        ]);
        await pause();
        const comment = "Better than Night Crossing, and that's saying a lot.";
        await createTitleComment(ben, "movie:105", comment, false, null, null, [
          {
            type: "title",
            start: comment.indexOf("Night Crossing"),
            length: "Night Crossing".length,
            titleId: "movie:101",
          },
        ]);
      },
    ),
    "theatrical-release": changed(
      screen(
        "alice",
        "/titles/movie/105",
        "A movie whose next US theatrical release and first digital release are ahead.",
      ),
      () =>
        db.query("UPDATE title SET release=$1 WHERE id='movie:105'", [
          { theatrical: ["2019-12-06", "2026-12-18"], digital: ["2027-02-02"] },
        ]),
    ),
    premiere: changed(
      screen(
        "alice",
        "/titles/tv/204",
        "A show whose premiere on its network is ahead.",
      ),
      () =>
        db.query("UPDATE title SET release=$1 WHERE id='tv:204'", [
          { premiere: "2026-12-01", network: "Hulu", seasons: [] },
        ]),
    ),
    "stale-availability": changed(
      screen(
        "alice",
        "/titles/movie/104",
        "A title whose last availability check is more than a day old, with the next check not yet due.",
      ),
      () =>
        db.query(
          `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
          VALUES('movie:104','US',$1,now()-interval '2 days',now()+interval '1 day')
          ON CONFLICT (title_id,country) DO UPDATE SET availability=excluded.availability,
            fetched_at=excluded.fetched_at,refresh_after=excluded.refresh_after`,
          [
            {
              link: "https://www.themoviedb.org/movie/104-glass-meridian/watch",
              providers: {
                flatrate: [
                  { provider_id: 8, provider_name: "Netflix", logo_path: null },
                ],
              },
            },
          ],
        ),
    ),
    stopped: changed(
      screen("alice", "/titles/tv/202", "A show Alice stopped watching."),
      (world) => updateWatchStatus(world.users.alice, "tv:202", "stopped"),
    ),
    "not-interested": changed(
      screen(
        "alice",
        "/titles/movie/105",
        "A movie Alice marked Not interested, which her friends' entries about it also show as her status.",
      ),
      (world) =>
        updateWatchStatus(world.users.alice, "movie:105", "not_interested"),
    ),
    "linked-reply": screen(
      "hana",
      (world) =>
        `/titles/tv/201?item=${world.ids.aliceEpisode}&reply=${world.ids.benSpoiler}`,
      "Hana, Alice's friend, follows a link to a spoiler reply on Alice's TV comment.",
    ),
    "not-found": screen(
      "alice",
      "/titles/movie/999",
      "A title the catalog does not have.",
      404,
    ),
  },
  profile: {
    demo: demo(
      "/people/demo_maya",
      "Maya's profile for the demo reviewer, her friend: her top 10 and activity.",
    ),
    own: screen(
      "alice",
      "/people/alice",
      "Alice's own profile, with a partial top 10 and her entries.",
    ),
    friend: screen("alice", "/people/ben", "A friend's profile and entries."),
    page: screen(
      "alice",
      "/people/ben?before=now",
      "A friend's profile as a paged read: its newest page holds all of his entries.",
    ),
    "full-top-ten": screen(
      "alice",
      "/people/erin",
      "A member who is not a friend: a full top 10, mutual friends, and no entries.",
    ),
    "empty-top-ten": screen(
      "nora",
      "/people/nora",
      "A profile with an empty top 10.",
    ),
    "pending-request": screen(
      "alice",
      "/people/fay",
      "A member who has asked to be Alice's friend.",
    ),
    "sent-request": screen(
      "alice",
      "/people/gus",
      "A member Alice has asked to be her friend.",
    ),
    joined: afterPatJoins(
      screen(
        "pat",
        "/people/pat",
        "Pat's own profile after joining through Alice's link, with Alice as his friend.",
      ),
    ),
    "not-found": screen(
      "alice",
      "/people/nobody",
      "A username that does not exist.",
      404,
    ),
  },
  conversation: {
    redirect: screen(
      "alice",
      (world) => `/conversations/${world.ids.benNight}`,
      "An old conversation link redirects to the entry on its title page.",
    ),
  },
  "not-found": {
    default: screen(
      "alice",
      "/nothing/here",
      "A path that names no screen.",
      404,
    ),
  },
};

// A Dev build's registration, which uses the sandbox APNs environment.
const pushDevice = {
  action: "register",
  token: "5ce7e1d2a0b94c3f8e6d7a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556",
  environment: "sandbox",
  topic: "com.artisanalsoftware.Screenr.dev",
  build: 42,
};

// Removes a member's agreement to the terms, as for someone who hasn't
// agreed to the current version (docs/data-and-access.md#terms-agreement).
const withoutAgreement = (item: Case, viewer: Viewer): Case => ({
  ...item,
  changesWorld: true,
  request: async (world) => {
    await db.query("DELETE FROM terms_agreement WHERE user_id=$1", [
      world.users[viewer],
    ]);
    return item.request(world);
  },
});

// The screen action's cases are the screens above.
const actions: Record<Exclude<ActionName, "screen">, Record<string, Case>> = {
  "agree-terms": {
    default: withoutAgreement(
      write(
        "agree-terms",
        "pat",
        {},
        "Agreeing to the terms of use and confirming being 18 or older, which a new member does before setup.",
      ),
      "pat",
    ),
  },
  setup: {
    complete: write(
      "setup",
      "pat",
      { name: "Pat Morgan", username: "pat" },
      "Completing the profile after joining.",
    ),
    "with-invitation": withHeaders(
      write(
        "setup",
        "pat",
        { name: "Pat Morgan", username: "pat" },
        "Completing the profile with Alice's invitation, which the app opened.",
      ),
      (world) => ({ "Screenr-Invitation": world.invitations.spare }),
    ),
    "unavailable-invitation": withHeaders(
      write(
        "setup",
        "pat",
        { name: "Pat Morgan", username: "pat" },
        "An invitation that is unknown, expired, revoked, or used up.",
        403,
      ),
      { "Screenr-Invitation": labelToken("invitation/unavailable") },
    ),
    "username-taken": write(
      "setup",
      "pat",
      { name: "Pat Morgan", username: "alice" },
      "A username someone else has.",
      400,
    ),
  },
  "setup-details": {
    default: read(
      "setup-details",
      "pat",
      {},
      "Setup's starting values for Pat: the name his sign-in gave him, no photo, no Google sign-in, and no inviter, since he joined through an invitation without a creator.",
    ),
    "with-invitation": withHeaders(
      read(
        "setup-details",
        "pat",
        {},
        "Setup's starting values with Alice's invitation, which the app opened: setup names her as the inviter.",
      ),
      (world) => ({ "Screenr-Invitation": world.invitations.spare }),
    ),
    google: {
      ...read(
        "setup-details",
        "pat",
        {},
        "Pat signed up with Google, which supplied his photo.",
      ),
      changesWorld: true,
      request: async (world) => {
        await uploadPhoto(world.users.pat, jpeg(3000, 3));
        await db.query(
          `INSERT INTO account(id,"accountId","providerId","userId","createdAt","updatedAt")
          VALUES('fixture-pat-google','fixture-pat-subject','google',$1,now(),now())`,
          [world.users.pat],
        );
        return { action: "setup-details", query: {} };
      },
    },
  },
  search: {
    results: read(
      "search",
      "alice",
      { q: "night" },
      "Search results for a movie and a TV show, with viewing options.",
    ),
    winter: read(
      "search",
      "alice",
      { q: "winter" },
      "Search results for a movie Alice has not saved and a show she is watching.",
    ),
    "short-query": read(
      "search",
      "alice",
      { q: "n" },
      "A query too short to search returns no titles.",
    ),
  },
  "resolve-title": {
    tmdb: read(
      "resolve-title",
      "alice",
      { url: "https://www.themoviedb.org/tv/201-harbor-lights" },
      "A TMDB link shared to the share extension names its title.",
    ),
    imdb: read(
      "resolve-title",
      "alice",
      { url: "https://www.imdb.com/title/tt0000101/?ref_=ext_shr_lnk" },
      "An IMDb link resolves to its title through TMDB.",
    ),
    search: read(
      "resolve-title",
      "alice",
      { url: "https://www.netflix.com/title/80000001", text: "Netflix" },
      "A Netflix link maps to no TMDB title, so the name on its page becomes a search.",
    ),
  },
  // An @ in a composer: Alice's own title comment, post, or review reaches all
  // her friends, and a reply on Ben's entry only those who are his friends
  // too.
  "mention-suggestions": {
    default: read(
      "mention-suggestions",
      "alice",
      { q: "" },
      "Every friend of Alice's, by display name, for her own content.",
    ),
    narrowed: read(
      "mention-suggestions",
      "alice",
      { q: "c" },
      "The friends whose display name has a word, or whose username, starts with the typed text.",
    ),
    reply: read(
      "mention-suggestions",
      "alice",
      (world) => ({ conversation: world.ids.benNight, q: "" }),
      "A reply on Ben's entry suggests only Alice's friends who can read it.",
    ),
    none: read(
      "mention-suggestions",
      "alice",
      { q: "zz" },
      "No friend matches.",
    ),
  },
  // A # in a composer: the titles Alice has interacted with, most recent
  // first.
  "title-mention-suggestions": {
    default: read(
      "title-mention-suggestions",
      "alice",
      { q: "" },
      "The titles Alice has interacted with, most recent interaction first, at most eight.",
    ),
    narrowed: read(
      "title-mention-suggestions",
      "alice",
      { q: "ha" },
      "The titles whose name has a word starting with the typed text.",
    ),
    none: read(
      "title-mention-suggestions",
      "alice",
      { q: "zz" },
      "No title matches.",
    ),
  },
  seasons: {
    default: read(
      "seasons",
      "alice",
      { title: "tv:201" },
      "A TV show's seasons, without specials.",
    ),
  },
  episodes: {
    default: read(
      "episodes",
      "alice",
      { title: "tv:201", season: "1" },
      "A season's episodes.",
    ),
  },
  notifications: {
    default: read(
      "notifications",
      "alice",
      {},
      "Friend request, acceptances, a comment, and a spoiler reply, one of them read.",
    ),
    unread: read(
      "notifications",
      "alice",
      { unread: "true" },
      "Only unread notifications.",
    ),
    "first-page": changed(
      read(
        "notifications",
        "alice",
        {},
        "More notifications than a page holds: the newest 30, with next naming the cursor for the older ones.",
      ),
      manyNotifications,
    ),
    "next-page": {
      ...read(
        "notifications",
        "alice",
        {},
        "The page before the first page's next, sent with its through so newer arrivals stay out.",
      ),
      changesWorld: true,
      request: async (world) => {
        await manyNotifications(world);
        const first = await send(
          world,
          "alice",
          { action: "notifications" },
          "GET",
        );
        const { next, through } = first.body as {
          next: string;
          through: string;
        };
        assert.ok(next);
        return { action: "notifications", query: { before: next, through } };
      },
    },
  },
  notification: {
    comment: read(
      "notification",
      "alice",
      (world) => ({ id: world.ids.commentNotification }),
      "One notification for the push extension: a comment with its excerpt.",
    ),
    spoiler: read(
      "notification",
      "alice",
      (world) => ({ id: world.ids.spoilerNotification }),
      "A spoiler reply has no excerpt.",
    ),
    post: read(
      "notification",
      "alice",
      (world) => ({ id: world.ids.postNotification }),
      "A comment on a post without a title.",
    ),
    "friend-request": read(
      "notification",
      "alice",
      (world) => ({ id: world.ids.friendRequest }),
      "A friend request has no title, excerpt, thread, or comment.",
    ),
    "friend-activity": read(
      "notification",
      "alice",
      (world) => ({ id: world.ids.friendActivityNotification }),
      "A friend's activity names what they did: Ben's spoiler review, which joined his Recommend, has no excerpt.",
    ),
    mention: {
      ...read(
        "notification",
        "alice",
        {},
        "A mention says where the friend mentioned Alice and excerpts the reply, with her current name in it.",
      ),
      changesWorld: true,
      request: async (world) => ({
        action: "notification",
        query: { id: await benMentionsAlice(world) },
      }),
    },
    hidden: read(
      "notification",
      "alice",
      (world) => ({ id: world.ids.othersNotification }),
      "Any notification the viewer cannot see gets this same answer.",
    ),
  },
  "read-notification": {
    default: write(
      "read-notification",
      "alice",
      (world) => ({ id: world.ids.commentNotification }),
      "Selecting a notification returns where it leads.",
    ),
  },
  "read-notifications": {
    default: write(
      "read-notifications",
      "alice",
      (world) => ({ through: world.ids.latestNotification }),
      "Mark all as read through the newest notification shown.",
    ),
  },
  "respond-friend-request": {
    accept: write(
      "respond-friend-request",
      "alice",
      (world) => ({ id: world.ids.friendRequest, action: "accept" }),
      "Accepting a friend request from its notification.",
    ),
  },
  "activity-email": {
    default: write(
      "activity-email",
      "alice",
      { enabled: false },
      "Turning activity email off.",
    ),
  },
  "activity-notifications": {
    on: write(
      "activity-notifications",
      "alice",
      (world) => ({ target: world.users.cam, enabled: true }),
      "Turning on notifications about a friend's activity.",
    ),
    off: write(
      "activity-notifications",
      "alice",
      (world) => ({ target: world.users.ben, enabled: false }),
      "Turning them off.",
    ),
    "not-friend": write(
      "activity-notifications",
      "alice",
      (world) => ({ target: world.users.fay, enabled: true }),
      "Only an accepted friend's activity can notify the member.",
      404,
    ),
  },
  "push-device": {
    register: write(
      "push-device",
      "alice",
      pushDevice,
      "Registering the Dev app's APNs device token for this session.",
    ),
    remove: write(
      "push-device",
      "alice",
      async (world) => {
        const registered = await send(
          world,
          "alice",
          { action: "push-device", body: pushDevice },
          "POST",
        );
        assert.equal(registered.status, 200);
        return { action: "remove", token: pushDevice.token };
      },
      "Removing the app's registered device token.",
    ),
  },
  "push-settings": {
    default: write(
      "push-settings",
      "alice",
      { comment: false },
      "Turning comment pushes off returns every push setting.",
    ),
    mention: write(
      "push-settings",
      "alice",
      { mention: false },
      "Turning mention pushes off returns every push setting.",
    ),
    failed: {
      ...write(
        "push-settings",
        "alice",
        () => {
          // The database fails the save.
          const query = db.query.bind(db) as (...values: unknown[]) => unknown;
          mock.method(db, "query", (...args: unknown[]) =>
            typeof args[0] === "string" &&
            args[0].startsWith("UPDATE profile SET push_")
              ? Promise.reject(new Error("The database is unavailable."))
              : query(...args),
          );
          return { comment: false };
        },
        "A push setting the server could not save, which keeps its value, so the member can try again.",
        500,
      ),
      // The server logs the failed request.
      failures: ["request failed"],
    },
  },
  "streaming-services": {
    default: write(
      "streaming-services",
      "alice",
      { serviceIds: ["service:netflix", "service:hbo-max"] },
      "Saving streaming services.",
    ),
    "without-free": write(
      "streaming-services",
      "alice",
      { countFreeServices: false },
      "Turning off Count free services, which keeps the saved services.",
    ),
  },
  "display-name": {
    default: write(
      "display-name",
      "alice",
      { name: "Alice P." },
      "Changing the display name returns the profile.",
    ),
  },
  profile: {
    default: write(
      "profile",
      "alice",
      { name: "Alice Park", username: "alicep" },
      "Changing the display name and username returns the profile.",
    ),
    "blocked-word": write(
      "profile",
      "alice",
      { name: "Alice Park", username: "alice_gangbang" },
      "A username with a blocked word, which the server refuses in its own words.",
      400,
    ),
  },
  photo: {
    upload: {
      method: "POST",
      description: "Uploading a 512×512 JPEG returns its photo version.",
      viewer: "alice",
      status: 200,
      request: () => ({
        action: "photo",
        upload: { contentType: "image/jpeg", bytes: jpeg(4000, 5) },
      }),
    },
  },
  "remove-photo": {
    default: write("remove-photo", "alice", {}, "Removing the profile photo."),
  },
  "google-photo": {
    default: write(
      "google-photo",
      "alice",
      () => {
        // Google's image server answers with a picture.
        const real = globalThis.fetch;
        mock.method(
          globalThis,
          "fetch",
          (input: string | URL, init?: RequestInit) =>
            new URL(String(input)).hostname === "lh3.googleusercontent.com"
              ? Promise.resolve(new Response(new Uint8Array(jpeg(5000, 6))))
              : real(input, init),
        );
        return {};
      },
      "Using the Google account's picture.",
    ),
  },
  invite: {
    default: write(
      "invite",
      "alice",
      { limit: 3 },
      "Creating an invitation link for three signups.",
    ),
  },
  "revoke-invite": {
    default: write(
      "revoke-invite",
      "alice",
      (world) => ({ id: world.ids.spareInvitation }),
      "Revoking an invitation link.",
    ),
  },
  relationship: {
    request: write(
      "relationship",
      "alice",
      (world) => ({ target: world.users.erin, action: "request" }),
      "Sending a friend request.",
    ),
  },
  activity: {
    recommend: write(
      "activity",
      "alice",
      { title: "movie:105", field: "recommended", value: true },
      "Recommending a title returns the entry.",
    ),
    "want-to-watch": write(
      "activity",
      "alice",
      {
        title: "movie:105",
        field: "want_to_watch",
        value: true,
        surface: "friend_recommendation",
      },
      "Saving a friend's recommendation to Want to watch.",
    ),
    shortcut: write(
      "activity",
      "alice",
      {
        title: "movie:105",
        field: "want_to_watch",
        value: true,
        surface: "shortcut",
      },
      "Saving a title to Want to watch from Siri or the Shortcuts app.",
    ),
    "withdraw-unset": write(
      "activity",
      "alice",
      { title: "movie:105", field: "recommended", value: false },
      "Withdrawing an action that was never set returns no entry.",
    ),
  },
  "watch-status": {
    watching: write(
      "watch-status",
      "alice",
      { title: "movie:103", status: "watching" },
      "Choosing a progress status returns the progress entry.",
    ),
    finished: write(
      "watch-status",
      "alice",
      { title: "tv:202", status: "finished", finishedOn: "2026-10-01" },
      "Finishing a show on a given date.",
    ),
    clear: write(
      "watch-status",
      "alice",
      { title: "tv:202", status: null },
      "Clearing the status returns no entry.",
    ),
    "not-interested": write(
      "watch-status",
      "alice",
      { title: "movie:105", status: "not_interested" },
      "Choosing the private Not interested returns no entry.",
    ),
  },
  "finished-date": {
    default: write(
      "finished-date",
      "alice",
      { title: "movie:102", date: "2026-09-21" },
      "Changing the finished date.",
    ),
  },
  review: {
    default: write(
      "review",
      "alice",
      {
        title: "movie:101",
        rating: 5,
        body: "The ending on the ice is perfect.",
        spoiler: true,
      },
      "Saving a rated spoiler review returns the entry.",
    ),
  },
  "remove-review": {
    default: write(
      "remove-review",
      "alice",
      { title: "movie:102" },
      "Removing a review.",
    ),
  },
  "top-ten": {
    add: write(
      "top-ten",
      "alice",
      { title: "movie:105", change: "add" },
      "Adding a title to the top 10.",
    ),
    "add-replacing": write(
      "top-ten",
      "alice",
      async (world) => {
        for (const title of topTenTitles.slice(0, 7))
          await updateTopTen(world.users.alice, title.id, "add");
        return { title: "movie:105", change: "add", replace: "movie:102" };
      },
      "Adding to a full top 10 names the title it replaces.",
    ),
    move: write(
      "top-ten",
      "alice",
      { title: "tv:201", change: "move", rank: 1 },
      "Moving a title to a new rank.",
    ),
    "move-unlisted": write(
      "top-ten",
      "alice",
      { title: "movie:103", change: "move", rank: 1 },
      "Moving a title that is not in the top 10, such as one removed on another device, is refused.",
      400,
    ),
    remove: write(
      "top-ten",
      "alice",
      { title: "movie:102", change: "remove" },
      "Removing a title from the top 10.",
    ),
  },
  "title-comment": {
    episode: write(
      "title-comment",
      "alice",
      {
        title: "tv:201",
        body: "That keeper twist!",
        spoiler: true,
        season: 2,
        episode: 2,
      },
      "Posting a spoiler comment about an episode returns the entry.",
    ),
  },
  "discussion-post": {
    default: write(
      "discussion-post",
      "alice",
      { body: "Movie night at my place on Friday?", spoiler: false },
      "Posting without a title returns the entry.",
    ),
    "blocked-word": write(
      "discussion-post",
      "alice",
      { body: "Skip the hand job scene in episode two.", spoiler: false },
      "A post with a blocked word, which the server refuses in its own words.",
      400,
    ),
  },
  comment: {
    reply: write(
      "comment",
      "alice",
      (world) => ({
        conversation: world.ids.benNight,
        body: "Adding it to my list.",
        spoiler: false,
        replyTo: world.ids.benAnswer,
      }),
      "Replying to a reply returns the new reply's ID.",
    ),
    mention: write(
      "comment",
      "alice",
      (world) => ({
        conversation: world.ids.benNight,
        body: "Cam Rivera, this one is for you.",
        spoiler: false,
        mentions: [
          { type: "member", start: 0, length: 10, userId: world.users.cam },
        ],
      }),
      "A reply that mentions a friend sends the mention's place and user ID.",
    ),
    "title-mention": write(
      "comment",
      "alice",
      (world) => ({
        conversation: world.ids.benNight,
        body: "Paper Lanterns has the same ending.",
        spoiler: false,
        mentions: [
          { type: "title", start: 0, length: 14, titleId: "movie:102" },
        ],
      }),
      "A reply that mentions a title sends the mention's place and title ID.",
    ),
    "blocked-word": write(
      "comment",
      "alice",
      (world) => ({
        conversation: world.ids.benNight,
        body: "Skip the hand job scene in episode two.",
        spoiler: false,
      }),
      "A comment with a blocked word, which the server refuses in its own words.",
      400,
    ),
  },
  "remove-comment": {
    default: write(
      "remove-comment",
      "alice",
      (world) => ({ id: world.ids.aliceAnswer }),
      "Removing one's own reply.",
    ),
  },
  reaction: {
    default: write(
      "reaction",
      "alice",
      (world) => ({
        item: world.ids.alicePost,
        reply: world.ids.benSuggestion,
        kind: "care",
      }),
      "Reacting to a reply.",
    ),
  },
  report: {
    reply: write(
      "report",
      "alice",
      (world) => ({
        item: world.ids.alicePost,
        reply: world.ids.benSuggestion,
        reason: "spam",
        note: "He posts this link everywhere.",
      }),
      "Reporting a reply with a reason and a note. The reply is then unavailable to the reporter.",
    ),
    review: write(
      "report",
      "alice",
      (world) => ({ item: world.ids.benReview, reason: "harassment" }),
      "Reporting a review without a note. The review then leaves the reporter's feeds.",
    ),
    profile: write(
      "report",
      "alice",
      (world) => ({ person: world.users.erin, reason: "sexual" }),
      "Reporting a profile's display name and photo.",
    ),
    own: write(
      "report",
      "alice",
      (world) => ({ item: world.ids.alicePost, reason: "spam" }),
      "A member can't report their own post, comment, review, or profile.",
      400,
    ),
    "not-reportable": write(
      "report",
      "alice",
      (world) => ({ item: world.ids.benNight, reason: "other" }),
      "Only posts, reviews, comments, and profiles can be reported, not a recommendation or status.",
      400,
    ),
  },
  "delete-account": {
    default: {
      ...write(
        "delete-account",
        "alice",
        {},
        "Deleting the account with a session from a sign-in in the last ten minutes. The token then signs no one in.",
      ),
      logs: (world) => [
        { event: "account deleted", userId: world.users.alice },
      ],
    },
    "stale-sign-in": write(
      "delete-account",
      "alice",
      async (world) => {
        await db.query(
          `UPDATE session SET "createdAt"=now()-interval '11 minutes' WHERE token=$1`,
          [decodeURIComponent(world.tokens.alice).split(".")[0]],
        );
        return {};
      },
      "A session older than ten minutes must sign in again before deleting the account.",
      403,
    ),
    "apple-unavailable": {
      ...write(
        "delete-account",
        "alice",
        async (world) => {
          // Alice's account has Sign in with Apple, and Apple does not confirm
          // revoking its token, so nothing is deleted.
          await db.query(
            `INSERT INTO account(id,"accountId","providerId","userId","refreshToken","createdAt","updatedAt")
            VALUES('fixture-apple-account','fixture-apple-subject','apple',$1,$2,now(),now())`,
            [
              world.users.alice,
              seal(
                "screenr-apple-token",
                JSON.stringify({
                  clientId: "com.artisanalsoftware.Screenr",
                  refreshToken: "fixture-apple-refresh-token",
                }),
              ),
            ],
          );
          const real = globalThis.fetch;
          mock.method(
            globalThis,
            "fetch",
            (input: string | URL, init?: RequestInit) =>
              new URL(String(input)).hostname === "appleid.apple.com"
                ? Promise.resolve(new Response(null, { status: 503 }))
                : real(input, init),
          );
          return {};
        },
        "Apple did not confirm revoking Sign in with Apple, so nothing was deleted, and the member can try again later.",
        503,
      ),
      // The server logs that Apple did not confirm the revocation.
      failures: ["apple revoke failed"],
    },
  },
};

// Errors every action can return share one shape.
const errors: Record<string, Case> = {
  "signed-out": screen(null, "/", "A request without a session.", 401),
  "incomplete-profile": screen(
    "pat",
    "/",
    "A member action before profile setup.",
    403,
  ),
  "terms-required": withoutAgreement(
    screen(
      "alice",
      "/",
      "A member action before agreeing to the current terms, which shows the agreement.",
      403,
    ),
    "alice",
  ),
  "unknown-action": read(
    "unknown",
    "alice",
    {},
    "An action the server does not have.",
    404,
  ),
  "invalid-request": write(
    "comment",
    "alice",
    (world) => ({
      conversation: world.ids.benNight,
      body: " ",
      spoiler: false,
    }),
    "A request that fails validation.",
    400,
  ),
  // docs/data-and-access.md#client-headers
  "update-required": {
    method: "GET",
    description:
      "An app build below the server's minimum, which shows the required-update screen.",
    viewer: "alice",
    status: 426,
    request: () => {
      process.env.SCREENR_IOS_MINIMUM_BUILD = "42";
      return {
        action: "screen",
        query: { path: "/" },
        headers: { "Screenr-Client": "ios/1.0.0/41" },
      };
    },
  },
};

// Better Auth's routes that the app posts to: requesting a code, signing in,
// linking a sign-in method, and signing out, as they succeed, and the errors
// the app shows as the server words them. Each case starts from the saved
// world, with the request limits on and no requests counted yet. `before`
// sends the requests that lead up to the recorded one, through the same auth
// instance; `codes` holds the codes it emailed. A sign-in's `set-auth-token`
// header is recorded with its body.
type AuthPost = (
  path: string,
  body: Body,
  headers?: Record<string, string>,
) => Promise<Response>;
type AuthCase = {
  description: string;
  status: number;
  // The JSON body, or a function of the codes `before` emailed and the
  // Google stand-in, for a body that names them.
  body: Body | ((codes: string[], google: Google) => Body);
  // The member whose session sends the request.
  viewer?: Viewer;
  before?: (post: AuthPost, codes: string[]) => Promise<void>;
  // Undoes what `before` changed beyond the rows each case restores, such as
  // a trigger.
  after?: () => Promise<void>;
  // The lines Better Auth prints while answering, which the case captures
  // and checks.
  printed?: string[];
};
type Google = ReturnType<typeof fakeGoogle>;
const signInCode = { email: "alice@example.test", type: "sign-in" };
// The owner suspends Alice, which ends her sessions
// (docs/data-and-access.md#member-suspension). Each case restores them.
const suspendAlice = () =>
  transaction((client) => suspend(client, world.users.alice));
const requestCodes = async (post: AuthPost, emails: string[], ip?: number) => {
  for (const [index, email] of emails.entries())
    assert.equal(
      (
        await post(
          "email-otp/send-verification-otp",
          { email, type: "sign-in" },
          // A client address per request keeps the per-IP limit out of a
          // per-address case.
          ip === undefined
            ? {}
            : { "X-Forwarded-For": `192.0.2.${ip + index}` },
        )
      ).status,
      200,
    );
};
// The ID token Google gives the app for Alice's linked Google account, or
// for another account with these claims, issued to the app's client.
const googleToken = (google: Google, claims: Record<string, string> = {}) => ({
  provider: "google",
  idToken: {
    token: google.idToken({
      sub: "fixture-google-subject",
      email: "alice@example.test",
      aud: process.env.GOOGLE_CLIENT_ID,
      nonce: "fixture-nonce",
      ...claims,
    }),
    nonce: "fixture-nonce",
  },
});
const authPosts: Record<string, Record<string, AuthCase>> = {
  "email-otp/send-verification-otp": {
    default: {
      description:
        "Requesting a sign-in code. The answer is the same whether or not the address belongs to a member.",
      status: 200,
      body: signInCode,
    },
    "rate-limited": {
      description:
        "A fourth code request for one address within 15 minutes is refused, with Screenr's message.",
      status: 429,
      body: signInCode,
      before: (post) => requestCodes(post, Array(3).fill(signInCode.email), 10),
    },
    "too-many-requests": {
      description:
        "A fourth code request from one client within a minute is refused, with Better Auth's message.",
      status: 429,
      body: signInCode,
      before: (post) =>
        requestCodes(
          post,
          ["ben", "cam", "dana"].map((name) => `${name}@example.test`),
        ),
    },
  },
  "sign-in/email-otp": {
    default: {
      description:
        "Signing in with the emailed code. The new session's token is in set-auth-token, and the user is the member who signed in.",
      status: 200,
      body: (codes) => ({ email: "alice@example.test", otp: codes.at(-1)! }),
      before: (post) => requestCodes(post, [signInCode.email]),
    },
    "invalid-code": {
      description: "A code that does not match the address's code.",
      status: 400,
      body: { email: "alice@example.test", otp: "000000" },
    },
    "too-many-attempts": {
      description:
        "After five wrong codes, even the right code is refused until the member requests a new one.",
      status: 403,
      body: { email: "alice@example.test", otp: "000000" },
      before: async (post, codes) => {
        await requestCodes(post, [signInCode.email]);
        const wrong = codes.at(-1) === "000000" ? "111111" : "000000";
        for (let attempt = 0; attempt < 5; attempt++)
          assert.equal(
            (
              await post("sign-in/email-otp", {
                email: "alice@example.test",
                otp: wrong,
              })
            ).status,
            400,
          );
      },
    },
    suspended: {
      description:
        "The right code for a member the owner suspended, which is refused with Screenr's message, as every sign-in method is.",
      status: 403,
      body: (codes) => ({ email: "alice@example.test", otp: codes.at(-1)! }),
      before: async (post) => {
        await requestCodes(post, [signInCode.email]);
        await suspendAlice();
      },
    },
  },
  "sign-in/social": {
    google: {
      description:
        "Signing in with the ID token Google gave the app. The new session's token is in set-auth-token, and the user is the member who signed in.",
      status: 200,
      body: (_, google) => googleToken(google),
    },
    "invalid-token": {
      description:
        "An ID token the provider did not issue to the app, or that expired.",
      status: 401,
      body: (_, google) => googleToken(google, { aud: "other-client" }),
      printed: ["WARN [Better Auth]: Invalid id token"],
    },
    suspended: {
      description:
        "A Google or Apple sign-in for a member the owner suspended, which is refused with Screenr's message, as every sign-in method is.",
      status: 403,
      body: (_, google) => googleToken(google),
      before: () => suspendAlice(),
    },
  },
  "link-social": {
    google: {
      description:
        "Linking a Google account whose address matches the signed-in member's.",
      status: 200,
      viewer: "ben",
      body: (_, google) =>
        googleToken(google, {
          sub: "fixture-ben-google-subject",
          email: "ben@example.test",
        }),
    },
    "invalid-token": {
      description:
        "An ID token the provider did not issue to the app, which leaves the session as it was.",
      status: 401,
      viewer: "ben",
      body: (_, google) =>
        googleToken(google, {
          sub: "fixture-ben-google-subject",
          email: "ben@example.test",
          aud: "other-client",
        }),
      printed: ["WARN [Better Auth]: Invalid id token"],
    },
    "signed-out": {
      description: "Linking without a session.",
      status: 401,
      body: (_, google) => googleToken(google),
    },
  },
  "sign-out": {
    default: {
      description: "Signing out ends the session on the server.",
      status: 200,
      viewer: "alice",
      body: {},
    },
    failed: {
      description:
        "A sign-out whose session survived, so the member stays signed in and can try again.",
      status: 500,
      viewer: "alice",
      body: {},
      // The session's row survives Better Auth's delete.
      before: async () => {
        await db.query(`CREATE OR REPLACE FUNCTION keep_session() RETURNS trigger
          LANGUAGE plpgsql AS $$BEGIN RETURN NULL; END$$;
          CREATE OR REPLACE TRIGGER keep_session BEFORE DELETE ON session
          FOR EACH ROW EXECUTE FUNCTION keep_session()`);
      },
      after: async () => {
        await db.query(
          "DROP TRIGGER IF EXISTS keep_session ON session; DROP FUNCTION IF EXISTS keep_session()",
        );
      },
      printed: ['{"event":"sign out failed"}'],
    },
  },
};

async function recordAuth(file: string, path: string, item: AuthCase) {
  const codes: string[] = [];
  const auth = createAuth({
    sendCode: async ({ otp }) => {
      codes.push(otp);
    },
  });
  // Like the app, without a cookie or Origin, and with the client address
  // Caddy forwards unless the request names its own.
  const post: AuthPost = (path, body, headers) =>
    auth.handler(
      new Request(`${origin}/api/auth/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...clientAddress,
          ...(item.viewer && {
            Authorization: `Bearer ${world.tokens[item.viewer]}`,
          }),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
  // Google's keys verify the ID tokens a case sends. No request reaches
  // Google.
  const google = fakeGoogle();
  serve(google);
  // The world's own sign-ins used up shared request limits.
  await db.query('TRUNCATE "rateLimit", login_code_request');
  await item.before?.(post, codes);
  const body =
    typeof item.body === "function" ? item.body(codes, google) : item.body;
  const printed = item.printed && captureFailures();
  const response = await post(path, body);
  const text = await response.text();
  assert.equal(response.status, item.status, `${file} responded ${text}`);
  if (printed) assert.deepEqual(printed, item.printed);
  const result = JSON.parse(text) as Body;
  const token = response.headers.get("set-auth-token");
  if (token) assert.ok(result.token, `${file} has no session token`);
  // The emailed code, the Google ID token, and the new session's tokens
  // keep one value in every regeneration.
  const idToken = body.idToken as Body | undefined;
  const fixture: Fixture = world.placeholders.scrub({
    description: item.description,
    viewer: item.viewer ?? null,
    request: {
      method: "POST",
      action: path,
      path: `/api/auth/${path}`,
      body: {
        ...body,
        ...(codes.includes(body.otp as string) && { otp: "123456" }),
        ...(idToken && {
          idToken: { ...idToken, token: "fixture-google-id-token" },
        }),
      },
    },
    response: {
      status: response.status,
      ...(token && { headers: { "set-auth-token": "fixture-session" } }),
      body: token ? { ...result, token: "fixture-session-token" } : result,
    },
  });
  await verifyFixture(file, fixture);
}

const authCases = Object.entries(authPosts).flatMap(([path, variants]) =>
  Object.entries(variants).map(([name, item]): [string, string, AuthCase] => [
    `auth/${path}/${name}.json`,
    path,
    item,
  ]),
);

// Screenr's own Better Auth reads, which the app sends before sign-in:
// whether an invitation link can still be used to join.
type AuthRead = {
  description: string;
  query: (world: World) => Record<string, string>;
};
const unavailableToken = labelToken("invitation/unavailable");
const authReads: Record<string, Record<string, AuthRead>> = {
  invitation: {
    available: {
      description: "An invitation link that can still be used to join.",
      query: (world) => ({ token: world.invitations.spare }),
    },
    unavailable: {
      description:
        "An invitation link that is unknown, expired, revoked, or used up.",
      query: () => ({ token: unavailableToken }),
    },
  },
};

async function recordAuthRead(file: string, path: string, item: AuthRead) {
  const query = item.query(world);
  const url = `/api/auth/${path}?${new URLSearchParams(query)}`;
  // The world's own sign-ins used up shared request limits.
  await db.query('TRUNCATE "rateLimit"');
  // Like the app, without a cookie or Origin, and with the client address
  // Caddy forwards.
  const response = await createAuth().handler(
    new Request(origin + url, { headers: clientAddress }),
  );
  const text = await response.text();
  assert.equal(response.status, 200, `${file} responded ${text}`);
  // The made-up token keeps its value in the path and the query.
  world.placeholders.add(unavailableToken, unavailableToken);
  const fixture: Fixture = world.placeholders.scrub({
    description: item.description,
    viewer: null,
    request: { method: "GET", action: path, path: url, query },
    response: { status: response.status, body: JSON.parse(text) },
  });
  await verifyFixture(file, fixture);
}

const authReadCases = Object.entries(authReads).flatMap(([path, variants]) =>
  Object.entries(variants).map(([name, item]): [string, string, AuthRead] => [
    `auth/${path}/${name}.json`,
    path,
    item,
  ]),
);

// The pushes the worker sends to Alice's iPhone
// (docs/notifications.md#push-delivery): the payload APNs received for one of
// her notifications, which the app's notification extension and delegate
// read, or a badge-only update. Each case registers her device, as the app
// does, and queues the push its notification queued when it arrived.
type PushCase = {
  description: string;
  // The notification the push is about, or null for a badge-only update.
  notification: (world: World) => Promise<string | null>;
};
const pushes: Record<string, PushCase> = {
  "friend-request": {
    description:
      "Fay's friend request, with the category whose actions are Accept and Decline.",
    notification: async (world) => world.ids.friendRequest,
  },
  comment: {
    description:
      "Ben's comment on Alice's TV comment, with the category whose action is Reply, threaded by its entry.",
    notification: async (world) => world.ids.commentNotification,
  },
  spoiler: {
    description:
      "Ben's spoiler reply to Alice's comment, a reply with the same category as a comment.",
    notification: async (world) => world.ids.spoilerNotification,
  },
  "friend-activity": {
    description:
      "Ben's activity, which has no category and no actions, threaded by its entry.",
    notification: async (world) => world.ids.friendActivityNotification,
  },
  mention: {
    description:
      "Ben's mention of Alice in a reply, which has no category and no actions, threaded by its entry.",
    notification: benMentionsAlice,
  },
  "friend-accepted": {
    description:
      "An accepted friend request, which has no category and no actions.",
    notification: async (world) =>
      (
        await db.query<{ id: string }>(
          `SELECT min(id)::text AS id FROM notification
          WHERE recipient_id=$1 AND kind='friend_accepted' AND read_at IS NULL`,
          [world.users.alice],
        )
      ).rows[0].id,
  },
  badge: {
    description:
      "A badge-only update, which carries only the unread count and shows nothing.",
    notification: async () => null,
  },
};

async function recordPush(file: string, item: PushCase) {
  // A case's notification may arrive now, before her device can get a push.
  const notification = await item.notification(world);
  const registered = await send(
    world,
    "alice",
    { action: "push-device", body: pushDevice },
    "POST",
  );
  assert.equal(registered.status, 200);
  if (notification)
    await db.query(
      "INSERT INTO push_job(token,notification_id) VALUES($1,$2)",
      [pushDevice.token, notification],
    );
  else await queueBadgePush(world.users.alice);
  const sent: ApnsPush[] = [];
  const apns = {
    send: async (push: ApnsPush) => {
      sent.push(push);
      return { result: "sent" };
    },
  } as unknown as Apns;
  assert.equal(await deliverPushes(apns), 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].token, pushDevice.token);
  const fixture: PushFixture = world.placeholders.scrub({
    description: item.description,
    payload: sent[0].payload,
  });
  await verifyFixture(file, fixture);
}

const pushCases = Object.entries(pushes).map(
  ([name, item]): [string, PushCase] => [`push/${name}.json`, item],
);

// The actions with fixture cases that the server's action table lets a
// signed-in person use as `allowed` says.
const actionsWhere = (allowed: (action: Action) => boolean) =>
  Object.entries(actions)
    .filter(([action, variants]) =>
      Object.values(variants).some((item) => {
        const declared = findAction(action, item.method);
        return declared && allowed(declared);
      }),
    )
    .map(([action]) => action)
    .sort();

// The actions a signed-in member can use before setting up a profile, as the
// server's action table declares them. The app's fixture API answers every
// other action with errors/incomplete-profile until setup succeeds.
const ruleFile = "rules/before-profile.json";
async function recordRules() {
  assert.ok(findAction("screen", "GET")?.profile);
  await verifyFixture(ruleFile, {
    description:
      "The actions a signed-in member can use before setting up a profile. Every other action answers errors/incomplete-profile.",
    actions: actionsWhere((action) => !action.profile),
  });
}

// The actions a signed-in person can use before agreeing to the current
// terms. The app's fixture API answers every other action with
// errors/terms-required until an agreement succeeds.
const termsRuleFile = "rules/before-terms.json";
async function recordTermsRule() {
  await verifyFixture(termsRuleFile, {
    description:
      "The actions a signed-in person can use before agreeing to the current terms. Every other action answers errors/terms-required.",
    actions: actionsWhere((action) => !action.profile && !action.terms),
  });
}

const cases: [string, Case][] = [
  ...Object.entries(screens).flatMap(([kind, variants]) =>
    Object.entries(variants).map(([name, item]): [string, Case] => [
      `screen/${kind}/${name}.json`,
      {
        ...item,
        // Each screen case covers the route it is filed under.
        request: async (world) => {
          const request = await item.request(world);
          assert.equal(
            parseMemberRoute(String(request.query?.path)).kind,
            kind,
          );
          return request;
        },
      },
    ]),
  ),
  ...Object.entries(actions).flatMap(([action, variants]) =>
    Object.entries(variants).map(([name, item]): [string, Case] => [
      `actions/${action}/${name}.json`,
      {
        ...item,
        request: async (world) => {
          const request = await item.request(world);
          assert.equal(request.action, action);
          const declared = findAction(action, item.method);
          assert.ok(declared);
          // The app names only the fields that the action declares, as the
          // web's type check requires of the web.
          const fields = declared.fields.map((field) =>
            field.replace(/\?$/, ""),
          );
          for (const name of Object.keys(request.query ?? request.body ?? {}))
            assert.ok(fields.includes(name), `${action} reads no ${name}`);
          return request;
        },
      },
    ]),
  ),
  ...Object.entries(errors).map(([name, item]): [string, Case] => [
    `errors/${name}.json`,
    item,
  ]),
];

async function record(file: string, item: Case, world: World) {
  const request = await item.request(world);
  const printed = item.failures && captureFailures();
  const logged = item.logs && captureLog();
  const result = await send(world, item.viewer, request, item.method);
  assert.equal(
    result.status,
    item.status,
    `${file} responded ${JSON.stringify(result.body)}`,
  );
  if (printed) assert.deepEqual(failureEvents(printed), item.failures);
  if (item.logs) assert.deepEqual(logged, item.logs(world));
  const fixture: Fixture = world.placeholders.scrub({
    description: item.description,
    viewer: item.viewer,
    request: {
      method: item.method,
      action: request.action,
      path: result.path,
      ...(item.method === "GET" && { query: request.query ?? {} }),
      ...(request.headers && { headers: request.headers }),
      ...(item.method === "POST" &&
        (request.upload
          ? {
              upload: {
                contentType: request.upload.contentType,
                bytes: request.upload.bytes.length,
              },
            }
          : { body: request.body ?? {} })),
    },
    response: {
      status: result.status,
      ...(result.etag && { etag: result.etag }),
      body: result.body,
    },
  });
  // A body's version is the server's ETag for the fixture body.
  if (result.etag && result.status === 200)
    fixture.response.etag = readVersion(JSON.stringify(fixture.response.body));
  await verifyFixture(file, fixture);
}

let world: World;
let saved: Awaited<ReturnType<typeof saveDatabase>>;
let closeCatalog: () => void;
// Each case that changes the world restores it, so no reset runs between them.
useDatabase({
  reset: false,
  cleanUp: async () => {
    await saved?.remove();
    // Later suites start without this world's members and titles.
    await db.query(
      'TRUNCATE "user", verification, title RESTART IDENTITY CASCADE',
    );
  },
});
before(async () => {
  closeCatalog = await startCatalog();
  world = await buildWorld();
  saved = await saveDatabase();
});
// Each case runs the catalog's deadlines on a clock that only it moves, so
// load that holds a fake reply never times out a request or ends a list's
// refresh budget before the answer its fixture records is stored (#855).
beforeEach((t) => {
  catalogClock(t as TestContext);
});
// Each case is a request of its own, never part of a viewer's burst.
afterEach(() => {
  mock.restoreAll();
  delete process.env.SCREENR_IOS_MINIMUM_BUILD;
  refillRequestLimits();
});
after(() => closeCatalog?.());

// Reads share the world. Each write, and each read that changes the world,
// starts from the saved world, so no case sees another's changes.
const changes = (item: Case) => item.method === "POST" || item.changesWorld;
for (const [file, item] of cases.filter(([, item]) => !changes(item)))
  test(file, () => record(file, item, world));
for (const [file, item] of cases.filter(([, item]) => changes(item)))
  test(file, async () => {
    await saved.restore();
    await record(file, item, world);
  });
for (const [file, path, item] of authCases)
  test(file, async (t) => {
    await saved.restore();
    if (item.after) t.after(item.after);
    await recordAuth(file, path, item);
  });
for (const [file, path, item] of authReadCases)
  test(file, async () => {
    await saved.restore();
    await recordAuthRead(file, path, item);
  });
for (const [file, item] of pushCases)
  test(file, async () => {
    await saved.restore();
    await recordPush(file, item);
  });
test(ruleFile, recordRules);
test(termsRuleFile, recordTermsRule);

// The reasons a member can give for a report, which the app offers in this
// order with these labels.
const reasonsFile = "rules/report-reasons.json";
test(reasonsFile, () =>
  verifyFixture(reasonsFile, {
    description:
      "The reasons a member can give when reporting a post, review, comment, or profile, in the order and with the labels the report form shows.",
    reasons: reportReasons,
  }),
);

// The case tables' types require an entry for each route kind and action.
test("every screen route and action has a fixture case", () => {
  for (const [group, variants] of [
    ...Object.entries(screens),
    ...Object.entries(actions),
  ])
    assert.ok(Object.keys(variants).length, `${group} has no case`);
});

test("every iPhone fixture has a case", () =>
  verifyNoStaleFixtures(
    new Set([
      ...[...cases, ...authCases, ...authReadCases, ...pushCases].map(
        ([file]) => file,
      ),
      ruleFile,
      termsRuleFile,
      reasonsFile,
    ]),
  ));
