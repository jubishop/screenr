import { db, friend } from "./social-fixture";
import {
  mention,
  seedDemo,
  topTenTitles,
  type Viewer,
  type World,
} from "./ios-fixture-world";
import {
  aliceHasKey,
  changed,
  read,
  screen,
  send,
  type Case,
} from "./ios-fixture-cases";
import type { MemberRoute } from "../../src/member-routes";

// The iPhone API fixture cases for each screen route, which the screen action
// answers (docs/testing.md#iphone-api-fixtures).

const { readVersion } = await import("../../src/server/screens");
const { memberPath } = await import("../../src/member-routes");
const { changeRelationship } = await import("../../src/server/relationships");
const { updateTitleActivity, updateTopTen, updateWatchStatus } =
  await import("../../src/server/title-actions");
const { addComment, createDiscussionPost, createTitleComment } =
  await import("../../src/server/comments");
const { saveReview } = await import("../../src/server/reviews");
const { setReaction } = await import("../../src/server/reactions");
const { changePick } = await import("../../src/server/picks");
const { updateDisplayName } = await import("../../src/server/profiles");
const { completeSignup } = await import("../../src/server/invitations");
const { saveServices } = await import("../../src/server/streaming-services");
const {
  addRecommendations,
  dismissRecommendation,
  openRecommendations,
  saveRecommendationNote,
  withdrawRecommendation,
} = await import("../../src/server/recommendations");
// Separates writes in time, so their order doesn't rest on a tie.
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 2));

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

// Alice's own AI agent recommends titles to her (docs/for-you.md). Before she
// last opened For you, she dismissed one with a note, her agent withdrew
// another, which she recommends all the same, and she wrote a note on The Long
// Winter, which still waits. She reviewed that one and the one she dismissed,
// each with a mention of Ben. Three more have come since: Night Crossing,
// first in her top 10, Winter Garden, and Signal Fire, which came without a
// reason. Returns the ID of a title's recommendation.
async function agentRecommends(world: World) {
  const { alice, ben } = world.users;
  const ids = new Map<string, string>();
  async function add(title: string, reason?: string) {
    await pause();
    await addRecommendations(alice, [{ title, reason }]);
    const { rows } = await db.query<{ id: string }>(
      "SELECT id::text FROM recommendation WHERE user_id=$1 AND title_id=$2",
      [alice, title],
    );
    ids.set(title, rows[0].id);
    return rows[0].id;
  }
  const orchard = await add("movie:103", "An eerie one for October.");
  const meridian = await add("movie:104");
  const winter = await add(
    "tv:202",
    "You finish slow, snowy mysteries like this one.",
  );
  await saveRecommendationNote(alice, orchard, "Not in the mood for spooky.");
  await dismissRecommendation(alice, orchard);
  await pause();
  await withdrawRecommendation(alice, meridian);
  await saveRecommendationNote(
    alice,
    winter,
    "Two episodes in. So far, so good.",
  );
  await updateTitleActivity(alice, "movie:104", "recommended", true);
  for (const [title, rating, body, spoiler] of [
    ["tv:202", 4, "Ben Ortiz was right: the snow is a character.", true],
    ["movie:103", 2, "One for Ben Ortiz, not for me.", false],
  ] as const)
    await saveReview(alice, title, rating, body, spoiler, [
      mention(body, "Ben Ortiz", ben),
    ]);
  await pause();
  await openRecommendations(alice);
  await add("movie:101", "Ben ranks it first, and so do you. Time to rewatch.");
  await add("movie:105", "Quiet and strange, like Night Crossing.");
  await add("tv:204");
  return (title: string) => ids.get(title)!;
}

// The same after Alice opens For you, writes a note on Winter Garden, and
// dismisses Signal Fire.
async function aliceAnswersHerAgent(world: World) {
  const { alice } = world.users;
  const id = await agentRecommends(world);
  await pause();
  await openRecommendations(alice);
  await saveRecommendationNote(
    alice,
    id("movie:105"),
    "Saving this for the holidays.",
  );
  await dismissRecommendation(alice, id("tv:204"));
}

