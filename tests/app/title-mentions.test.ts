import { test } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  setup,
  friend,
  person,
  db,
  cookieFor,
} from "./social-fixture";
import { changeRelationship } from "../../src/server/relationships";
import { updateDisplayName } from "../../src/server/profiles";
import {
  updateTitleActivity,
  updateWatchStatus,
} from "../../src/server/title-actions";
import { removeReview, saveReview } from "../../src/server/reviews";
import {
  addComment,
  createDiscussionPost,
  createTitleComment,
  removeComment,
} from "../../src/server/comments";
import { titleMentionSuggestions } from "../../src/server/mentions";
import { mentionCards } from "../../src/server/mention-cards";
import { reportContent } from "../../src/server/reports";
import { eraseAccounts } from "../../src/server/account-deletion";
import { thread } from "../../src/server/feed";
import { loadScreen } from "../../src/server/screens";
import { transaction } from "../../src/server/db";
import { GET, POST } from "../../src/app/api/screenr/[action]/route";
import {
  editMentions,
  mentionQuery,
  pickMention,
  sentMentions,
  titleMentionMatches,
  type MentionDraft,
} from "../../src/mention-drafts";
import { mentionPlace, type Mention } from "../../src/shared";

// Title mentions with # and the mentioned-in cards on the mentioned title's
// page (docs/title-feed.md#mentions, docs/title-feed.md#mentioned-in-cards).
useDatabase();

// Alice and Ben are friends, and so are Alice and Cam, and Ben and Dee.
// Alice recommends Test Movie (movie:1).
async function world() {
  const base = await setup();
  const { alice, ben, cam } = base;
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release_date) VALUES
      ('movie:2','movie',2,'Harbor Lights','2021-04-02'),
      ('tv:3','tv',3,'Severance','2022-02-18'),
      ('movie:4','movie',4,'Night Shift','2019-01-01'),
      ('movie:5','movie',5,'Paper Lanterns','')
    ON CONFLICT DO NOTHING`,
  );
  const dee = await person("dee");
  await friend(alice, ben);
  await friend(alice, cam);
  await friend(ben, dee);
  await updateDisplayName(alice, "Alice Archer");
  await updateDisplayName(ben, "Ben Ortiz");
  await updateDisplayName(cam, "Cam Rivera");
  await updateDisplayName(dee, "Dee Park");
  return { ...base, dee };
}

// A mention of `titleId`, whose name is at `name` in `body`, as a composer
// sends it.
const at = (body: string, name: string, titleId: string) => ({
  type: "title",
  start: body.indexOf(name),
  length: name.length,
  titleId,
});
const suggested = async (viewer: string, q = "") =>
  (await titleMentionSuggestions(viewer, q)).suggestions.map(
    (title) => title.name,
  );
// The cards `viewer` sees on a title's page, by kind, ID, and wording.
const cards = async (viewer: string, titleId: string) =>
  (await mentionCards(viewer, titleId)).map(
    (card) => `${card.itemType} ${card.id} ${mentionPlace(card)}`,
  );
// What a reader sees of a body: its text and each mention's name and target.
const shown = (body: string | null, mentions: Mention[]) => ({
  body,
  mentions: mentions.map((mention) => ({
    name: body!.slice(mention.start, mention.start + mention.length),
    ...(mention.type === "title"
      ? { titleId: mention.titleId }
      : { userId: mention.userId }),
  })),
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("# suggests the titles the writer interacts with now, most recent first, by words of the name", async () => {
  const { alice, ben } = await world();
  // Every kind of interaction counts: a status, Not interested included, a
  // Recommend, a review, a title comment, and a reply about a title.
  await updateWatchStatus(ben, "tv:3", "watching");
  await tick();
  await updateTitleActivity(ben, "movie:2", "want_to_watch", true);
  await tick();
  await updateWatchStatus(ben, "movie:4", "not_interested");
  await tick();
  assert.deepEqual(await suggested(ben), [
    "Night Shift",
    "Harbor Lights",
    "Severance",
  ]);
  await saveReview(ben, "tv:3", 4, null, false);
  await tick();
  const answer = await addComment(ben, (await world2(alice)).id, "Yes", false);
  assert.deepEqual(await suggested(ben), [
    "Test Movie",
    "Severance",
    "Night Shift",
    "Harbor Lights",
  ]);
  // A name matches by the start of any of its words, in any case.
  assert.deepEqual(await suggested(ben, "SEV"), ["Severance"]);
  assert.deepEqual(await suggested(ben, "shift"), ["Night Shift"]);
  assert.deepEqual(await suggested(ben, "night s"), ["Night Shift"]);
  assert.deepEqual(await suggested(ben, "ight"), []);
  assert.deepEqual(await suggested(ben, "x".repeat(61)), []);
  // Each row has what a suggestion shows.
  assert.deepEqual((await titleMentionSuggestions(ben, "harbor")).suggestions, [
    {
      id: "movie:2",
      kind: "movie",
      name: "Harbor Lights",
      poster_path: null,
      release_date: "2021-04-02",
    },
  ]);
  // Only current interactions count: a cleared status, a removed reply,
  // and a withdrawn review stop counting, and a mention never counts.
  const post = "Night Shift, finally.";
  await createDiscussionPost(ben, post, false, [
    at(post, "Night Shift", "movie:4"),
  ]);
  await updateWatchStatus(ben, "movie:4", null);
  await updateTitleActivity(ben, "movie:2", "want_to_watch", false);
  await removeComment(ben, answer);
  await removeReview(ben, "tv:3");
  assert.deepEqual(await suggested(ben), ["Severance"]);
  await updateWatchStatus(ben, "tv:3", null);
  assert.deepEqual(await suggested(ben), []);
  // A title comment counts until it is removed.
  const comment = await createTitleComment(ben, "movie:5", "Lovely.", false);
  assert.deepEqual(await suggested(ben), ["Paper Lanterns"]);
  await removeComment(ben, comment);
  assert.deepEqual(await suggested(ben), []);
  // The list holds at most eight.
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name)
    SELECT 'movie:'||n,'movie',n,'Pick '||n FROM generate_series(10,19) n`,
  );
  for (let n = 10; n < 20; n++)
    await updateWatchStatus(ben, `movie:${n}`, "not_interested");
  assert.equal((await suggested(ben)).length, 8);
  assert.equal((await suggested(ben, "pick"))[0], "Pick 19");
});

