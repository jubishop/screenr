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
import { updateWatchStatus } from "../../src/server/title-actions";
import { removeReview, saveReview } from "../../src/server/reviews";
import {
  addComment,
  createDiscussionPost,
  createTitleComment,
  removeComment,
} from "../../src/server/comments";
import {
  notification,
  notifications,
  readAllNotifications,
  unreadNotifications,
} from "../../src/server/notifications";
import { saveActivityNotifications } from "../../src/server/friend-activity";
import { mentionSuggestions } from "../../src/server/mentions";
import { renderMentions } from "../../src/server/mention-text";
import { reportContent, reviewReport } from "../../src/server/reports";
import { conversations, feedPage, thread } from "../../src/server/feed";
import { changePushDevice } from "../../src/server/push";
import { GET, POST } from "../../src/app/api/screenr/[action]/route";
import { entryPath } from "../../src/member-routes";
import {
  editMentions,
  mentionQuery,
  pickMention,
  sentMentions,
  type MentionDraft,
} from "../../src/mention-drafts";
import type { FeedItem, Mention } from "../../src/shared";

// Friend mentions with @ (docs/title-feed.md#mentions).
useDatabase();

const titles = () =>
  db.query(
    `INSERT INTO title(id,kind,tmdb_id,name) VALUES
      ('movie:2','movie',2,'Harbor Lights'),('tv:3','tv',3,'Night Shift')
    ON CONFLICT DO NOTHING`,
  );

// A circle: Alice owns the Recommend entry, Ben and Cam are her friends, and
// Dee is Ben's friend but not Alice's.
async function circle() {
  const world = await setup();
  const { alice, ben, cam } = world;
  await titles();
  const dee = await person("dee");
  await friend(alice, ben);
  await friend(alice, cam);
  await friend(ben, cam);
  await friend(ben, dee);
  await updateDisplayName(alice, "Alice Archer");
  await updateDisplayName(ben, "Ben Ortiz");
  await updateDisplayName(cam, "Cam Rivera");
  await updateDisplayName(dee, "Dee Park");
  // The acceptances' notifications are read, so each test counts its own.
  for (const member of [alice, ben, cam, dee]) {
    const { through } = await notifications(member);
    if (through) await readAllNotifications(member, through);
  }
  return { ...world, dee };
}

// A mention of the person whose name is at `name` in `body`, as a composer
// sends it.
const at = (body: string, name: string, userId: string) => ({
  type: "member",
  start: body.indexOf(name),
  length: name.length,
  userId,
});
const names = async (viewer: string, conversation: string | null, q = "") =>
  (await mentionSuggestions(viewer, conversation, q)).suggestions.map(
    (person) => person.display_name,
  );
const mentionNotifications = async (viewer: string) =>
  (await notifications(viewer)).items.filter((item) => item.kind === "mention");
// What a reader sees of a body: its text and each mention's name and user.
const shown = (body: string | null, mentions: Mention[]) => ({
  body,
  mentions: mentions.map((mention) => ({
    name: body!.slice(mention.start, mention.start + mention.length),
    ...(mention.type === "member"
      ? { userId: mention.userId, username: mention.username }
      : { titleId: mention.titleId }),
  })),
});
async function entry(viewer: string, id: string) {
  const { conversation, comments } = await thread(viewer, id);
  return { ...conversation, comments } as FeedItem;
}