// A read by the demo circle's reviewer after the circle for Apple's review is
// seeded, which the App Store screenshots show
// (docs/running-screenr.md#app-store-listing).
const demo = (path: string, description: string) =>
  changed(screen("demo_reviewer", path, description), seedDemo);

// A read after Ben posts a discussion, as a poll brings it. Every fixture time
// is the same instant, so his post, whose ID is the first numbered placeholder,
// sorts above the other entries.
const afterBenPosts = (item: Case) =>
  changed(item, async (world) => {
    await createDiscussionPost(
      world.users.ben,
      "Who wants to rewatch the Harbor Lights finale on Sunday?",
      false,
    );
  });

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

// Cam's friends beyond the world's, by their reactions to his rating, in the
// order they react. One has a name too long for a line.
const camsFriends = {
  love: ["Theo Lindqvist", "Sana Malik", "Joan Whitfield"],
  like: ["Marguerite Delacroix", "Owen Park", "Lucía Ferrer"],
  sad: ["Kwame Asante"],
  wow: ["Ines Duarte", "Tom Hale", "Yuki Tanabe"],
  haha: [
    "Bartholomew Featherstonehaugh-Winterbottom",
    "Rosa Quill",
    "Felix Brandt",
    "Amara Obi",
    "Dev Kapoor",
    "Lena Fischer",
    "Hugo Marsh",
    "Mina Sato",
    "Paolo Conti",
    "Sam Achterberg",
    "Kai",
    "Priya",
  ],
} as const;
const usernameOf = (name: string) =>
  name
    .split(" ")[0]
    .normalize("NFD")
    .replace(/[^A-Za-z]/g, "")
    .toLowerCase();

// Adds Cam's further friends straight to the database, each with the ID that
// the fixtures give their username.
async function addCamsFriends(cam: string) {
  const names = Object.values(camsFriends).flat();
  const usernames = names.map(usernameOf);
  await db.query(
    `INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
    SELECT 'user-'||u,u,u||'@example.test',true,now(),now() FROM unnest($1::text[]) u`,
    [usernames],
  );
  await db.query(
    `INSERT INTO profile(user_id,username,display_name)
    SELECT 'user-'||u,u,name FROM unnest($1::text[],$2::text[]) t(u,name)`,
    [usernames, names],
  );
  for (const username of usernames) await friend(cam, `user-${username}`);
}