// Alice's Recommend of Test Movie, which her friends can reply to.
async function world2(alice: string) {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id::text FROM feed_item WHERE owner_id=$1 AND item_type='recommended'",
    [alice],
  );
  return rows[0];
}

test("saving keeps a title mention only for a title the writer interacted with, under the title's name", async () => {
  const { alice, ben, dee } = await world();
  await updateWatchStatus(ben, "tv:3", "watching");
  // The composer's text for the mention gives way to the title's name, and
  // a title Ben never interacted with stays plain text.
  const body = "Watch #sev, not Harbor Lights, with Dee Park";
  const post = await createDiscussionPost(ben, body, false, [
    { ...at(body, "#sev", "tv:3") },
    at(body, "Harbor Lights", "movie:2"),
    {
      type: "member",
      start: body.indexOf("Dee Park"),
      length: 8,
      userId: dee,
    },
  ]);
  const read = await thread(alice, post);
  assert.deepEqual(shown(read.conversation.body, read.conversation.mentions), {
    body: "Watch Severance, not Harbor Lights, with Dee Park",
    mentions: [
      { name: "Severance", titleId: "tv:3" },
      { name: "Dee Park", userId: dee },
    ],
  });
  // Reads show the title's current name, and a block hides only the
  // friend's mention.
  await db.query("UPDATE title SET name='Severance (US)' WHERE id='tv:3'");
  await changeRelationship(alice, dee, "block");
  const renamed = await thread(alice, post);
  assert.deepEqual(
    shown(renamed.conversation.body, renamed.conversation.mentions),
    {
      body: "Watch Severance (US), not Harbor Lights, with Dee Park",
      mentions: [{ name: "Severance (US)", titleId: "tv:3" }],
    },
  );
  // A mention needs its title, and none may overlap another.
  for (const mentions of [
    [{ type: "title", start: 0, length: 5 }],
    [{ type: "title", start: 0, length: 5, titleId: 3 }],
    [{ type: "show", start: 0, length: 5, titleId: "tv:3" }],
    [
      { type: "title", start: 0, length: 5, titleId: "tv:3" },
      { type: "member", start: 3, length: 4, userId: alice },
    ],
  ])
    await assert.rejects(
      createDiscussionPost(ben, body, false, mentions),
      /Invalid mentions\./,
    );
});