test("@ suggests the writer's friends who can read the conversation, matching words and usernames", async () => {
  const { alice, ben, cam, dee, outsider, conversation } = await circle();
  // Ben's own content reaches all his friends; Alice's entry only those who
  // are her friends too.
  assert.deepEqual(await names(ben, null), [
    "Alice Archer",
    "Cam Rivera",
    "Dee Park",
  ]);
  assert.deepEqual(await names(ben, conversation), [
    "Alice Archer",
    "Cam Rivera",
  ]);
  // The start of any word of the display name, or of the username, in any
  // case.
  assert.deepEqual(await names(ben, null, "RIV"), ["Cam Rivera"]);
  assert.deepEqual(await names(ben, null, "cam r"), ["Cam Rivera"]);
  assert.deepEqual(await names(ben, null, "dee"), ["Dee Park"]);
  assert.deepEqual(await names(ben, null, "ark"), []);
  assert.deepEqual(await names(ben, null, "a"), ["Alice Archer"]);
  // Each row has what tells namesakes apart.
  assert.deepEqual((await mentionSuggestions(ben, null, "cam")).suggestions, [
    { user_id: cam, username: "cam", display_name: "Cam Rivera", photo: null },
  ]);
  // A block on either side leaves a person out: between the entry's owner
  // and the friend, or between the writer and the friend.
  await changeRelationship(alice, cam, "block");
  assert.deepEqual(await names(ben, conversation), ["Alice Archer"]);
  assert.deepEqual(await names(ben, null), [
    "Alice Archer",
    "Cam Rivera",
    "Dee Park",
  ]);
  await changeRelationship(dee, ben, "block");
  assert.deepEqual(await names(ben, null), ["Alice Archer", "Cam Rivera"]);
  await changeRelationship(alice, cam, "unblock");
  await changeRelationship(dee, ben, "unblock");
  // At most eight, by display name.
  for (const name of ["h", "g", "f", "e", "d", "c", "b", "a"]) {
    const member = await person(`extra${name}`);
    await updateDisplayName(member, `Extra ${name.toUpperCase()}`);
    await friend(ben, member);
  }
  assert.deepEqual(await names(ben, null, "e"), [
    "Extra A",
    "Extra B",
    "Extra C",
    "Extra D",
    "Extra E",
    "Extra F",
    "Extra G",
    "Extra H",
  ]);
  // Someone who can't read the entry gets no suggestions for it.
  await assert.rejects(mentionSuggestions(outsider, conversation, ""), {
    status: 404,
  });
  await assert.rejects(mentionSuggestions(dee, "not-an-id", ""), {
    status: 404,
  });
  // The composers read them through the action.
  const response = await GET(
    new Request(
      `http://localhost:3000/api/screenr/mention-suggestions?${new URLSearchParams({ conversation, q: "ali" })}`,
      { headers: { Cookie: await cookieFor(ben) } },
    ),
    { params: Promise.resolve({ action: "mention-suggestions" }) },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    suggestions: [
      {
        user_id: alice,
        username: "alice",
        display_name: "Alice Archer",
        photo: null,
      },
    ],
  });
});