// One of each of Circle's posts that the world lacks
// (docs/interface-design.md#poster-led-circle-feed--2026-12-30), from the
// newest: Cam's short review of The Long Winter, on which Love and Haha tie;
// Ben's long review of Signal Fire; Cam's review of Glass Meridian, which has
// no poster, and one reaction, from someone with a very long name; Ben's long
// post without a title; Cam's long comment on an episode; and Cam's rating of
// Paper Lanterns, without words, to which 24 people reacted, Alice among them.
async function circlePosts(world: World) {
  const { alice, ben, cam, erin } = world.users;
  await addCamsFriends(cam);
  const rating = await saveReview(cam, "movie:102", 4, null, false);
  await pause();
  await createTitleComment(
    cam,
    "tv:201",
    "The scene on the breakwater is the best thing this show has done. Nobody says a word for four minutes, the foghorn keeps time, and by the end you know exactly who moved the lamp. I went back and watched it again with the sound off, and it still works. Whoever cut this episode deserves a prize and a long holiday.",
    false,
    1,
    2,
  );
  await pause();
  await createDiscussionPost(
    ben,
    "I have been keeping a list of every movie we argued about this year, and it turns out we agree far more than we admit. We all loved the quiet ones. We all gave up on the same two shows in the same week. Nobody finished the documentary about bridges, whatever they told Cam. So here is my idea for January: each of us picks one title the others would never choose, we all watch it to the end, and nobody is allowed to complain until the credits roll. I will go first, and I promise that it is not about bridges. Reply with yours before the weekend, and we can draw names for the order at dinner. The loser cooks, and the winner picks the snacks for the whole month.",
    false,
  );
  await pause();
  const cold = await saveReview(
    cam,
    "movie:104",
    3,
    "Pretty, and a bit cold.",
    false,
  );
  await pause();
  await saveReview(
    ben,
    "tv:204",
    4,
    "Three radio operators sit in a hut at the edge of the world, and for most of an hour nothing answers them. I have never been so tense. The show trusts you to listen: a hum changes pitch, a needle moves, someone puts down a cup, and you know before they do that the voice on the other end has gone. It takes its time with the island too, the wind and the tins of peaches and the one good chair. When the storm comes it has earned it. I did not love the detective, who seems to have come from a louder show, and the last scene explains what the silence had already said. Still, I would follow these three anywhere, and I keep hearing that hum at night.",
    false,
  );
  await pause();
  const review = await saveReview(
    cam,
    "tv:202",
    5,
    "The snow is a character.",
    false,
  );
  for (const [friend, kind] of [
    [ben, "haha"],
    [erin, "love"],
  ] as const)
    await setReaction(friend, review!, null, kind);
  await pause();
  await setReaction(alice, world.ids.alicePost, null, "wow");
  await setReaction("user-bartholomew", cold!, null, "care");
  await setReaction(alice, rating!, null, "haha");
  await setReaction(ben, rating!, null, "love");
  for (const [kind, names] of Object.entries(camsFriends))
    for (const name of names)
      await setReaction(`user-${usernameOf(name)}`, rating!, null, kind);
}

// Copper Coast is in US theaters now, and TMDB lists no way to watch it at
// home. Each of `owners` wants to watch it, so At home on Want to watch pages
// and Watch together leaves it out
// (docs/want-to-watch.md#movies-only-in-theaters).
const theatersOnly = (item: Case, owners: Viewer[]) =>
  changed(item, async (world) => {
    await db.query("UPDATE title SET release=$1 WHERE id='movie:301'", [
      { theatrical: ["2026-10-09"], digital: [] },
    ]);
    for (const owner of owners)
      await updateTitleActivity(
        world.users[owner],
        "movie:301",
        "want_to_watch",
        true,
      );
  });

// Each of `picks` saves a title to watch with a friend, in order
// (docs/watch-together.md#our-picks--2026-12-23). The friend Alice last
// picked is the one her other titles offer.
type Pick = [by: Viewer, title: string, friend: Viewer];
const picked = (item: Case, ...picks: Pick[]) =>
  changed(item, async (world) => {
    for (const [by, title, friend] of picks) {
      await changePick(world.users[by], title, world.users[friend], "save");
      await pause();
    }
  });
// The same once Cam and Hana share one long display name, so only their
// usernames tell them apart.
const pickedNamesakes = (item: Case, ...picks: Pick[]) =>
  changed(picked(item, ...picks), async (world) => {
    for (const friend of [world.users.cam, world.users.hana])
      await updateDisplayName(friend, "Alexandria Montgomery-Fitzgerald");
  });

// A time in a member path, as URLSearchParams writes it, and in the API path
// that names that member path.
const inPath = (time: string) =>
  new URLSearchParams({ t: time }).toString().slice(2);
const inApiPath = (time: string) =>
  new URLSearchParams({ t: inPath(time) }).toString().slice(2);