test("the comment action saves the title mentions the composer sends", async () => {
  const { alice, ben } = await world();
  await updateWatchStatus(ben, "tv:3", "watching");
  const conversation = (await world2(alice)).id;
  const body = "Severance has this energy.";
  const response = await POST(
    new Request("http://localhost:3000/api/screenr/comment", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: await cookieFor(ben),
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        conversation,
        body,
        spoiler: false,
        mentions: [at(body, "Severance", "tv:3")],
      }),
    }),
    { params: Promise.resolve({ action: "comment" }) },
  );
  assert.equal(response.status, 200);
  const read = await thread(alice, conversation);
  assert.deepEqual(
    read.comments.map((comment) => shown(comment.body, comment.mentions)),
    [{ body, mentions: [{ name: "Severance", titleId: "tv:3" }] }],
  );
  const suggestions = await GET(
    new Request(
      "http://localhost:3000/api/screenr/title-mention-suggestions?q=sev",
      { headers: { Cookie: await cookieFor(ben) } },
    ),
    { params: Promise.resolve({ action: "title-mention-suggestions" }) },
  );
  assert.equal(suggestions.status, 200);
  assert.deepEqual(
    (
      (await suggestions.json()) as { suggestions: { id: string }[] }
    ).suggestions.map((title) => title.id),
    ["tv:3"],
  );
});

test("a title page shows a card for each post, comment, reply, and review elsewhere that mentions it, to whoever can read it", async () => {
  const { alice, ben, cam, dee, outsider } = await world();
  for (const title of ["tv:3", "movie:2"])
    await updateWatchStatus(ben, title, "watching");
  const recommend = (await world2(alice)).id;
  const alicePost = await createDiscussionPost(alice, "Weekend picks?", false);
  const mentioning = (body: string) => [at(body, "Severance", "tv:3")];
  const write = async <T>(work: Promise<T>) => {
    const id = await work;
    await tick();
    return id;
  };
  const postText = "Severance is back.";
  const post = await write(
    createDiscussionPost(ben, postText, false, mentioning(postText)),
  );
  const commentText = "Like Severance, but by the sea.";
  const comment = await write(
    createTitleComment(
      ben,
      "movie:2",
      commentText,
      false,
      null,
      null,
      mentioning(commentText),
    ),
  );
  const reviewText = "Better than Severance.";
  const review = await write(
    saveReview(ben, "movie:2", 4, reviewText, false, mentioning(reviewText)),
  );
  const replyText = "Severance, if you haven't.";
  const reply = await write(
    addComment(
      ben,
      recommend,
      replyText,
      false,
      undefined,
      mentioning(replyText),
    ),
  );
  const postReply = await write(
    addComment(
      ben,
      alicePost,
      replyText,
      false,
      undefined,
      mentioning(replyText),
    ),
  );
  // An item about the title itself is already on its page.
  const own = "Severance, season two.";
  await createTitleComment(
    ben,
    "tv:3",
    own,
    false,
    null,
    null,
    mentioning(own),
  );
  const all = [
    `reply ${postReply} in a reply to a post`,
    `reply ${reply} in a reply about Test Movie`,
    `review ${review} in a review of Harbor Lights`,
    `comment ${comment} in a comment on Harbor Lights`,
    `post ${post} in a post`,
  ];
  // Alice and Ben read every item; Ben writes them.
  assert.deepEqual(await cards(alice, "tv:3"), all);
  assert.deepEqual(await cards(ben, "tv:3"), all);
  // Dee is Ben's friend but not Alice's, so she can't read the replies on
  // Alice's entries. Cam is Alice's friend but not Ben's, and title pages
  // show only her friends' writing.
  assert.deepEqual(await cards(dee, "tv:3"), all.slice(2));
  assert.deepEqual(await cards(cam, "tv:3"), []);
  assert.deepEqual(await cards(outsider, "tv:3"), []);
  // A card has its writer, where it lives, an excerpt with mentions as
  // names, and when the title was mentioned.
  const [first] = await mentionCards(alice, "tv:3");
  const written = (
    await db.query<{ created_at: Date }>(
      "SELECT created_at FROM comment WHERE id=$1",
      [postReply],
    )
  ).rows[0].created_at;
  assert.deepEqual(first, {
    id: postReply,
    itemType: "reply",
    entryId: alicePost,
    titleId: null,
    titleName: null,
    authorId: ben,
    username: "ben",
    displayName: "Ben Ortiz",
    photo: null,
    excerpt: replyText,
    spoiler: false,
    mentionedAt: written.toISOString(),
  });
  // The title screen sends the cards apart from its entries.
  const screen = await loadScreen(alice, "/titles/tv/3");
  assert.ok(screen.kind === "title");
  assert.deepEqual(
    screen.mentionedIn.map((card) => card.id),
    [postReply, reply, review, comment, post],
  );
  assert.ok(
    !screen.conversations.some((item) =>
      [post, comment, review].includes(item.id),
    ),
  );
});