test("a mention shows the friend's current name and profile, and anyone else stays plain text", async () => {
  const { alice, ben, cam, dee, conversation } = await circle();
  // Ben mentions Cam, and Dee, who can't read Alice's entry, in a reply. Cam
  // renamed while he typed; leading space is trimmed.
  await updateDisplayName(cam, "Cam R.");
  const body = "  Cam Rivera and Dee Park, look!";
  const reply = await addComment(ben, conversation, body, false, undefined, [
    at(body, "Cam Rivera", cam),
    at(body, "Dee Park", dee),
  ]);
  const stored = (
    await db.query("SELECT body FROM comment WHERE id=$1", [reply])
  ).rows[0].body;
  assert.equal(stored, "Cam R. and Dee Park, look!");
  const read = async (viewer: string) => {
    const comment = (await entry(viewer, conversation)).comments.find(
      (c) => c.id === reply,
    )!;
    return shown(comment.body, comment.mentions);
  };
  assert.deepEqual(await read(alice), {
    body: "Cam R. and Dee Park, look!",
    mentions: [{ name: "Cam R.", userId: cam, username: "cam" }],
  });
  // A rename shows everywhere, with the places moved.
  await updateDisplayName(cam, "Cameron Rivera");
  assert.deepEqual(await read(alice), {
    body: "Cameron Rivera and Dee Park, look!",
    mentions: [{ name: "Cameron Rivera", userId: cam, username: "cam" }],
  });
  // A reader who blocked the friend sees the name as written, without a
  // link; so does one the friend blocked.
  const eve = await person("eve");
  await friend(alice, eve);
  await friend(ben, eve);
  await changeRelationship(eve, cam, "block");
  assert.deepEqual(await read(eve), {
    body: "Cam R. and Dee Park, look!",
    mentions: [],
  });
  await changeRelationship(eve, cam, "unblock");
  await changeRelationship(cam, eve, "block");
  assert.deepEqual((await read(eve)).mentions, []);

  // Posts, title comments, and reviews mention all the writer's friends.
  const post = "Dee Park, Cam: tonight?";
  const postId = await createDiscussionPost(ben, post, false, [
    at(post, "Dee Park", dee),
    { type: "member", start: post.indexOf("Cam"), length: 3, userId: cam },
  ]);
  const posted = (await conversations(alice)).find((c) => c.id === postId)!;
  assert.deepEqual(shown(posted.body, posted.mentions), {
    body: "Dee Park, Cameron Rivera: tonight?",
    mentions: [
      { name: "Dee Park", userId: dee, username: "dee" },
      { name: "Cameron Rivera", userId: cam, username: "cam" },
    ],
  });
  // Emoji count as two UTF-16 code units, as both clients index them.
  const emoji = "🎬 Alice Archer 🍿";
  const comment = await createTitleComment(
    ben,
    "tv:3",
    emoji,
    false,
    null,
    null,
    [at(emoji, "Alice Archer", alice)],
  );
  const { conversations: feed } = await feedPage(cam, { before: Infinity });
  const titled = feed.find((c) => c.id === comment)!;
  assert.deepEqual(titled.mentions, [
    { type: "member", start: 3, length: 12, userId: alice, username: "alice" },
  ]);
  const review = "Alice Archer called it.";
  await saveReview(ben, "movie:2", 4, review, false, [
    at(review, "Alice Archer", alice),
  ]);
  await updateWatchStatus(ben, "movie:2", "finished");
  // The review shows in its card, and in Ben's own editor's draft.
  const card = (await conversations(ben)).find(
    (c) => c.title_id === "movie:2",
  )!;
  const reviewed = [card, ...card.combined].find(
    (e) => e.item_type === "review",
  )!;
  assert.deepEqual(shown(reviewed.body, reviewed.mentions).mentions, [
    { name: "Alice Archer", userId: alice, username: "alice" },
  ]);
  assert.deepEqual(card.viewer_review, {
    rating: 4,
    body: review,
    spoiler: false,
    mentions: [
      {
        type: "member",
        start: 0,
        length: 12,
        userId: alice,
        username: "alice",
      },
    ],
  });
  // Text only becomes a mention when picked: mentions of strangers, and of
  // the writer, stay plain text and notify no one.
  const plain = "outsider and ben";
  const self = await addComment(ben, conversation, plain, false, undefined, [
    at(plain, "ben", ben),
    at(
      plain,
      "outsider",
      (await db.query("SELECT user_id FROM profile WHERE username='outsider'"))
        .rows[0].user_id,
    ),
  ]);
  const selfComment = (await entry(alice, conversation)).comments.find(
    (c) => c.id === self,
  )!;
  assert.deepEqual(selfComment.mentions, []);
  assert.equal(selfComment.body, plain);
});

test("mentions that don't fit their text are refused", async () => {
  const { ben, cam, conversation } = await circle();
  for (const mentions of [
    "Cam",
    [{ type: "member", start: 0, length: 3 }],
    [{ type: "title", start: 0, length: 3, userId: cam }],
    [{ type: "member", start: 2, length: 9, userId: cam }],
    [{ type: "member", start: -1, length: 3, userId: cam }],
    [{ type: "member", start: 0, length: 0, userId: cam }],
    [
      { type: "member", start: 0, length: 3, userId: cam },
      { type: "member", start: 2, length: 2, userId: cam },
    ],
  ])
    await assert.rejects(
      addComment(ben, conversation, "Cam hi", false, undefined, mentions),
      { message: "Invalid mentions." },
    );
  // A blocked word in the friend's name isn't the writer's to check, but the
  // rest of the text is checked as always.
  await assert.rejects(
    addComment(ben, conversation, " ", false, undefined, []),
    /Reply must contain/,
  );
});

