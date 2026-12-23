import { mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { db } from "./social-fixture";
import { labelToken } from "./ios-fixtures";
import { jpeg, mention, topTenTitles, type World } from "./ios-fixture-world";
import {
  agentNotifiesAlice,
  aliceHasKey,
  benMentionsAlice,
  benPicksWithAlice,
  changed,
  pushDevice,
  read,
  screen,
  send,
  withHeaders,
  withoutAgreement,
  write,
  type Case,
} from "./ios-fixture-cases";
import type { ActionName } from "../../src/server/actions";

// The iPhone API fixture cases for every action but the screen action, and
// for the errors every action can return
// (docs/testing.md#iphone-api-fixtures).

const { addComment } = await import("../../src/server/comments");
const { updateTopTen } = await import("../../src/server/title-actions");
const { uploadPhoto } = await import("../../src/server/photos");
const { changePick } = await import("../../src/server/picks");
const { addRecommendations } = await import("../../src/server/recommendations");
const { seal } = await import("../../src/server/sealing");
const { keySource } = await import("../../src/server/api-keys");

// Ages Alice's session past the ten minutes since sign-in that account
// deletion and a new API key allow.
async function staleSignIn(world: World) {
  await db.query(
    `UPDATE session SET "createdAt"=now()-interval '11 minutes' WHERE token=$1`,
    [decodeURIComponent(world.tokens.alice).split(".")[0]],
  );
}

// A new key for Alice comes from known bytes, so its fixtures keep one key.
function aliceKeyBytes() {
  mock.method(keySource, "bytes", () =>
    createHash("sha256").update("api-key/alice").digest(),
  );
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

// Alice's own AI agent recommends a title to her. Returns the
// recommendation's ID.
async function agentRecommends(world: World) {
  await addRecommendations(world.users.alice, [
    { title: "movie:105", reason: "Quiet and strange, like Night Crossing." },
  ]);
  const { rows } = await db.query<{ id: string }>(
    "SELECT id::text FROM recommendation WHERE user_id=$1",
    [world.users.alice],
  );
  return rows[0].id;
}

// The screen action's cases are the screens in ios-fixture-screens.ts.
export const actions: Record<
  Exclude<ActionName, "screen">,
  Record<string, Case>
> = {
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
    recommendation: changed(
      read(
        "notifications",
        "alice",
        {},
        'New recommendations from Alice\'s own agent, which has no member to name, so the actor is "Your agent" under her own ID. Builds without the kind read the same fields and show the message.',
      ),
      agentNotifiesAlice,
    ),
    pick: changed(
      read(
        "notifications",
        "alice",
        {},
        "A title Ben saved to watch with Alice, which leads to the title. Builds without the kind read the same fields and show the message.",
      ),
      benPicksWithAlice,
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
    recommendation: {
      ...read(
        "notification",
        "alice",
        {},
        "New recommendations from Alice's own agent say how many wait, and open the For you tab. They have no title, excerpt, thread, or comment.",
      ),
      changesWorld: true,
      request: async (world) => ({
        action: "notification",
        query: { id: await agentNotifiesAlice(world) },
      }),
    },
    pick: {
      ...read(
        "notification",
        "alice",
        {},
        "A title a friend saved to watch with Alice names it as what they did. It has no excerpt, thread, or comment.",
      ),
      changesWorld: true,
      request: async (world) => ({
        action: "notification",
        query: { id: await benPicksWithAlice(world) },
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
    recommendation: write(
      "read-notification",
      "alice",
      async (world) => ({ id: await agentNotifiesAlice(world) }),
      "Selecting new recommendations from Alice's own agent leads to the For you tab.",
    ),
    pick: write(
      "read-notification",
      "alice",
      async (world) => ({ id: await benPicksWithAlice(world) }),
      "Selecting a title a friend saved to watch with Alice leads to the title.",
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
    recommendation: write(
      "push-settings",
      "alice",
      { recommendation: false },
      "Turning pushes of the agent's recommendations off returns every push setting.",
    ),
    pick: write(
      "push-settings",
      "alice",
      { pick: false },
      "Turning pushes of titles friends save to watch together off returns every push setting.",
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
  pick: {
    save: write(
      "pick",
      "alice",
      (world) => ({
        title: "movie:101",
        target: world.users.ben,
        change: "save",
      }),
      "Saving a title to watch with a friend.",
    ),
    remove: write(
      "pick",
      "alice",
      async (world) => {
        await changePick(
          world.users.ben,
          "movie:101",
          world.users.alice,
          "save",
        );
        return {
          title: "movie:101",
          target: world.users.ben,
          change: "remove",
        };
      },
      "Taking a title a friend saved off both people's list.",
    ),
    watched: write(
      "pick",
      "alice",
      async (world) => {
        await changePick(
          world.users.alice,
          "movie:101",
          world.users.ben,
          "save",
        );
        return {
          title: "movie:101",
          target: world.users.ben,
          change: "watched",
          finishedOn: "2026-10-13",
        };
      },
      "Marking a title watched together, which finishes it for the member on the day their phone says.",
    ),
    "not-friend": write(
      "pick",
      "alice",
      (world) => ({
        title: "movie:101",
        target: world.users.fay,
        change: "save",
      }),
      "Only an accepted friend can share a pick.",
      404,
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
  "dismiss-recommendation": {
    default: write(
      "dismiss-recommendation",
      "alice",
      async (world) => ({ id: await agentRecommends(world) }),
      "Dismissing a title that the member's own AI agent recommended.",
    ),
  },
  "recommendation-note": {
    default: write(
      "recommendation-note",
      "alice",
      async (world) => ({
        id: await agentRecommends(world),
        note: "Saving this for the holidays.",
      }),
      "Saving the member's note on a title that their AI agent recommended, which the agent reads.",
    ),
    remove: write(
      "recommendation-note",
      "alice",
      async (world) => ({ id: await agentRecommends(world), note: null }),
      "Removing the member's note on a recommendation.",
    ),
  },
  "open-recommendations": {
    default: write(
      "open-recommendations",
      "alice",
      async (world) => ({ through: await agentRecommends(world) }),
      "Recording that the member opened the For you tab, which showed its recommendations up to `through`, so only later ones are new and the notification of the others is read.",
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
        await staleSignIn(world);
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
  "api-key": {
    default: write(
      "api-key",
      "alice",
      () => {
        aliceKeyBytes();
        return {};
      },
      "Making an API key with a session from a sign-in in the last ten minutes. The answer holds the whole key, which no later read shows, and what Settings shows of it.",
    ),
    "sign-in-again": write(
      "api-key",
      "alice",
      async (world) => {
        await staleSignIn(world);
        return {};
      },
      "A session older than ten minutes must sign in again before making an API key. The refusal's code says so.",
      403,
    ),
  },
  "revoke-api-key": {
    default: changed(
      write(
        "revoke-api-key",
        "alice",
        {},
        "Revoking the API key, which stops working at once.",
      ),
      aliceHasKey,
    ),
  },
};

// Errors every action can return share one shape.
export const errors: Record<string, Case> = {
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