test("cards follow unfriending, blocks, reports, spoilers, and removal", async () => {
  const { alice, ben } = await world();
  await updateWatchStatus(ben, "tv:3", "watching");
  const mentioning = (body: string) => [at(body, "Severance", "tv:3")];
  const postText = "Severance is back.";
  const post = await createDiscussionPost(
    ben,
    postText,
    false,
    mentioning(postText),
  );
  const comment = await createTitleComment(ben, "movie:2", "Sea air.", true);
  const replyText = "Severance did this better.";
  const reply = await addComment(
    ben,
    comment,
    replyText,
    false,
    undefined,
    mentioning(replyText),
  );
  // A reply takes its entry's spoiler flag.
  assert.deepEqual(
    (await mentionCards(alice, "tv:3")).map((card) => [card.id, card.spoiler]),
    [
      [reply, true],
      [post, false],
    ],
  );
  // Unfriending or blocking hides every card, and becoming friends again
  // brings them back.
  await changeRelationship(alice, ben, "remove");
  assert.deepEqual(await cards(alice, "tv:3"), []);
  await friend(alice, ben);
  assert.equal((await cards(alice, "tv:3")).length, 2);
  await changeRelationship(alice, ben, "block");
  assert.deepEqual(await cards(alice, "tv:3"), []);
  await changeRelationship(alice, ben, "unblock");
  await friend(alice, ben);
  // Reporting the original, or the entry a reply is on, hides its card
  // from the reporter.
  await reportContent(alice, { item: post, reason: "spam" });
  await reportContent(alice, { item: comment, reason: "spam" });
  assert.deepEqual(await cards(alice, "tv:3"), []);
  assert.equal((await cards(ben, "tv:3")).length, 2);
  await db.query("DELETE FROM content_report");
  await reportContent(alice, { item: comment, reply, reason: "other" });
  assert.deepEqual(await cards(alice, "tv:3"), [`post ${post} in a post`]);
  await db.query("DELETE FROM content_report");
  // A reply on a status held in a card with a spoiler-flagged review takes
  // the review's flag.
  await updateWatchStatus(ben, "movie:4", "watching");
  const progress = (
    await db.query<{ id: string }>(
      "SELECT id::text FROM watch_progress WHERE owner_id=$1 AND title_id='movie:4'",
      [ben],
    )
  ).rows[0].id;
  await addComment(alice, progress, "Nice", false);
  await saveReview(ben, "movie:4", 2, "The twist.", true);
  const carded = await addComment(
    ben,
    progress,
    replyText,
    false,
    undefined,
    mentioning(replyText),
  );
  assert.equal(
    (await mentionCards(alice, "tv:3")).find((card) => card.id === carded)
      ?.spoiler,
    true,
  );
  // Removing the original removes its card.
  await removeComment(ben, post);
  await removeComment(ben, reply);
  await removeComment(ben, carded);
  assert.deepEqual(await cards(alice, "tv:3"), []);
});