test("a mention notifies the friend once, and a comment or reply notification covers it", async () => {
  const { alice, ben, cam, dee, conversation } = await circle();
  // Ben's reply on Alice's entry mentions Alice, its owner, and Cam.
  const body = "Alice Archer and Cam Rivera should watch";
  const reply = await addComment(ben, conversation, body, false, undefined, [
    at(body, "Alice Archer", alice),
    at(body, "Cam Rivera", cam),
  ]);
  // Alice already gets her comment notification; Cam gets the mention.
  assert.deepEqual(
    (await notifications(alice)).items
      .filter((item) => !item.read)
      .map((item) => item.kind),
    ["comment"],
  );
  const [mention] = await mentionNotifications(cam);
  assert.equal(
    mention.message,
    "Ben Ortiz mentioned you in a reply about Test Movie.",
  );
  assert.equal(
    mention.href,
    entryPath({ id: conversation, title_id: "movie:1" }, reply),
  );
  // Cam's reply to Ben, mentioning Ben, notifies him only as the reply.
  const answer = "Ben Ortiz agreed";
  await addComment(cam, conversation, answer, false, reply, [
    at(answer, "Ben Ortiz", ben),
  ]);
  assert.deepEqual(
    (await notifications(ben)).items
      .filter((item) => !item.read)
      .map((item) => item.kind),
    ["reply"],
  );
  // Posts, title comments, and reviews name where the mention is.
  const post = "Dee Park, ready?";
  await createDiscussionPost(ben, post, false, [at(post, "Dee Park", dee)]);
  const comment = "Dee Park loves this";
  await createTitleComment(ben, "tv:3", comment, false, null, null, [
    at(comment, "Dee Park", dee),
  ]);
  const review = "For Dee Park.";
  await saveReview(ben, "movie:2", 5, review, false, [
    at(review, "Dee Park", dee),
  ]);
  assert.deepEqual(
    (await mentionNotifications(dee)).map((item) => item.message),
    [
      "Ben Ortiz mentioned you in a review of Harbor Lights.",
      "Ben Ortiz mentioned you in a comment about Night Shift.",
      "Ben Ortiz mentioned you in a post.",
    ],
  );
  // The email names it the same way.
  const pending = (
    await db.query(
      "SELECT count(*)::int AS n FROM notification WHERE recipient_id=$1 AND kind='mention' AND email_pending",
      [dee],
    )
  ).rows[0].n;
  assert.equal(pending, 0, "Dee has activity email off");
});

test("a review edit notifies only friends it newly mentions, and dropping a mention hides its notification", async (t) => {
  const { ben, cam, dee } = await circle();
  // Cam has a device, so her badge follows each change.
  const session = (
    await db.query(
      `INSERT INTO session(id,"userId",token,"expiresAt","createdAt","updatedAt")
      VALUES('cam-session',$1,'cam-token',now()+interval '1 day',now(),now()) RETURNING id`,
      [cam],
    )
  ).rows[0].id;
  await changePushDevice(cam, session, {
    action: "register",
    token: "ab".repeat(32),
    environment: "sandbox",
    topic: "com.artisanalsoftware.Screenr.dev",
    build: 1,
  });
  t.after(() => db.query("DELETE FROM push_job"));
  const badges = async () =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM push_job WHERE notification_id IS NULL",
      )
    ).rows[0].n;
  const first = "Cam Rivera, you were right.";
  await saveReview(ben, "movie:2", 4, first, false, [
    at(first, "Cam Rivera", cam),
  ]);
  assert.equal((await mentionNotifications(cam)).length, 1);
  const second = "Cam Rivera and Dee Park were right.";
  await saveReview(ben, "movie:2", 4, second, false, [
    at(second, "Cam Rivera", cam),
    at(second, "Dee Park", dee),
  ]);
  assert.equal((await mentionNotifications(cam)).length, 1);
  assert.equal((await mentionNotifications(dee)).length, 1);
  assert.equal(await badges(), 0);
  // Dropping Cam's mention hides hers and lowers her badge.
  await db.query("DELETE FROM push_job");
  const third = "Dee Park was right.";
  await saveReview(ben, "movie:2", 4, third, false, [
    at(third, "Dee Park", dee),
  ]);
  assert.equal((await mentionNotifications(cam)).length, 0);
  assert.equal(await unreadNotifications(cam), 0);
  assert.equal(await badges(), 1);
  // Withdrawing the review hides Dee's too.
  await removeReview(ben, "movie:2");
  assert.equal((await mentionNotifications(dee)).length, 0);
  // A new review mentioning Cam again shows her earlier notification,
  // without a second one.
  await db.query("DELETE FROM push_job");
  await saveReview(ben, "movie:2", 3, first, false, [
    at(first, "Cam Rivera", cam),
  ]);
  assert.equal((await mentionNotifications(cam)).length, 1);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM notification WHERE recipient_id=$1 AND kind='mention'",
        [cam],
      )
    ).rows[0].n,
    1,
  );
});

