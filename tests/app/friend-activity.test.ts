import { test } from "node:test";
import assert from "node:assert/strict";
import { useDatabase, setup, friend, db, cookieFor } from "./social-fixture";
import { changeRelationship } from "../../src/server/relationships";
import {
  updateTitleActivity,
  updateTopTen,
  updateWatchStatus,
} from "../../src/server/title-actions";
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
  readNotification,
  unreadNotifications,
} from "../../src/server/notifications";
import { saveActivityNotifications } from "../../src/server/friend-activity";
import { reportContent } from "../../src/server/reports";
import { loadScreen } from "../../src/server/screens";
import { memberPath } from "../../src/member-routes";
import { POST } from "../../src/app/api/screenr/[action]/route";

// Friend activity notifications
// (docs/notifications.md#friend-activity-notifications--2026-11-09).
useDatabase();

async function titles() {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name) VALUES
      ('movie:2','movie',2,'Movie Two'),('movie:3','movie',3,'Movie Three'),
      ('movie:4','movie',4,'Movie Four'),('movie:5','movie',5,'Movie Five'),
      ('tv:7','tv',7,'Show Seven') ON CONFLICT DO NOTHING`,
  );
}

// The member's own setting on a profile they read, as the screen reports it.
async function setting(viewer: string, username: string) {
  const screen = await loadScreen(
    viewer,
    memberPath({ kind: "profile", username }),
  );
  assert.equal(screen.kind, "profile");
  return (screen as Extract<typeof screen, { kind: "profile" }>).profile
    .activity_notifications;
}

// The bell's friend activity notifications, newest first.
async function activity(viewer: string) {
  return (await notifications(viewer)).items.filter(
    (item) => item.kind === "friend_activity",
  );
}
const messages = async (viewer: string) =>
  (await activity(viewer)).map((item) => item.message);
// Every friend activity notification the member ever got, shown or not.
const stored = async (viewer: string) =>
  (
    await db.query(
      "SELECT 1 FROM notification WHERE recipient_id=$1 AND kind='friend_activity'",
      [viewer],
    )
  ).rowCount;
// Marks the member's notifications so far read, such as the acceptance that
// made two members friends.
const readAll = async (viewer: string) =>
  readAllNotifications(viewer, (await notifications(viewer)).through);

test("a member turns notifications on and off for an accepted friend's activity, and only they read the setting", async () => {
  const { alice, ben, cam, outsider } = await setup();
  await friend(alice, ben);
  await changeRelationship(alice, cam, "request");
  assert.equal(await setting(alice, "ben"), false);

  // The web toggles it through the action, as the iPhone app does.
  const response = await POST(
    new Request("http://localhost:3000/api/screenr/activity-notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: await cookieFor(alice),
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({ target: ben, enabled: true }),
    }),
    { params: Promise.resolve({ action: "activity-notifications" }) },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { activityNotifications: true });
  assert.deepEqual(await saveActivityNotifications(alice, ben, true), {
    activityNotifications: true,
  });
  assert.equal(await setting(alice, "ben"), true);
  // Ben's reads never say that Alice follows him.
  assert.equal(await setting(ben, "alice"), false);

  // Only an accepted friend's activity can be turned on.
  for (const target of [cam, outsider, alice, "missing"])
    await assert.rejects(saveActivityNotifications(alice, target, true), {
      status: 404,
      message: "Friend not found.",
    });
  await assert.rejects(
    saveActivityNotifications(alice, ben, "yes"),
    /Choose whether to be notified/,
  );
  assert.deepEqual(await saveActivityNotifications(alice, ben, false), {
    activityNotifications: false,
  });
  assert.equal(await setting(alice, "ben"), false);
  // Turning off a setting that isn't on changes nothing.
  await saveActivityNotifications(alice, cam, false);
});

test("each new entry of a followed friend notifies once, and replies, edits, and withdrawals don't", async () => {
  const { alice, ben, cam, conversation } = await setup();
  await titles();
  await friend(alice, ben);
  await friend(cam, ben);
  await saveActivityNotifications(alice, ben, true);

  await updateWatchStatus(ben, "tv:7", "watching");
  await saveReview(ben, "movie:2", 4, null, false);
  await updateTitleActivity(ben, "movie:3", "recommended", true);
  await updateTitleActivity(ben, "movie:4", "want_to_watch", true);
  const comment = await createTitleComment(ben, "movie:5", "Great!", false);
  await createDiscussionPost(ben, "Movie night?", false);
  assert.deepEqual(await messages(alice), [
    "ben posted.",
    "ben commented on Movie Five.",
    "ben wants to watch Movie Four.",
    "ben recommends Movie Three.",
    "ben rated Movie Two.",
    "ben is watching Show Seven.",
  ]);
  // Each opens its entry, as the feed's links do.
  assert.equal(
    (await activity(alice)).at(-1)!.href,
    memberPath({
      kind: "title",
      id: "tv:7",
      item: (
        await db.query(
          "SELECT id::text FROM watch_progress WHERE owner_id=$1",
          [ben],
        )
      ).rows[0].id,
    }),
  );
  // Members who don't follow Ben, and Ben himself, get none.
  for (const member of [cam, ben]) assert.deepEqual(await activity(member), []);
  await readAll(alice);

  // Replies, edits, unchanged statuses, and withdrawals notify no one.
  await addComment(ben, conversation, "Reply to Alice", false);
  await saveReview(ben, "movie:2", 5, "Changed my mind.", false);
  await updateWatchStatus(ben, "tv:7", "watching");
  await updateTitleActivity(ben, "movie:3", "recommended", true);
  await updateTitleActivity(ben, "movie:3", "recommended", false);
  await updateTitleActivity(ben, "movie:4", "want_to_watch", false);
  await updateWatchStatus(ben, "tv:7", null);
  await removeReview(ben, "movie:2");
  await removeComment(ben, comment);
  assert.equal(await stored(alice), 6);
  // Withdrawn and removed entries leave the bell.
  assert.deepEqual(await messages(alice), ["ben posted."]);
  assert.equal(await unreadNotifications(alice), 1);

  // Taking an action again is new activity.
  await updateWatchStatus(ben, "tv:7", "finished");
  await saveReview(ben, "movie:2", 3, null, false);
  await updateTitleActivity(ben, "movie:3", "recommended", true);
  assert.deepEqual((await messages(alice)).slice(0, 3), [
    "ben recommends Movie Three.",
    "ben rated Movie Two.",
    "ben finished Show Seven.",
  ]);
});

test("actions that join a card while its notification is unread update it, and a read one leaves room for another", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  await readAll(alice);
  await saveActivityNotifications(alice, ben, true);
  const createdAt = async (id: string) =>
    (
      await db.query<{ created_at: Date }>(
        "SELECT created_at FROM notification WHERE id=$1",
        [id],
      )
    ).rows[0].created_at.getTime();

  await updateWatchStatus(ben, "movie:2", "watching");
  const [first] = await activity(alice);
  assert.equal(first.message, "ben is watching Movie Two.");
  const started = await createdAt(first.id);
  // A new status on the same entry, and a review and Recommend that join its
  // card, name the card's current actions in one notification, at the
  // newest action's time.
  await updateWatchStatus(ben, "movie:2", "finished");
  await saveReview(ben, "movie:2", 5, "Loved it.", false);
  await updateTitleActivity(ben, "movie:2", "recommended", true);
  const [card] = await activity(alice);
  assert.equal(card.id, first.id);
  assert.equal(
    card.message,
    "ben finished, reviewed, and recommends Movie Two.",
  );
  assert.equal((await activity(alice)).length, 1);
  assert.ok((await createdAt(card.id)) > started);
  assert.equal(await unreadNotifications(alice), 1);
  // A caught-up show says what it is caught up on.
  await updateWatchStatus(ben, "tv:7", "caught_up");
  assert.equal(
    (await activity(alice))[0].message,
    "ben is caught up on Show Seven.",
  );

  // Once read, the card's next action notifies again.
  await readNotification(alice, card.id);
  await updateWatchStatus(ben, "movie:2", "stopped");
  const [next] = await activity(alice);
  assert.notEqual(next.id, card.id);
  assert.equal(
    next.message,
    "ben stopped watching, reviewed, and recommends Movie Two.",
  );

  // An action more than 24 hours after the others starts its own card.
  await updateTitleActivity(ben, "movie:3", "recommended", true);
  await db.query(
    "UPDATE feed_item SET activity_at=activity_at-interval '2 days' WHERE owner_id=$1 AND title_id='movie:3'",
    [ben],
  );
  await saveReview(ben, "movie:3", 2, null, false);
  assert.deepEqual((await messages(alice)).slice(0, 2), [
    "ben rated Movie Three.",
    "ben recommends Movie Three.",
  ]);

  // Days later, the show's next status is new activity, not part of the
  // card its unread notification announced, so it notifies again.
  const caughtUp = (await activity(alice)).find(
    (item) => item.message === "ben is caught up on Show Seven.",
  )!;
  await db.query(
    "UPDATE notification SET created_at=created_at-interval '2 days' WHERE id=$1",
    [caughtUp.id],
  );
  await db.query(
    "UPDATE watch_progress SET activity_at=activity_at-interval '2 days' WHERE owner_id=$1 AND title_id='tv:7'",
    [ben],
  );
  const unread = await unreadNotifications(alice);
  await updateWatchStatus(ben, "tv:7", "finished");
  const [finished] = await activity(alice);
  assert.notEqual(finished.id, caughtUp.id);
  assert.equal(finished.message, "ben finished Show Seven.");
  assert.equal(await unreadNotifications(alice), unread + 1);
});

test("friend activity follows access, blocks, reports, and withdrawals, and ending the friendship ends the setting", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  await readAll(alice);
  await saveActivityNotifications(alice, ben, true);

  // A withdrawn entry leaves the bell, and taking it back brings back its
  // unread notification rather than adding one.
  await updateTitleActivity(ben, "movie:2", "recommended", true);
  assert.equal(await unreadNotifications(alice), 1);
  await updateTitleActivity(ben, "movie:2", "recommended", false);
  assert.equal(await unreadNotifications(alice), 0);
  assert.deepEqual(await activity(alice), []);
  await updateTitleActivity(ben, "movie:2", "recommended", true);
  assert.equal(await unreadNotifications(alice), 1);
  assert.equal(await stored(alice), 1);

  // An entry Alice reported leaves her bell.
  const review = await saveReview(ben, "movie:3", 1, "Dull.", false);
  assert.equal(await unreadNotifications(alice), 2);
  await reportContent(alice, { item: review, reason: "spam" });
  assert.deepEqual(await messages(alice), ["ben recommends Movie Two."]);

  // Unfriending hides Ben's activity and deletes the setting, so becoming
  // friends again starts with it off.
  await changeRelationship(alice, ben, "remove");
  assert.equal(await unreadNotifications(alice), 0);
  await friend(alice, ben);
  assert.equal(await setting(alice, "ben"), false);
  await updateTitleActivity(ben, "movie:4", "want_to_watch", true);
  assert.equal(await stored(alice), 2);

  // So does a block from either person.
  for (const [blocker, blocked] of [
    [ben, alice],
    [alice, ben],
  ]) {
    await saveActivityNotifications(alice, ben, true);
    await changeRelationship(blocker, blocked, "block");
    assert.deepEqual(await activity(alice), []);
    await changeRelationship(blocker, blocked, "unblock");
    await friend(alice, ben);
    assert.equal(await setting(alice, "ben"), false);
    assert.equal(
      (
        await db.query(
          "SELECT 1 FROM friend_activity_follow WHERE member_id=$1",
          [alice],
        )
      ).rowCount,
      0,
    );
  }
});

test("the push extension's read names a friend's activity and excerpts their title comments and posts", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  await saveActivityNotifications(alice, ben, true);
  const latest = async () => {
    const id = (await notifications(alice)).items[0].id;
    const read = await notification(alice, id);
    assert.ok(read.visible);
    const { title, excerpt, spoiler, thread, comment, activity } =
      read.notification;
    return { title, excerpt, spoiler, thread, comment, activity };
  };

  const titleComment = await createTitleComment(
    ben,
    "movie:2",
    "A gorgeous score.",
    false,
  );
  assert.deepEqual(await latest(), {
    title: "Movie Two",
    excerpt: "A gorgeous score.",
    spoiler: false,
    thread: titleComment,
    comment: null,
    activity: "commented on Movie Two",
  });
  const post = await createDiscussionPost(ben, "The twist!", true);
  assert.deepEqual(await latest(), {
    title: null,
    excerpt: null,
    spoiler: true,
    thread: post,
    comment: null,
    activity: "posted",
  });
  // A spoiler-flagged review covers the card it joins.
  const recommend = await updateTitleActivity(
    ben,
    "movie:3",
    "recommended",
    true,
  );
  await saveReview(ben, "movie:3", 4, "The ending!", true);
  assert.deepEqual(await latest(), {
    title: "Movie Three",
    excerpt: null,
    spoiler: true,
    thread: recommend,
    comment: null,
    activity: "reviewed and recommends Movie Three",
  });
  // Other kinds have none.
  const accepted = (await notifications(alice)).items.find(
    (item) => item.kind === "friend_accepted",
  )!;
  const read = await notification(alice, accepted.id);
  assert.ok(read.visible);
  assert.equal(read.notification.activity, null);
});

test("top 10 additions and moves notify followers, while shifts and removals don't", async () => {
  const { alice, ben } = await setup();
  await titles();
  await friend(alice, ben);
  await readAll(alice);
  await saveActivityNotifications(alice, ben, true);

  // Adding an unrecommended title sends one combined notification.
  await updateTopTen(ben, "movie:2", "add");
  assert.deepEqual(await messages(alice), [
    "ben recommends and added Movie Two to their top 10 at #1.",
  ]);
  assert.equal(await stored(alice), 1);

  // Adding a second title and immediately moving it updates its unread
  // notification with its new rank, still worded as "added"; shifted Movie Two
  // sends nothing.
  await updateTopTen(ben, "movie:3", "add");
  await updateTopTen(ben, "movie:3", "up");
  assert.deepEqual(await messages(alice), [
    "ben recommends and added Movie Three to their top 10 at #1.",
    "ben recommends and added Movie Two to their top 10 at #1.",
  ]);
  assert.equal(await stored(alice), 2);
  await readAll(alice);

  // Moving more than 24 hours after adding sends a standalone "moved"
  // notification; no-op moves and removals send nothing.
  await db.query(
    `UPDATE feed_item SET activity_at=activity_at-interval '3 days' WHERE owner_id=$1`,
    [ben],
  );
  await db.query(
    `UPDATE top_ten_entry SET activity_at=activity_at-interval '3 days',
       added_at=added_at-interval '3 days' WHERE owner_id=$1`,
    [ben],
  );
  await db.query(
    `UPDATE notification SET created_at=created_at-interval '3 days' WHERE recipient_id=$1`,
    [alice],
  );
  await updateTopTen(ben, "movie:2", "up");
  assert.equal(
    (await messages(alice))[0],
    "ben moved Movie Two to #1 in their top 10.",
  );
  const moveNotif = (await activity(alice))[0];
  const pushRead = await notification(alice, moveNotif.id);
  assert.ok(pushRead.visible);
  assert.equal(
    pushRead.notification.activity,
    "moved Movie Two to #1 in their top 10",
  );
  // Moving past the top and removing send no notifications, and removing
  // hides the withdrawn entry's notification.
  const countBefore = await stored(alice);
  await updateTopTen(ben, "movie:2", "up");
  await updateTopTen(ben, "movie:2", "remove");
  assert.equal(await stored(alice), countBefore);
  assert.ok(!(await activity(alice)).some((item) => item.id === moveNotif.id));
});