test("a review's card keeps its time while the review mentions the title, and leaves when it stops", async () => {
  const { alice, ben } = await world();
  for (const title of ["tv:3", "movie:4"])
    await updateWatchStatus(ben, title, "watching");
  const first = "Better than Severance.";
  await saveReview(ben, "movie:2", 4, first, false, [
    at(first, "Severance", "tv:3"),
  ]);
  const [card] = await mentionCards(alice, "tv:3");
  await tick();
  // An edit that still mentions Severance keeps the card's time; the title
  // it newly mentions takes the edit's time.
  const second = "Night Shift and Severance, both better.";
  await saveReview(ben, "movie:2", 3, second, false, [
    at(second, "Night Shift", "movie:4"),
    at(second, "Severance", "tv:3"),
  ]);
  const [kept] = await mentionCards(alice, "tv:3");
  assert.equal(kept.mentionedAt, card.mentionedAt);
  assert.equal(kept.excerpt, second);
  const [added] = await mentionCards(alice, "movie:4");
  const edited = (
    await db.query<{ activity_at: Date }>(
      "SELECT activity_at FROM review WHERE owner_id=$1 AND title_id='movie:2'",
      [ben],
    )
  ).rows[0].activity_at;
  assert.equal(added.mentionedAt, edited.toISOString());
  assert.ok(added.mentionedAt > card.mentionedAt);
  // An edit that drops Severance takes its card away, and withdrawing the
  // review takes the other.
  const third = "Night Shift is better.";
  await saveReview(ben, "movie:2", 3, third, false, [
    at(third, "Night Shift", "movie:4"),
  ]);
  assert.deepEqual(await cards(alice, "tv:3"), []);
  assert.equal((await cards(alice, "movie:4")).length, 1);
  await removeReview(ben, "movie:2");
  assert.deepEqual(await cards(alice, "movie:4"), []);
});

test("an excerpt shows mentions as names and is cut at a word", async () => {
  const { alice, ben, cam } = await world();
  await updateWatchStatus(ben, "tv:3", "watching");
  const body = `Alice Archer, ${"Severance is the best show on television. ".repeat(5)}`;
  await createDiscussionPost(ben, body, false, [
    { type: "member", start: 0, length: 12, userId: alice },
    at(body, "Severance", "tv:3"),
  ]);
  await updateDisplayName(alice, "Alice A.");
  const [card] = await mentionCards(alice, "tv:3");
  const shownText = `Alice A., ${"Severance is the best show on television. ".repeat(5).trim()}`;
  const kept = card.excerpt.slice(0, -1);
  assert.ok(card.excerpt.endsWith("…"));
  assert.ok([...card.excerpt].length <= 160);
  assert.ok(shownText.startsWith(kept));
  assert.equal(shownText[kept.length], " ");
  assert.deepEqual(await cards(cam, "tv:3"), []);
});

test("erasing a member keeps the title mentions of the text that mentioned them, with their times", async () => {
  const { alice, ben, dee } = await world();
  await updateWatchStatus(ben, "tv:3", "watching");
  const body = "Dee Park loves Severance.";
  const post = await createDiscussionPost(ben, body, false, [
    { type: "member", start: 0, length: 8, userId: dee },
    at(body, "Severance", "tv:3"),
  ]);
  const [before] = await mentionCards(alice, "tv:3");
  await transaction((client) => eraseAccounts(client, [dee]));
  const read = await thread(alice, post);
  assert.deepEqual(shown(read.conversation.body, read.conversation.mentions), {
    body: "loves Severance.",
    mentions: [{ name: "Severance", titleId: "tv:3" }],
  });
  const [after] = await mentionCards(alice, "tv:3");
  assert.equal(after.mentionedAt, before.mentionedAt);
  assert.equal(after.excerpt, "loves Severance.");
});