test("removed items, reports, blocks, and lost access hide mention notifications", async () => {
  const { alice, ben, cam, conversation } = await circle();
  const body = "Cam Rivera look";
  const reply = await addComment(ben, conversation, body, false, undefined, [
    at(body, "Cam Rivera", cam),
  ]);
  const post = "Cam Rivera, tonight?";
  const postId = await createDiscussionPost(ben, post, false, [
    at(post, "Cam Rivera", cam),
  ]);
  assert.equal((await mentionNotifications(cam)).length, 2);
  // A report hides the reported item's notification from the reporter.
  await reportContent(cam, { item: postId, reason: "spam" });
  assert.equal((await mentionNotifications(cam)).length, 1);
  // So does reporting the entry a reply is on.
  await reportContent(cam, {
    item: conversation,
    reply,
    reason: "other",
  });
  assert.equal((await mentionNotifications(cam)).length, 0);
  await db.query("DELETE FROM content_report");
  assert.equal((await mentionNotifications(cam)).length, 2);
  // Blocking the writer hides both; so does losing access to the entry.
  await changeRelationship(cam, ben, "block");
  assert.equal((await mentionNotifications(cam)).length, 0);
  await changeRelationship(cam, ben, "unblock");
  await friend(cam, ben);
  assert.equal((await mentionNotifications(cam)).length, 2);
  await changeRelationship(alice, cam, "remove");
  assert.deepEqual(
    (await mentionNotifications(cam)).map((item) => item.message),
    ["Ben Ortiz mentioned you in a post."],
  );
  await friend(alice, cam);
  // Removing the reply or the post hides its notification.
  await removeComment(ben, reply);
  await removeComment(ben, postId);
  assert.equal((await mentionNotifications(cam)).length, 0);
  // The owner's removal of a reported post does too.
  const again = await createDiscussionPost(ben, post, false, [
    at(post, "Cam Rivera", cam),
  ]);
  assert.equal((await mentionNotifications(cam)).length, 1);
  await reportContent(alice, { item: again, reason: "spam" });
  const report = (
    await db.query(
      "SELECT id FROM content_report WHERE discussion_post_id=$1",
      [again],
    )
  ).rows[0].id;
  const { email } = (
    await db.query('SELECT email FROM "user" WHERE id=$1', [alice])
  ).rows[0];
  process.env.SCREENR_OWNER_EMAIL = email;
  try {
    await reviewReport(alice, report, "remove");
  } finally {
    delete process.env.SCREENR_OWNER_EMAIL;
  }
  assert.equal((await mentionNotifications(cam)).length, 0);
});