export const screens: Record<MemberRoute["kind"], Record<string, Case>> = {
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
    incoming: afterBenPosts(
      screen(
        "alice",
        "/",
        "Alice's feed after Ben posts a discussion, as a poll brings it while she reads.",
      ),
    ),
    posts: changed(
      screen(
        "alice",
        "/",
        "Alice's feed after Cam and Ben write short and long reviews, one of a title without a poster, a long post, and a long comment, and rate a title.",
      ),
      circlePosts,
    ),
    joined: afterPatJoins(
      screen(
        "pat",
        "/",
        "Pat's feed after joining through Alice's link: Alice is his friend, so her entries appear.",
      ),
    ),
    pick: picked(
      screen(
        "alice",
        "/",
        "Alice's feed after she saved Night Crossing to watch with Ben and Winter Garden with Cam: each entry names the friends its title is saved with, and other titles offer Cam, the last friend she picked.",
      ),
      ["alice", "movie:101", "ben"],
      ["alice", "movie:105", "cam"],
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
    // For you comes with every read. No path here is one the app sends, so
    // each answers only where a test asks for it, apart from the read that
    // asks for past ones.
    "for-you": changed(
      screen(
        "alice",
        "/search?tab=for-you",
        "Find a title with waiting recommendations from Alice's own AI agent, three of them new since she last opened For you, and two past ones, which the read counts but leaves out.",
      ),
      agentRecommends,
    ),
    "for-you-past": changed(
      screen(
        "alice",
        "/search?finished=hidden&past=20",
        "The same read once Alice opens Past recommendations: one her agent withdrew, and one she dismissed with a note.",
      ),
      agentRecommends,
    ),
    "for-you-answered": changed(
      screen(
        "alice",
        "/search?tab=for-you&past=20",
        "The same read after Alice opens For you, writes a note on Winter Garden, and dismisses Signal Fire: nothing is new, the bell counts one fewer, and three are past.",
      ),
      aliceAnswersHerAgent,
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
      "Account settings with Google connected, Apple not connected, activity email off, saved services, every push kind on, and no API key.",
    ),
    "api-key": changed(
      screen(
        "alice",
        "/account",
        "Account settings with an API key: its start, when it was made, and when it was last used.",
      ),
      aliceHasKey,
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
    "theaters-only": theatersOnly(
      screen(
        "alice",
        "/watch-together?with=hana",
        "Alice and Hana share only Copper Coast, which is in US theaters now with no way to watch it at home, so At home lists nothing and points to In theaters.",
      ),
      ["alice", "hana"],
    ),
    // Glass Meridian's availability check fails, as in the saved world it has
    // not been tried yet.
    picks: {
      ...picked(
        screen(
          "alice",
          "/watch-together?with=ben",
          "Our picks: Harbor Lights, which Ben saved, and The Quiet Orchard, which Alice saved and both also want to watch. Glass Meridian is the one other title they both want to watch.",
        ),
        ["alice", "movie:103", "ben"],
        ["ben", "tv:201", "alice"],
      ),
      failures: ["catalog request failed"],
    },
    "all-picked": {
      ...picked(
        screen(
          "alice",
          "/watch-together?with=ben",
          "Alice and Ben saved both titles they want to watch, so every shared title is in Our picks.",
        ),
        ["alice", "movie:103", "ben"],
        ["ben", "movie:104", "alice"],
      ),
      failures: ["catalog request failed"],
    },
    "theaters-picks": theatersOnly(
      picked(
        screen(
          "alice",
          "/watch-together?with=ben&mode=theaters",
          "In theaters with picks: The Quiet Orchard, which Ben saved, then Copper Coast, which both want to watch, and Glass Meridian, which Alice saved and whose release data could not be loaded.",
        ),
        ["alice", "movie:104", "ben"],
        ["ben", "movie:103", "alice"],
      ),
      ["alice", "ben"],
    ),
    "theaters-all-picked": picked(
      screen(
        "alice",
        "/watch-together?with=ben&mode=theaters",
        "In theaters after Alice saved The Quiet Orchard with Ben, the one movie in theaters they both want to watch.",
      ),
      ["alice", "movie:103", "ben"],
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
    "theaters-only": theatersOnly(
      screen(
        "alice",
        "/people/hana/want-to-watch",
        "Hana's Want to watch page as Alice sees it: her only title, Copper Coast, is in US theaters now with no way to watch it at home, so At home lists nothing and points to In theaters.",
      ),
      ["hana"],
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
      "A movie rated PG-13 with a Rotten Tomatoes page, a trailer, streaming and rental offers, friends who recommend it (with a top 10 rank) and want to watch it, Alice's top 10, a blocked author's reply, and a cast and crew row whose director also plays a part, with one person without a photo and one without a role.",
    ),
    tv: screen(
      "alice",
      "/titles/tv/201",
      "A TV show rated TV-MA with a Rotten Tomatoes page, an edited spoiler review, season and episode labels, spoiler and removed replies, a progress entry, an offer through a reseller, and a cast and crew row with two creators, one of them without a photo, and one of the cast without a role.",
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
    "long-synopsis": changed(
      screen(
        "alice",
        "/titles/movie/103",
        "The same movie with a Rotten Tomatoes page and a synopsis too long for three lines, even in an iPad's wider window.",
      ),
      () =>
        db.query(
          `UPDATE title SET overview=$1,wikidata_id='Q103',rotten_tomatoes_id='m/quiet_orchard',
            rotten_tomatoes_refresh_after=now()+interval '1 day' WHERE id='movie:103'`,
          [
            "An orchard keeper hears the trees whispering the names of everyone who ever left the valley. When her own name joins the list, she has one harvest to learn who is calling and why the oldest tree has stopped. Her brother wants to sell the land, the pickers want their wages, and the surveyor lodging in the loft knows more about the river than any map shows. As the first frost closes the road, the three of them follow the voices row by row, back to a promise their grandmother made and what she buried beneath the oldest tree the winter the river froze.",
          ],
        ),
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
    "pick-offered": picked(
      screen(
        "alice",
        "/titles/movie/105",
        "A movie Alice has saved with no friend, after she saved another with Ben, so it offers Ben.",
      ),
      ["alice", "movie:101", "ben"],
    ),
    "pick-saved": picked(
      screen(
        "alice",
        "/titles/movie/105",
        "A movie Alice saved to watch with Ben.",
      ),
      ["alice", "movie:105", "ben"],
    ),
    "pick-several": picked(
      screen(
        "alice",
        "/titles/movie/105",
        "A movie Alice saved to watch with Ben, then Hana saved with her.",
      ),
      ["alice", "movie:105", "ben"],
      ["hana", "movie:105", "alice"],
    ),
    "pick-namesakes": pickedNamesakes(
      screen(
        "alice",
        "/titles/movie/105",
        "A movie that offers Cam, the last friend Alice picked, who shares a long display name with Hana.",
      ),
      ["alice", "movie:101", "cam"],
    ),
    "pick-namesakes-saved": pickedNamesakes(
      screen(
        "alice",
        "/titles/movie/105",
        "The same movie saved with Cam, whose display name Hana still shares.",
      ),
      ["alice", "movie:105", "cam"],
    ),
    "pick-namesakes-both": pickedNamesakes(
      screen(
        "alice",
        "/titles/movie/105",
        "The same movie saved with Ben, Hana, and Cam, two of whom share a display name.",
      ),
      ["alice", "movie:105", "ben"],
      ["alice", "movie:105", "hana"],
      ["alice", "movie:105", "cam"],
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
  filmography: {
    actor: screen(
      "alice",
      "/filmography/9002",
      "An actor with a long bio, a Known for row, and movies and shows with and without a date, score, poster, or role, one with two parts.",
    ),
    director: screen(
      "alice",
      "/filmography/9001",
      "A director with a short bio, no shows, and a movie she also acts in.",
    ),
    "few-titles": screen(
      "alice",
      "/filmography/9003",
      "An actor without a photo or bio, and with too few titles for a Known for row.",
    ),
    "no-titles": screen(
      "alice",
      "/filmography/9008",
      "Someone without a department whose only credit is as themselves, so no title is left to list.",
    ),
    "not-found": screen(
      "alice",
      "/filmography/9999",
      "A person TMDB does not have.",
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
    incoming: afterBenPosts(
      screen(
        "alice",
        "/people/ben",
        "A friend's profile after he posts a discussion, as a poll brings it while Alice reads.",
      ),
    ),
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