test("a report's copy keeps a mentioned title's name as its reporter saw it, with places only for members", async () => {
  const { alice, ben, dee } = await world();
  await updateWatchStatus(ben, "tv:3", "watching");
  const body = "Dee Park loves Severance.";
  const post = await createDiscussionPost(ben, body, false, [
    { type: "member", start: 0, length: 8, userId: dee },
    at(body, "Severance", "tv:3"),
  ]);
  await db.query("UPDATE title SET name='Severance (US)' WHERE id='tv:3'");
  await reportContent(alice, { item: post, reason: "spam" });
  const kept = async () =>
    (await db.query("SELECT body,mentions FROM content_report")).rows;
  assert.deepEqual(await kept(), [
    {
      body: "Dee Park loves Severance (US).",
      mentions: [{ start: 0, length: 8, member_id: dee }],
    },
  ]);
  // Erasing the mentioned member takes their name out and keeps the title's.
  await transaction((client) => eraseAccounts(client, [dee]));
  assert.deepEqual(await kept(), [
    { body: "loves Severance (US).", mentions: [] },
  ]);
});

// Migration 056 dropped the trigger that skipped such a row for releases
// before title mentions, so the mention_target check refuses it.
test("a mention row with neither a friend nor a title is refused", async () => {
  const { ben } = await world();
  const post = await createDiscussionPost(ben, "Hello there", false);
  await assert.rejects(
    db.query(
      "INSERT INTO mention(discussion_post_id,member_id,start,length) VALUES($1,NULL,0,5)",
      [post],
    ),
    { code: "23514", constraint: "mention_target" },
  );
  assert.equal(
    (
      await db.query("SELECT 1 FROM mention WHERE discussion_post_id=$1", [
        post,
      ])
    ).rowCount,
    0,
  );
});

test("a composer's # query, pick, and edits keep each title mention as one unit", () => {
  const draft = (body: string): MentionDraft => ({ body, mentions: [] });
  // # starts a query like @, and the later one the caret follows wins.
  assert.deepEqual(mentionQuery(draft("Watch #sev"), 10), {
    trigger: "#",
    start: 6,
    query: "sev",
  });
  assert.deepEqual(mentionQuery(draft("#Night Sh"), 9), {
    trigger: "#",
    start: 0,
    query: "Night Sh",
  });
  assert.deepEqual(mentionQuery(draft("#sev @be"), 8), {
    trigger: "@",
    start: 5,
    query: "be",
  });
  assert.deepEqual(mentionQuery(draft("@Bob#1"), 6), {
    trigger: "@",
    start: 0,
    query: "Bob#1",
  });
  for (const [body, caret] of [
    ["my#1 show", 4],
    ["# one", 5],
    ["#one\ntwo", 8],
  ] as const)
    assert.equal(mentionQuery(draft(body), caret), null, body);
  // Picking puts the title's name and a space where the query was.
  const picked = pickMention(
    draft("Watch #sev tonight"),
    { start: 6, query: "sev" },
    { id: "tv:3", name: "Severance" },
  );
  assert.deepEqual(picked, {
    body: "Watch Severance tonight",
    mentions: [{ type: "title", start: 6, length: 9, titleId: "tv:3" }],
    caret: 15,
  });
  assert.deepEqual(sentMentions(picked.mentions), [
    { type: "title", start: 6, length: 9, titleId: "tv:3" },
  ]);
  // Deleting into it removes the whole name; typing inside it makes it
  // plain text.
  assert.deepEqual(
    editMentions(picked, "Watch Severanc tonight", 14).body,
    "Watch  tonight",
  );
  assert.deepEqual(
    editMentions(picked, "Watch Severxance tonight", 12, true).mentions,
    [],
  );
  // A title matches by the start of any word of its name.
  assert.ok(titleMentionMatches({ name: "The Night Shift" }, "night"));
  assert.ok(titleMentionMatches({ name: "The Night Shift" }, "THE N"));
  assert.ok(!titleMentionMatches({ name: "The Night Shift" }, "ight"));
});

test("a card says where its item mentioned the title", () => {
  const place = (
    itemType: "comment" | "post" | "review" | "reply",
    titleName: string | null,
  ) => mentionPlace({ itemType, titleName });
  assert.equal(place("post", null), "in a post");
  assert.equal(
    place("comment", "Harbor Lights"),
    "in a comment on Harbor Lights",
  );
  assert.equal(
    place("reply", "Harbor Lights"),
    "in a reply about Harbor Lights",
  );
  assert.equal(place("reply", null), "in a reply to a post");
  assert.equal(
    place("review", "Harbor Lights"),
    "in a review of Harbor Lights",
  );
});