test("a follower the new entry mentions gets only the mention notification", async () => {
  const { ben, cam, dee } = await circle();
  await saveActivityNotifications(cam, ben, true);
  await saveActivityNotifications(dee, ben, true);
  const post = "Cam Rivera, tonight?";
  await createDiscussionPost(ben, post, false, [at(post, "Cam Rivera", cam)]);
  assert.deepEqual(
    (await notifications(cam)).items
      .filter((item) => !item.read)
      .map((item) => item.kind),
    ["mention"],
  );
  assert.deepEqual(
    (await notifications(dee)).items
      .filter((item) => !item.read)
      .map((item) => item.kind),
    ["friend_activity"],
  );
});

test("the push extension's read says where the friend mentioned the member and excerpts the text", async () => {
  const { ben, cam, conversation } = await circle();
  const body = "Cam Rivera, the ending!";
  await addComment(ben, conversation, body, false, undefined, [
    at(body, "Cam Rivera", cam),
  ]);
  await updateDisplayName(cam, "Cam R.");
  const [mention] = await mentionNotifications(cam);
  const read = await notification(cam, mention.id);
  assert.ok(read.visible);
  assert.equal(read.notification.kind, "mention");
  assert.equal(
    read.notification.activity,
    "mentioned you in a reply about Test Movie",
  );
  assert.equal(read.notification.excerpt, "Cam R., the ending!");
  assert.equal(read.notification.spoiler, false);
  // A spoiler post leaves its text out.
  const post = "Cam R. it was the twin";
  const postId = await createDiscussionPost(ben, post, true, [
    at(post, "Cam R.", cam),
  ]);
  const [latest] = await mentionNotifications(cam);
  const spoiler = await notification(cam, latest.id);
  assert.ok(spoiler.visible);
  assert.equal(spoiler.notification.activity, "mentioned you in a post");
  assert.equal(spoiler.notification.excerpt, null);
  assert.equal(spoiler.notification.spoiler, true);
  assert.equal(spoiler.notification.thread, postId);
});

test("a read shows each followable friend's current name and keeps a hidden one's stored name", () => {
  assert.deepEqual(
    renderMentions("Hi Cam and Dee", [
      {
        start: 3,
        length: 3,
        userId: "cam",
        username: "cam",
        displayName: "Cameron",
        hidden: false,
      },
      {
        start: 11,
        length: 3,
        userId: "dee",
        username: "dee",
        displayName: "Dee Park",
        hidden: true,
      },
    ]),
    {
      body: "Hi Cameron and Dee",
      mentions: [
        { type: "member", start: 3, length: 7, userId: "cam", username: "cam" },
      ],
    },
  );
});

test("the comment action saves the mentions the composer sends", async () => {
  const { ben, cam, conversation } = await circle();
  const body = "Cam Rivera!";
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
        mentions: [at(body, "Cam Rivera", cam)],
      }),
    }),
    { params: Promise.resolve({ action: "comment" }) },
  );
  assert.equal(response.status, 200);
  assert.equal((await mentionNotifications(cam)).length, 1);
});

