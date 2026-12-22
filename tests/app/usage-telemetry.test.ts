import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import {
  useDatabase,
  db,
  denied,
  assertRouteError,
  friend,
  person,
  setup,
  cookieFor,
  bearerFor,
  pending,
} from "./social-fixture";
const { POST, GET } = await import("../../src/app/api/screenr/[action]/route");
const { createInvitation } = await import("../../src/server/invitations");
const { changeRelationship } = await import("../../src/server/relationships");
const { updateTitleActivity, updateWatchStatus } =
  await import("../../src/server/title-actions");
const { addComment, createTitleComment, removeComment } =
  await import("../../src/server/comments");
const { pruneUsage, usageReport } = await import("../../src/server/usage");
const { eraseAccounts } = await import("../../src/server/account-deletion");
const { transaction } = await import("../../src/server/db");

useDatabase();

const execute = promisify(execFile);
const root = resolve(import.meta.dirname, "../..");
const pacificToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(
    new Date(),
  );

function post(action: string, cookie: string, data: unknown) {
  return POST(
    new Request(`http://localhost:3000/api/screenr/${action}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie,
      },
      body: JSON.stringify(data),
    }),
    { params: Promise.resolve({ action }) },
  );
}
function get(cookie: string, action: string, query = "") {
  return GET(
    new Request(`http://localhost:3000/api/screenr/${action}${query}`, {
      headers: { Cookie: cookie },
    }),
    { params: Promise.resolve({ action }) },
  );
}
// The iPhone app's requests: a bearer token and its client header, with no
// cookie or Origin.
function app(token: string) {
  const sent = {
    Authorization: `Bearer ${token}`,
    "Screenr-Client": "ios/1.0/7",
  };
  return {
    get: (action: string, query = "", headers: Record<string, string> = {}) =>
      GET(
        new Request(`http://localhost:3000/api/screenr/${action}${query}`, {
          headers: { ...sent, ...headers },
        }),
        { params: Promise.resolve({ action }) },
      ),
    post: (action: string, data: unknown) =>
      POST(
        new Request(`http://localhost:3000/api/screenr/${action}`, {
          method: "POST",
          headers: { ...sent, "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }),
        { params: Promise.resolve({ action }) },
      ),
  };
}
// The flag on the app's first screen read after launch or a return to the
// foreground.
const visit = { "Screenr-Visit": "1" };
const webDay = (user_id: string) => ({
  user_id,
  day: pacificToday(),
  web: true,
  ios: false,
});
async function activeDays() {
  return (
    await db.query(
      "SELECT to_jsonb(a) AS row FROM member_active_day a ORDER BY user_id,day",
    )
  ).rows.map((r) => r.row);
}
async function saves() {
  return (
    await db.query(
      "SELECT to_jsonb(s)-'id' AS row FROM want_to_watch_save s ORDER BY id",
    )
  ).rows.map((r) => r.row);
}
async function titles(...ids: number[]) {
  for (const id of ids)
    await db.query(
      `INSERT INTO title(id,kind,tmdb_id,name) VALUES($1,'movie',$2,$3) ON CONFLICT DO NOTHING`,
      [`movie:${id}`, id, `Telemetry Movie ${id}`],
    );
}

test("actions record one Pacific day per member with no page or time; background reads do not", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  const cookie = await cookieFor(ben);
  for (const [action, query] of [
    ["screen", "?path=%2F"],
    ["screen", "?path=%2Ftitles%2Fmovie%2F1"],
    ["notifications", ""],
    ["notifications", "?unread=true"],
  ])
    assert.equal((await get(cookie, action, query)).status, 200);
  assert.deepEqual(await activeDays(), []);

  assert.equal(
    (await post("reaction", cookie, { item: conversation, kind: "like" }))
      .status,
    200,
  );
  assert.equal(
    (
      await post("activity", cookie, {
        title: "movie:1",
        field: "recommended",
        value: true,
      })
    ).status,
    200,
  );
  // A rejected action still shows the member was active.
  assert.equal(
    (await post("comment", cookie, { conversation, body: "", spoiler: false }))
      .status,
    400,
  );
  assert.deepEqual(await activeDays(), [webDay(ben)]);

  // Submitting a title search is a member action.
  await db.query("DELETE FROM member_active_day");
  assert.equal((await get(cookie, "search", "?q=x")).status, 200);
  assert.deepEqual(await activeDays(), [webDay(ben)]);

  // Requests without a member session record nothing.
  await db.query("DELETE FROM member_active_day");
  await assertRouteError(
    await post("reaction", "", { item: conversation }),
    denied.signedOut,
  );
  assert.deepEqual(await activeDays(), []);
});

test("app visits and actions record the day and the client used; app polls record nothing", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  const phone = app(await bearerFor(ben));
  const appDay = { user_id: ben, day: pacificToday(), web: false, ios: true };
  const bothDay = { ...appDay, web: true };

  // Background polls, and a visit flag on any other read or with another
  // value, record nothing.
  assert.equal((await phone.get("screen", "?path=%2F")).status, 200);
  assert.equal((await phone.get("notifications", "", visit)).status, 200);
  assert.equal(
    (await phone.get("screen", "?path=%2F", { "Screenr-Visit": "0" })).status,
    200,
  );
  assert.deepEqual(await activeDays(), []);

  const first = await phone.get("screen", "?path=%2F", visit);
  assert.equal(first.status, 200);
  assert.deepEqual(await activeDays(), [appDay]);

  // A visit to an unchanged screen gets 304 and still records the day.
  await db.query("DELETE FROM member_active_day");
  const unchanged = await phone.get("screen", "?path=%2F", {
    ...visit,
    "If-None-Match": first.headers.get("ETag")!,
  });
  assert.equal(unchanged.status, 304);
  assert.deepEqual(await activeDays(), [appDay]);

  // App actions count as the app, and a day used on both clients shows both,
  // whichever came first.
  await db.query("DELETE FROM member_active_day");
  assert.equal(
    (await phone.post("reaction", { item: conversation, kind: "like" })).status,
    200,
  );
  assert.deepEqual(await activeDays(), [appDay]);
  const cookie = await cookieFor(ben);
  assert.equal(
    (await post("reaction", cookie, { item: conversation, kind: "like" }))
      .status,
    200,
  );
  assert.deepEqual(await activeDays(), [bothDay]);
  assert.equal((await phone.get("screen", "?path=%2F", visit)).status, 200);
  assert.deepEqual(await activeDays(), [bothDay]);
  await db.query("DELETE FROM member_active_day");
  assert.equal((await get(cookie, "search", "?q=x")).status, 200);
  assert.deepEqual(await activeDays(), [webDay(ben)]);
  assert.equal((await phone.get("screen", "?path=%2F", visit)).status, 200);
  assert.deepEqual(await activeDays(), [bothDay]);

  // Someone who has not finished setup records nothing.
  await db.query("DELETE FROM member_active_day");
  const { token } = await createInvitation(null);
  const newcomer = app(await bearerFor(await pending("newcomer", token)));
  assert.equal((await newcomer.get("screen", "?path=%2F", visit)).status, 403);
  assert.deepEqual(await activeDays(), []);
});

test("Want to watch saves record the surface and whether a direct friend recommends, never who", async () => {
  const { alice, ben, cam, outsider } = await setup();
  await titles(2, 3);
  const dana = await person("dana");
  await friend(alice, ben);
  await friend(alice, dana);
  await changeRelationship(alice, cam, "request");
  const cookies = new Map<string, string>();
  const save = async (
    member: string,
    title: string,
    value: boolean,
    surface?: unknown,
  ) => {
    if (!cookies.has(member)) cookies.set(member, await cookieFor(member));
    return post("activity", cookies.get(member)!, {
      title,
      field: "want_to_watch",
      value,
      surface,
    });
  };
  const today = pacificToday();
  const row = (
    user_id: string,
    title_id: string,
    surface: string | null,
    friend_recommending: boolean,
  ) => ({
    user_id,
    title_id,
    saved_on: today,
    surface,
    friend_recommending,
    followed_through: false,
  });

  assert.equal(
    (await save(ben, "movie:1", true, "friend_recommendation")).status,
    200,
  );
  // Repeating an active save or removing it records nothing.
  assert.equal(
    (await save(ben, "movie:1", true, "friend_recommendation")).status,
    200,
  );
  assert.equal((await save(ben, "movie:1", false, "title")).status, 200);
  assert.equal((await save(ben, "movie:1", true, "title")).status, 200);
  // A pending friend request is not a friendship, and old clients send no surface.
  assert.equal((await save(cam, "movie:1", true, "title")).status, 200);
  assert.equal((await save(outsider, "movie:1", true)).status, 200);
  // Only an active Recommend from someone else counts.
  await updateTitleActivity(alice, "movie:2", "want_to_watch", true);
  await updateTitleActivity(dana, "movie:3", "recommended", true);
  await updateTitleActivity(alice, "movie:3", "recommended", true);
  await updateTitleActivity(alice, "movie:3", "recommended", false);
  assert.equal((await save(dana, "movie:2", true, "friend_entry")).status, 200);
  assert.equal(
    (await save(dana, "movie:3", true, "suggestion_recommendation")).status,
    200,
  );
  // The iPhone app's Add to Want to watch shortcut reports its own surface.
  assert.equal((await save(outsider, "movie:2", true, "shortcut")).status, 200);
  // So does the For you tab, where the member's own AI agent recommends.
  assert.equal((await save(cam, "movie:3", true, "for_you")).status, 200);
  assert.equal((await save(ben, "movie:2", true, "not-a-surface")).status, 400);
  assert.equal(
    (
      await post("activity", cookies.get(ben)!, {
        title: "movie:3",
        field: "recommended",
        value: true,
        surface: "title",
      })
    ).status,
    200,
  );

  // Each row holds exactly the saver, title, Pacific date, surface, a
  // yes-or-no friend recommendation, never the recommending friend, and
  // whether the saver later chose a watch status.
  assert.deepEqual(await saves(), [
    row(ben, "movie:1", "friend_recommendation", true),
    row(ben, "movie:1", "title", true),
    row(cam, "movie:1", "title", false),
    row(outsider, "movie:1", null, false),
    row(alice, "movie:2", null, false),
    row(dana, "movie:2", "friend_entry", false),
    row(dana, "movie:3", "suggestion_recommendation", false),
    row(outsider, "movie:2", "shortcut", false),
    row(cam, "movie:3", "for_you", false),
  ]);
  const feed = await db.query(
    "SELECT 1 FROM feed_item WHERE owner_id=$1 AND title_id='movie:2' AND active",
    [ben],
  );
  assert.equal(feed.rowCount, 0);
});

async function members(...names: string[]) {
  const ids: string[] = [];
  for (const name of names) ids.push(await person(name));
  return ids;
}

// A comment at a fixed time on a feed item or standalone comment entry, or a
// reply to the comment `root`.
async function comment(
  entry: string,
  author: string,
  at: string,
  root?: string,
) {
  return (
    await db.query(
      `INSERT INTO comment(feed_item_id,title_comment_id,conversation_id,author_id,body,created_at,root_id)
      SELECT f.id,t.id,coalesce(f.conversation_id,t.conversation_id),$2,'Fixture comment',$3,$4::bigint
      FROM (SELECT $1::uuid AS id) e
      LEFT JOIN feed_item f ON f.id=e.id LEFT JOIN title_comment t ON t.id=e.id
      RETURNING id::text`,
      [entry, author, at, root ?? null],
    )
  ).rows[0].id as string;
}

// The fixed-date reports below use weeks that ended in 2025, so whatever
// today is, none of them is in progress and nothing the app records today
// falls inside them. Keep new fixed dates in the past for the same reason.

test("weekly returns use Monday-to-Sunday Pacific weeks and count the week before the range", async () => {
  const [alice, ben, cam, dana, erin] = await members(
    "alice",
    "ben",
    "cam",
    "dana",
    "erin",
  );
  for (const [user, day, web, ios] of [
    [dana, "2025-10-19", false, true],
    [dana, "2025-10-20", true, false],
    [alice, "2025-10-26", false, true],
    [alice, "2025-10-27", true, true],
    [cam, "2025-10-27", true, false],
    [cam, "2025-10-29", false, true],
    [ben, "2025-11-02", true, false],
    [ben, "2025-11-03", false, true],
    [cam, "2025-11-09", false, true],
    [erin, "2025-11-10", true, true],
  ] as const)
    await db.query(
      "INSERT INTO member_active_day(user_id,day,web,ios) VALUES($1,$2,$3,$4)",
      [user, day, web, ios],
    );
  const weeks = await usageReport({ weeks: 3, through: "2025-11-09" });
  assert.deepEqual(
    weeks.map((w) => [
      w.week,
      w.inProgress,
      w.activeMembers,
      w.activePreviousWeek,
    ]),
    [
      ["2025-10-20", false, 2, 1],
      ["2025-10-27", false, 3, 1],
      ["2025-11-03", false, 2, 2],
    ],
  );
  // A member who used the website and the app in the same week, on one day
  // or on different days, counts as both.
  assert.deepEqual(
    weeks.map((w) => [w.week, w.webOnly, w.appOnly, w.webAndApp]),
    [
      ["2025-10-20", 1, 1, 0],
      ["2025-10-27", 1, 0, 2],
      ["2025-11-03", 0, 2, 0],
    ],
  );
  // Any day selects its whole week; the current week is marked in progress.
  const [current] = await usageReport({ weeks: 1 });
  assert.equal(current.inProgress, true);
  const monday = (
    await db.query(
      "SELECT date_trunc('week',(now() AT TIME ZONE 'America/Los_Angeles')::date::timestamp)::date::text AS monday",
    )
  ).rows[0].monday;
  assert.equal(current.week, monday);
  assert.deepEqual(
    (await usageReport({ weeks: 1, through: "2025-10-29" })).map((w) => w.week),
    ["2025-10-27"],
  );
  await assert.rejects(usageReport({ weeks: 0 }), {
    message: "Choose 1 to 104 weeks.",
  });
  await assert.rejects(usageReport({ weeks: 1, through: "next week" }), {
    message: "Give the last week as a date, such as 2026-10-12.",
  });
});

test("saves report observed and inferred lines and their follow-through once per member and title in each save's Pacific week", async () => {
  const [ben, cam, dana, erin, frank] = await members(
    "ben",
    "cam",
    "dana",
    "erin",
    "frank",
  );
  await titles(1, 2);
  // The last column marks a save the member later followed with Watching,
  // Caught up, or Finished, whenever that happened.
  for (const [user, title, day, surface, recommending, followed] of [
    [ben, "movie:1", "2025-10-27", "friend_recommendation", true, true],
    [ben, "movie:1", "2025-10-28", "friend_recommendation", true, false],
    [cam, "movie:1", "2025-11-02", "title", true, true],
    [dana, "movie:2", "2025-10-31", "suggestion_recommendation", false, false],
    [erin, "movie:2", "2025-11-01", "friend_entry", false, true],
    [frank, "movie:1", "2025-10-29", null, true, false],
    [ben, "movie:2", "2025-11-03", "friends_recommend", true, true],
    [cam, "movie:2", "2025-11-04", "watch_together", false, false],
    // No friend's recommendation led to a For you save, so it isn't observed.
    [frank, "movie:2", "2025-11-05", "for_you", false, false],
    [dana, "movie:1", "2025-11-09", "suggestion", false, true],
    [erin, "movie:1", "2025-11-10", "friend_recommendation", true, true],
  ] as const)
    await db.query(
      `INSERT INTO want_to_watch_save(user_id,title_id,saved_on,surface,friend_recommending,followed_through)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [user, title, day, surface, recommending, followed],
    );
  const weeks = await usageReport({ weeks: 3, through: "2025-11-09" });
  assert.deepEqual(
    weeks.map((w) => [w.week, w.saves, w.observedSaves, w.inferredSaves]),
    [
      ["2025-10-20", 0, 0, 0],
      ["2025-10-27", 5, 2, 3],
      ["2025-11-03", 4, 1, 1],
    ],
  );
  // A Sunday save stays in its week, and a member and title saved twice in
  // a week count once when either save was followed.
  assert.deepEqual(
    weeks.map((w) => [
      w.week,
      w.followedSaves,
      w.followedObserved,
      w.followedInferred,
    ]),
    [
      ["2025-10-20", 0, 0, 0],
      ["2025-10-27", 3, 1, 2],
      ["2025-11-03", 2, 1, 1],
    ],
  );
});

test("a save follows through only when the same member later marks Watching, Caught up, or Finished", async () => {
  const [alice, ben, cam, dana] = await members("alice", "ben", "cam", "dana");
  await titles(1, 2, 3);
  await db.query(
    "INSERT INTO title(id,kind,tmdb_id,name) VALUES('tv:4','tv',4,'Telemetry Show 4') ON CONFLICT DO NOTHING",
  );
  for (const member of [ben, cam, dana]) await friend(alice, member);
  for (const title of ["movie:1", "movie:2", "tv:4"])
    await updateTitleActivity(alice, title, "recommended", true);
  const save = (member: string, title: string, surface: string) =>
    updateWatchStatus(member, title, "want_to_watch", null, surface);

  // A status chosen before the save does not follow it, and neither does
  // another member's status for the same title.
  await updateWatchStatus(ben, "movie:1", "watching");
  await save(ben, "movie:1", "friend_recommendation");
  await updateWatchStatus(cam, "movie:1", "finished");
  // Stopped watching alone is not follow-through.
  await save(ben, "movie:2", "title");
  await updateWatchStatus(ben, "movie:2", "stopped");
  // Watching counts even when the member stops afterward.
  await save(cam, "movie:2", "friend_recommendation");
  await updateWatchStatus(cam, "movie:2", "watching");
  await updateWatchStatus(cam, "movie:2", "stopped");
  await save(cam, "tv:4", "suggestion_recommendation");
  await updateWatchStatus(cam, "tv:4", "caught_up");
  // Finished follows the save before it; saving again starts a new save.
  await save(dana, "movie:3", "title");
  await updateWatchStatus(dana, "movie:3", "finished");
  await save(dana, "movie:3", "title");

  assert.deepEqual(
    (
      await db.query(
        "SELECT user_id,title_id,followed_through FROM want_to_watch_save ORDER BY id",
      )
    ).rows,
    [
      { user_id: ben, title_id: "movie:1", followed_through: false },
      { user_id: ben, title_id: "movie:2", followed_through: false },
      { user_id: cam, title_id: "movie:2", followed_through: true },
      { user_id: cam, title_id: "tv:4", followed_through: true },
      { user_id: dana, title_id: "movie:3", followed_through: true },
      { user_id: dana, title_id: "movie:3", followed_through: false },
    ],
  );
  const [week] = await usageReport({ weeks: 1 });
  assert.deepEqual(
    [week.saves, week.observedSaves, week.inferredSaves],
    [5, 3, 4],
  );
  assert.deepEqual(
    [week.followedSaves, week.followedObserved, week.followedInferred],
    [3, 2, 2],
  );
});

test("migration 021 marks saves followed by a current Watching, Caught up, or Finished status", async () => {
  const [ben, cam, dana] = await members("ben", "cam", "dana");
  await titles(1, 2);
  const save = (member: string, title: string) =>
    updateWatchStatus(member, title, "want_to_watch", null, "title");
  await save(ben, "movie:1");
  await updateWatchStatus(ben, "movie:1", "watching");
  await save(ben, "movie:2");
  await updateWatchStatus(ben, "movie:2", "stopped");
  await updateWatchStatus(cam, "movie:1", "finished");
  await save(cam, "movie:1");
  await save(dana, "movie:1");
  await updateWatchStatus(dana, "movie:1", null);
  await save(dana, "movie:1");
  await updateWatchStatus(dana, "movie:1", "finished");
  // Saves from the previous release start unfollowed.
  await db.query("UPDATE want_to_watch_save SET followed_through=false");

  // Rerunning the migration changes nothing more.
  const migration = await readFile(
    resolve(root, "db/021-save-follow-through.sql"),
    "utf8",
  );
  for (let run = 0; run < 2; run++) {
    await db.query(migration);
    assert.deepEqual(
      (
        await db.query(
          "SELECT user_id,title_id,followed_through FROM want_to_watch_save ORDER BY id",
        )
      ).rows,
      [
        { user_id: ben, title_id: "movie:1", followed_through: true },
        { user_id: ben, title_id: "movie:2", followed_through: false },
        { user_id: cam, title_id: "movie:1", followed_through: false },
        { user_id: dana, title_id: "movie:1", followed_through: true },
        { user_id: dana, title_id: "movie:1", followed_through: true },
      ],
    );
  }
});

test("conversation measures count two-person, back-and-forth, and repeat activity at Pacific week boundaries", async () => {
  const [alice, ben, cam, dana] = await members("alice", "ben", "cam", "dana");
  await titles(1, 2);
  await friend(alice, ben);
  await friend(cam, ben);
  await friend(dana, ben);
  const recommendation = await updateTitleActivity(
    alice,
    "movie:1",
    "recommended",
    true,
  );
  const wanted = await updateTitleActivity(
    dana,
    "movie:1",
    "want_to_watch",
    true,
  );
  const standaloneId = await createTitleComment(
    cam,
    "movie:2",
    "Anyone seen this?",
    false,
  );
  await db.query(
    "UPDATE feed_item SET created_at='2025-10-21T12:00:00Z' WHERE id IN ($1,$2)",
    [recommendation, wanted],
  );
  await db.query(
    "UPDATE title_comment SET created_at='2025-10-21T12:00:00Z' WHERE id=$1",
    [standaloneId],
  );
  // Daylight saving time ends on Sunday, November 2, 2025, so the week of
  // October 27 ends at 08:00 UTC rather than 07:00 UTC.
  await comment(recommendation, ben, "2025-11-03T07:59:59Z");
  await comment(recommendation, alice, "2025-11-03T08:00:00Z");
  await comment(standaloneId, cam, "2025-10-28T12:00:00Z");
  const removed = await comment(standaloneId, ben, "2025-11-04T12:00:00Z");
  await removeComment(ben, removed);
  await comment(wanted, ben, "2025-10-27T06:59:59Z");
  await comment(wanted, ben, "2025-10-27T07:00:00Z");
  await comment(wanted, dana, "2025-10-29T12:00:00Z");
  await comment(wanted, ben, "2025-10-30T12:00:00Z");

  const weeks = await usageReport({ weeks: 3, through: "2025-11-09" });
  assert.deepEqual(
    weeks.map((w) => [
      w.week,
      w.conversations,
      w.backAndForth,
      w.repeatCommenters,
    ]),
    [
      ["2025-10-20", 1, 0, 0],
      ["2025-10-27", 2, 1, 1],
      ["2025-11-03", 2, 1, 1],
    ],
  );
});

test("back-and-forth needs a return strictly after another person's post and counts from the week it completes", async () => {
  const [alice, ben] = await members("alice", "ben");
  await titles(1);
  const recommendation = await updateTitleActivity(
    alice,
    "movie:1",
    "recommended",
    true,
  );
  await db.query(
    "UPDATE feed_item SET created_at='2025-10-21T12:00:00Z' WHERE id=$1",
    [recommendation],
  );
  // Posts at the same instant are neither before nor after each other, so
  // neither person has returned after the other's post until Alice's last
  // reply, the next week.
  await comment(recommendation, ben, "2025-10-21T12:00:00Z");
  await comment(recommendation, alice, "2025-10-22T12:00:00Z");
  await comment(recommendation, ben, "2025-10-22T12:00:00Z");
  await comment(recommendation, alice, "2025-10-28T12:00:00Z");

  const weeks = await usageReport({ weeks: 3, through: "2025-11-09" });
  assert.deepEqual(
    weeks.map((w) => [w.week, w.conversations, w.backAndForth]),
    [
      ["2025-10-20", 1, 0],
      ["2025-10-27", 1, 1],
      ["2025-11-03", 0, 0],
    ],
  );
});

test("authorless comments count in no figure, with or without demo members", async () => {
  const [alice, ben, dee, demo] = await members("alice", "ben", "dee", "demo");
  await titles(1);
  const recommendation = await updateTitleActivity(
    alice,
    "movie:1",
    "recommended",
    true,
  );
  await db.query(
    "UPDATE feed_item SET created_at='2025-10-21T12:00:00Z' WHERE id=$1",
    [recommendation],
  );
  await comment(recommendation, ben, "2025-10-22T12:00:00Z");
  // Dee's comment is the only one in the week of October 27. Ben's reply the
  // next week remains, so erasing her account, as deletion does, keeps the
  // comment as an authorless placeholder.
  const kept = await comment(recommendation, dee, "2025-10-28T12:00:00Z");
  await comment(recommendation, ben, "2025-11-04T12:00:00Z", kept);
  await transaction((client) => eraseAccounts(client, [dee]));
  assert.deepEqual(
    (await db.query("SELECT author_id FROM comment WHERE id=$1", [kept])).rows,
    [{ author_id: null }],
  );

  const figures = async () =>
    (await usageReport({ weeks: 3, through: "2025-11-09" })).map((w) => [
      w.week,
      w.conversations,
      w.backAndForth,
      w.repeatCommenters,
    ]);
  const expected = [
    ["2025-10-20", 1, 0, 0],
    ["2025-10-27", 0, 0, 0],
    ["2025-11-03", 1, 0, 1],
  ];
  assert.deepEqual(await figures(), expected);
  // A demo member who posted nothing here changes none of it.
  await db.query("UPDATE profile SET demo=true WHERE user_id=$1", [demo]);
  assert.deepEqual(await figures(), expected);
});

test("npm run report:usage prints weekly totals without identifying members", async () => {
  const [alice, ben] = await members("reportalice", "reportben");
  await titles(1);
  await friend(alice, ben);
  const recommendation = await updateTitleActivity(
    alice,
    "movie:1",
    "recommended",
    true,
  );
  await db.query(
    "UPDATE feed_item SET created_at='2025-10-21T12:00:00Z' WHERE id=$1",
    [recommendation],
  );
  // A day recorded without a client, as before the client split, is a
  // website day.
  await db.query("INSERT INTO member_active_day(user_id,day) VALUES($1,$2)", [
    alice,
    "2025-10-29",
  ]);
  for (const [user, day, web] of [
    [ben, "2025-10-29", false],
    [ben, "2025-11-04", true],
  ] as const)
    await db.query(
      "INSERT INTO member_active_day(user_id,day,web,ios) VALUES($1,$2,$3,true)",
      [user, day, web],
    );
  await db.query(
    `INSERT INTO want_to_watch_save(user_id,title_id,saved_on,surface,friend_recommending,followed_through)
    VALUES($1,'movie:1','2025-10-29','friend_recommendation',true,true),
      ($1,'movie:1','2025-11-04','title',true,false)`,
    [ben],
  );
  await db.query(
    `INSERT INTO comment(feed_item_id,conversation_id,author_id,body,created_at)
    SELECT id,conversation_id,$2,'Report fixture','2025-10-30T12:00:00Z' FROM feed_item WHERE id=$1`,
    [recommendation, ben],
  );
  const { stdout } = await execute(
    "npm",
    [
      "run",
      "--silent",
      "report:usage",
      "--",
      "--weeks",
      "2",
      "--through",
      "2025-11-09",
    ],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    },
  );
  assert.equal(
    stdout,
    `Screenr usage for the 2 weeks starting 2025-10-27
Weeks run Monday through Sunday, Pacific time. Totals only.

Members who return each week
Week of     Active members  Also active the week before
2025-10-27               2                            0
2025-11-03               1                            1

Where active members used Screenr
Week of     Website only  iPhone app only  Both
2025-10-27             1                1     0
2025-11-03             0                0     1
Both: the website and the iPhone app in the same week.

Want to watch saves from friends' recommendations
Week of     Saves  Observed  Inferred
2025-10-27      1         1         1
2025-11-03      1         0         1
Observed: saved where a friend's recommendation was shown.
Inferred: saved while a direct friend was recommending the title.

Those saves later marked Watching, Caught up, or Finished
Week of     Saves  Observed  Inferred
2025-10-27      1         1         1
2025-11-03      0         0         0
Each save counts in its own week once the same member marks that title.
Stopped watching alone does not count.

Conversations with at least two people
Week of     Conversations  Back-and-forth  Repeat commenters
2025-10-27              1               0                  0
2025-11-03              0               0                  0
`,
  );
  for (const value of [
    alice,
    ben,
    "reportalice",
    "reportben",
    "Telemetry Movie",
  ])
    assert.ok(!stdout.includes(value));
});

test("worker cleanup deletes active days and saves, with their follow-through, older than 12 months and keeps conversations", async () => {
  const { alice, ben, conversation } = await setup();
  await friend(alice, ben);
  await addComment(ben, conversation, "Old talk", false);
  await db.query("UPDATE comment SET created_at=now()-interval '3 years'");
  const { cutoff } = (
    await db.query(
      `SELECT (((now() AT TIME ZONE 'America/Los_Angeles') - interval '12 months')::date)::text AS cutoff`,
    )
  ).rows[0];
  for (const offset of [-400, -1, 0, 1, 30]) {
    await db.query(
      "INSERT INTO member_active_day(user_id,day) VALUES($1,$2::date+$3::int)",
      [ben, cutoff, offset],
    );
    await db.query(
      `INSERT INTO want_to_watch_save(user_id,title_id,saved_on,surface,friend_recommending,followed_through)
      VALUES($1,'movie:1',$2::date+$3::int,'title',true,true)`,
      [ben, cutoff, offset],
    );
  }
  await pruneUsage();
  const kept = (
    await db.query(
      `SELECT (SELECT array_agg(day-$1::date ORDER BY day) FROM member_active_day) AS days,
        (SELECT array_agg(saved_on-$1::date ORDER BY saved_on) FROM want_to_watch_save WHERE followed_through) AS saves,
        (SELECT count(*)::int FROM comment) AS comments`,
      [cutoff],
    )
  ).rows[0];
  assert.deepEqual(kept, { days: [0, 1, 30], saves: [0, 1, 30], comments: 1 });
});