test("a composer's @ query, pick, and edits keep each mention as one unit", () => {
  const ben = { user_id: "ben", username: "ben", display_name: "Ben Ortiz" };
  const cam = { user_id: "cam", username: "cam", display_name: "Cam Rivera" };
  const mention = (start: number, length: number, userId: string) => ({
    type: "member" as const,
    start,
    length,
    userId,
    username: userId,
  });
  // The query follows an @ that starts a word, on the caret's line.
  const draft = (body: string): MentionDraft => ({ body, mentions: [] });
  assert.deepEqual(mentionQuery(draft("Hi @be"), 6), {
    trigger: "@",
    start: 3,
    query: "be",
  });
  assert.deepEqual(mentionQuery(draft("@"), 1), {
    trigger: "@",
    start: 0,
    query: "",
  });
  assert.deepEqual(mentionQuery(draft("(@Ben Or"), 8), {
    trigger: "@",
    start: 1,
    query: "Ben Or",
  });
  for (const [body, caret] of [
    ["mail me@home", 12],
    ["@ ben", 5],
    ["@ben\nhi", 7],
    ["no at", 5],
    [`@${"x".repeat(61)}`, 62],
  ] as const)
    assert.equal(mentionQuery(draft(body), caret), null, body);

  // Picking puts the friend's name and a space where the @ query was, and
  // moves the mentions after it.
  const picked = pickMention(
    { body: "@b and Cam Rivera", mentions: [mention(7, 10, "cam")] },
    { start: 0, query: "b" },
    ben,
  );
  assert.deepEqual(picked, {
    body: "Ben Ortiz and Cam Rivera",
    mentions: [mention(0, 9, "ben"), mention(14, 10, "cam")],
    caret: 9,
  });
  assert.equal(mentionQuery(picked, picked.caret), null);
  assert.deepEqual(pickMention(draft("Hi @c"), { start: 3, query: "c" }, cam), {
    body: "Hi Cam Rivera ",
    mentions: [mention(3, 10, "cam")],
    caret: 14,
  });
  // A query that would cover a mention isn't one.
  assert.equal(mentionQuery(picked, 12), null);

  const both: MentionDraft = {
    body: "Ben Ortiz and Cam Rivera",
    mentions: [mention(0, 9, "ben"), mention(14, 10, "cam")],
  };
  // Typing outside a mention moves it; typing at either edge keeps it.
  assert.deepEqual(editMentions(both, "Hi Ben Ortiz and Cam Rivera", 3), {
    body: "Hi Ben Ortiz and Cam Rivera",
    mentions: [mention(3, 9, "ben"), mention(17, 10, "cam")],
  });
  assert.deepEqual(editMentions(both, "Ben Ortiz, and Cam Rivera", 10), {
    body: "Ben Ortiz, and Cam Rivera",
    mentions: [mention(0, 9, "ben"), mention(15, 10, "cam")],
  });
  // Deleting into a mention removes all of it, and says where the caret
  // goes; a deletion beside it leaves it.
  assert.deepEqual(editMentions(both, "Ben Ortiz and Cam River", 23), {
    body: "Ben Ortiz and ",
    mentions: [mention(0, 9, "ben")],
    caret: 14,
  });
  assert.deepEqual(editMentions(both, "Ben Ortizand Cam Rivera", 9), {
    body: "Ben Ortizand Cam Rivera",
    mentions: [mention(0, 9, "ben"), mention(13, 10, "cam")],
  });
  assert.deepEqual(editMentions(both, "en Ortiz and Cam Rivera", 0), {
    body: " and Cam Rivera",
    mentions: [mention(5, 10, "cam")],
    caret: 0,
  });
  // A selection deleted across both takes them whole.
  assert.deepEqual(editMentions(both, "Beera", 2), {
    body: "",
    mentions: [],
    caret: 0,
  });
  // Typing inside a mention, or replacing part of it, makes it plain text.
  assert.deepEqual(editMentions(both, "Ben X. Ortiz and Cam Rivera", 7), {
    body: "Ben X. Ortiz and Cam Rivera",
    mentions: [mention(17, 10, "cam")],
  });
  assert.deepEqual(editMentions(both, "Ben Ortiz and Cam R.", 20), {
    body: "Ben Ortiz and Cam R.",
    mentions: [mention(0, 9, "ben")],
  });
  // Typing over a selection keeps what was typed, even when it starts as the
  // selection did, and makes the mentions the selection reached plain text.
  assert.deepEqual(editMentions(both, "B and Cam Rivera", 1, true), {
    body: "B and Cam Rivera",
    mentions: [mention(6, 10, "cam")],
  });
  // The caret settles which of repeated letters changed: deleting the
  // second "a" of "aa" before a mention leaves the mention whole.
  const repeated: MentionDraft = {
    body: "aaBen Ortiz",
    mentions: [mention(2, 9, "ben")],
  };
  assert.deepEqual(editMentions(repeated, "aBen Ortiz", 1), {
    body: "aBen Ortiz",
    mentions: [mention(1, 9, "ben")],
  });
  // A write sends each mention's place and friend.
  assert.deepEqual(sentMentions(both.mentions), [
    { type: "member", start: 0, length: 9, userId: "ben" },
    { type: "member", start: 14, length: 10, userId: "cam" },
  ]);
});
