import { test, afterEach, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  useDatabase,
  db,
  person,
  friend,
  bearerFor,
  captureFailures,
  failureEvents,
  assertRouteError,
} from "./social-fixture";
import {
  action,
  makeKey,
  read,
  readAll,
  send,
  v1,
  withKey,
} from "./member-api-fixture";

// The titles a member's own AI agent recommends to them
// (docs/data-and-access.md#recommendations, issue #935): the agent adds,
// edits, withdraws, and reads them with the member's key alone, and the
// member dismisses them and writes notes on them in the apps.

const { refillRequestLimits } = await import("../../src/server/request-limits");
const { settleAll } = await import("../../src/server/db");
const { addRecommendations, dismissRecommendation } =
  await import("../../src/server/recommendations");
const { updateTitleActivity, updateWatchStatus } =
  await import("../../src/server/title-actions");
const { saveReview, removeReview } = await import("../../src/server/reviews");
useDatabase();
afterEach(() => {
  mock.restoreAll();
  refillRequestLimits();
});

const path = "/me/recommendations";

// Alice, with her key and her app session, and stored movies 1 to `count`.
async function alice(count: number) {
  await db.query(
    `INSERT INTO title(id,kind,tmdb_id,name,release_date)
    SELECT 'movie:'||n,'movie',n,'Movie '||n,(2000+n)||'-06-01' FROM generate_series(1,$1) n`,
    [count],
  );
  const id = await person("alice");
  const token = await bearerFor(id);
  return { id, token, key: (await makeKey(id, token)).key };
}
const movies = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => ({
    title: `movie:${from + index}`,
  }));
// The results of adding `recommendations`, which `key` always gets 200 for.
async function add(key: string, recommendations: object[]) {
  const { results } = await send(key, "POST", path, { recommendations });
  assert.equal(results.length, recommendations.length);
  return results as any[];
}
// An app action that answers `{ok: true}`.
async function app(token: string, name: string, body: object) {
  const response = await action(name, token, body);
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { ok: true });
}
// Moves every recommendation's times back by `hours`.
async function age(hours: number) {
  await db.query("ALTER TABLE recommendation DISABLE TRIGGER USER");
  await db.query(
    `UPDATE recommendation SET created_at=created_at-$1*interval '1 hour',
      updated_at=updated_at-$1*interval '1 hour',ended_at=ended_at-$1*interval '1 hour'`,
    [hours],
  );
  await db.query("ALTER TABLE recommendation ENABLE TRIGGER USER");
}
const outcomes = (results: any[]) =>
  results.map((item) => item.code ?? item.result);
const stored = async () =>
  (await db.query("SELECT count(*)::int AS n FROM recommendation")).rows[0].n;

// A stand-in for TMDB, which knows movies up to 899 and answers 500 for
// movie 999, and what it was asked.
function tmdb(t: TestContext) {
  process.env.TMDB_READ_TOKEN = "recommendations-token";
  t.after(() => delete process.env.TMDB_READ_TOKEN);
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const id = Number(new URL(String(input)).pathname.split("/").at(-1));
    asked.push(`movie:${id}`);
    if (id === 999) return new Response(null, { status: 500 });
    if (id > 899) return new Response(null, { status: 404 });
    return Response.json({
      id,
      title: `Movie ${id}`,
      release_date: "2020-01-01",
      release_dates: { results: [] },
      external_ids: {},
      credits: { cast: [], crew: [] },
      videos: { results: [] },
    });
  });
  return asked;
}

test("an agent adds any title, with a result for each and the member's own answers to it", async (t) => {
  const asked = tmdb(t);
  const { id, key } = await alice(4);
  // Movie 1 is one she finished, loved, and recommends, and Movie 2 one she
  // ruled out.
  await updateTitleActivity(id, "movie:1", "recommended", true);
  await updateWatchStatus(id, "movie:1", "finished");
  await saveReview(id, "movie:1", 5, "Loved it.", false);
  await updateWatchStatus(id, "movie:2", "not_interested");
  const printed = captureFailures(t);
  const results = await add(key, [
    { title: "movie:1", reason: "  A sequel is out.\nSee it again.  " },
    { title: "movie:2", reason: " " },
    { title: "movie:3", reason: "x".repeat(281) },
    { title: "movie:4", reason: 7 },
    { title: "movie:500", reason: null },
    { title: "movie:900" },
    { title: "film:1" },
    { title: "movie:999" },
  ]);
  assert.deepEqual(outcomes(results), [
    "added",
    "added",
    "INVALID_REASON",
    "INVALID_REASON",
    "added",
    "TITLE_NOT_FOUND",
    "TITLE_NOT_FOUND",
    "TITLE_UNAVAILABLE",
  ]);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
  // Only titles never stored are looked up.
  assert.deepEqual(asked.sort(), ["movie:500", "movie:900", "movie:999"]);
  const { recommendation, ...first } = results[0];
  const viewer = { status: "finished", recommended: true, rating: 5 };
  assert.deepEqual(first, {
    titleId: "movie:1",
    result: "added",
    viewer,
    earlier: [],
  });
  assert.match(recommendation.id, /^\d+$/);
  assert.equal(recommendation.updatedAt, recommendation.createdAt);
  assert.deepEqual(
    { ...recommendation, id: "", createdAt: "", updatedAt: "" },
    {
      id: "",
      title: {
        id: "movie:1",
        name: "Movie 1",
        year: 2001,
        kind: "movie",
        tmdbId: 1,
      },
      source: "agent",
      reason: "A sequel is out.\nSee it again.",
      state: "waiting",
      note: null,
      viewer,
      createdAt: "",
      updatedAt: "",
      endedAt: null,
    },
  );
  assert.equal(results[1].recommendation.reason, null);
  assert.equal(results[1].viewer.status, "not_interested");
  const none = { status: null, recommended: false, rating: null };
  assert.deepEqual(results[2], {
    titleId: "movie:3",
    result: "refused",
    code: "INVALID_REASON",
    error: "A reason must contain at most 280 characters.",
    recommendation: null,
    viewer: none,
    earlier: [],
  });
  assert.deepEqual(results[5], {
    titleId: "movie:900",
    result: "refused",
    code: "TITLE_NOT_FOUND",
    error: "Title not found.",
    recommendation: null,
    viewer: none,
    earlier: [],
  });
  assert.deepEqual(
    (await readAll(key, path)).map((item) => item.title.id).sort(),
    ["movie:1", "movie:2", "movie:500"],
  );
});

test("a request to add is a list of 1 to 20 titles, refused whole otherwise", async () => {
  const { key } = await alice(21);
  for (const recommendations of [
    undefined,
    "movie:1",
    [],
    [null],
    ["movie:1"],
    [{ title: "movie:1" }, { reason: "No title." }],
    movies(1, 21),
  ])
    await assertRouteError(
      await v1(path, withKey(key), "POST", { recommendations }),
      {
        status: 400,
        message: "Send 1 to 20 recommendations, each with a title.",
      },
    );
  assert.equal(await stored(), 0);
  // A full request fits however its text is encoded: here each reason's
  // characters take 6 bytes, as a JSON writer that escapes them sends.
  const escaped = JSON.stringify({
    recommendations: movies(1, 20).map((item) => ({
      ...item,
      reason: "’".repeat(280),
    })),
  }).replaceAll("’", "\\u2019");
  const raw = (body: string) =>
    v1(path, withKey(key), "POST", new TextEncoder().encode(body));
  const response = await raw(escaped);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(await stored(), 20);
  await assertRouteError(await raw(escaped.padEnd(40_001)), {
    status: 413,
    message: "Request too large.",
  });
});

test("a title already waiting keeps one recommendation and takes the new reason", async () => {
  const { key } = await alice(1);
  const reason = async () => {
    const items = await readAll(key, path);
    assert.equal(items.length, 1);
    return items[0].reason;
  };
  const again = async (item: object) => {
    const [result] = await add(key, [{ title: "movie:1", ...item }]);
    assert.equal(result.result, "already_waiting");
    assert.equal(result.recommendation.reason, await reason());
  };
  assert.deepEqual(
    outcomes(
      await add(key, [
        { title: "movie:1", reason: "First." },
        { title: "movie:1", reason: "Second." },
      ]),
    ),
    ["added", "already_waiting"],
  );
  assert.equal(await reason(), "Second.");
  await again({});
  assert.equal(await reason(), "Second.");
  await again({ reason: null });
  assert.equal(await reason(), null);
});

test("at most 20 are new in any 24 hours, which editing never counts toward and withdrawing never frees", async (t) => {
  const asked = tmdb(t);
  const { key } = await alice(25);
  await add(key, movies(1, 1));
  await age(20);
  assert.deepEqual(outcomes(await add(key, movies(2, 21))), [
    ...Array(19).fill("added"),
    "DAILY_RECOMMENDATION_LIMIT_REACHED",
  ]);
  const [first] = (await readAll(key, path, 200)).slice(-1);
  assert.equal(first.title.id, "movie:1");
  // The oldest of the 20 is 20 hours old, so the next can come in 4.
  const [refused] = await add(key, movies(22, 22));
  const next =
    /^Screenr takes at most 20 new recommendations in any 24 hours\. It takes the next from (\S+Z)\.$/.exec(
      refused.error,
    )?.[1];
  assert.ok(next, refused.error);
  const early = Date.parse(next) - Date.parse(first.createdAt) - 86_400_000;
  assert.ok(early > 0 && early <= 1000, next);

  // A new reason counts toward nothing, for a title sent again or edited.
  assert.deepEqual(
    outcomes(await add(key, [{ title: "movie:2", reason: "Sent again." }])),
    ["already_waiting"],
  );
  await send(key, "PATCH", `${path}/${first.id}`, { reason: "Edited." });
  await send(key, "DELETE", `${path}/${first.id}`);
  // A title never stored isn't looked up while none can be added.
  assert.deepEqual(outcomes(await add(key, [{ title: "movie:500" }])), [
    "DAILY_RECOMMENDATION_LIMIT_REACHED",
  ]);
  assert.deepEqual(asked, []);

  // Once the oldest is a day old, there's room for one.
  await age(4.1);
  assert.deepEqual(outcomes(await add(key, movies(22, 23))), [
    "added",
    "DAILY_RECOMMENDATION_LIMIT_REACHED",
  ]);
});

test("at most 50 wait at once, until one is dismissed or withdrawn", async () => {
  const { key, token } = await alice(60);
  for (const [from, to] of [
    [1, 20],
    [21, 40],
    [41, 49],
  ]) {
    await add(key, movies(from, to));
    await age(25);
  }
  const results = await add(key, movies(50, 51));
  assert.deepEqual(outcomes(results), [
    "added",
    "WAITING_RECOMMENDATION_LIMIT_REACHED",
  ]);
  assert.equal(
    results[1].error,
    "The list holds at most 50 waiting recommendations. It takes more once some are dismissed or withdrawn.",
  );
  // A status takes none off the list.
  await send(key, "PUT", "/titles/movie:50/status", { status: "finished" });
  assert.deepEqual(outcomes(await add(key, movies(51, 51))), [
    "WAITING_RECOMMENDATION_LIMIT_REACHED",
  ]);
  const listed = await readAll(key, path, 200);
  await app(token, "dismiss-recommendation", { id: listed[0].id });
  await send(key, "DELETE", `${path}/${listed[1].id}`);
  assert.deepEqual(outcomes(await add(key, movies(51, 53))), [
    "added",
    "added",
    "WAITING_RECOMMENDATION_LIMIT_REACHED",
  ]);
});

// A key runs one request at a time, but one that its client abandoned runs on
// beside the next (docs/data-and-access.md#api-key-limits).
test("requests that overlap pass neither limit, nor do dismissed titles added again", async () => {
  const { id } = await alice(40);
  // How many of 40 titles four requests at once add.
  const added = async () =>
    (
      await settleAll(
        [1, 11, 21, 31].map((from) =>
          addRecommendations(id, movies(from, from + 9)),
        ),
      )
    )
      .flat()
      .filter((outcome) => outcome.result === "added").length;
  const waiting = async () =>
    (
      await db.query<{ id: string }>(
        "SELECT id::text FROM recommendation WHERE state='waiting' ORDER BY id DESC",
      )
    ).rows;
  const dismiss = async (count: number) => {
    for (const recommendation of (await waiting()).slice(0, count))
      await dismissRecommendation(id, recommendation.id);
  };
  assert.equal(await added(), 20);
  assert.equal((await waiting()).length, 20);
  // Dismissing them makes room in the list, but none in the day.
  await dismiss(20);
  assert.equal(await added(), 0);
  assert.equal(await stored(), 20);

  // With 45 others waiting, only five more fit, whatever the day allows.
  await age(25);
  await db.query(
    `WITH other AS (
      INSERT INTO title(id,kind,tmdb_id,name)
      SELECT 'tv:'||n,'tv',n,'Show '||n FROM generate_series(1,45) n RETURNING id
    )
    INSERT INTO recommendation(user_id,title_id,source,created_at)
    SELECT $1,id,'agent',now()-interval '2 days' FROM other`,
    [id],
  );
  assert.equal(await added(), 5);
  assert.equal((await waiting()).length, 50);
});

test("only dismissing or withdrawing one makes it past, and the title can come back", async () => {
  const { id, key, token } = await alice(2);
  const [{ recommendation }] = await add(key, [
    { title: "movie:1", reason: "It’s short." },
  ]);
  const only = async () => {
    const items = await readAll(key, path);
    assert.equal(items.length, 1);
    return items[0];
  };
  // Nothing she does with the title moves it or edits it; the list shows
  // where she stands.
  for (const [change, viewer] of [
    [
      () => updateWatchStatus(id, "movie:1", "want_to_watch"),
      { status: "want_to_watch", recommended: false, rating: null },
    ],
    [
      () => updateWatchStatus(id, "movie:1", "finished"),
      { status: "finished", recommended: false, rating: null },
    ],
    [
      () => updateTitleActivity(id, "movie:1", "recommended", true),
      { status: "finished", recommended: true, rating: null },
    ],
    [
      () => saveReview(id, "movie:1", 4, "Good.", false),
      { status: "finished", recommended: true, rating: 4 },
    ],
    [
      () => removeReview(id, "movie:1"),
      { status: "finished", recommended: true, rating: null },
    ],
    [
      () => updateWatchStatus(id, "movie:1", "not_interested"),
      { status: "not_interested", recommended: false, rating: null },
    ],
  ] as const) {
    await change();
    assert.deepEqual(await only(), { ...recommendation, viewer });
  }
  // So does a note, which is an edit.
  await app(token, "recommendation-note", {
    id: recommendation.id,
    note: "  Maybe this weekend.  ",
  });
  const noted = await only();
  assert.equal(noted.note, "Maybe this weekend.");
  assert.equal(noted.state, "waiting");
  assert.equal(noted.endedAt, null);

  await app(token, "dismiss-recommendation", { id: recommendation.id });
  const dismissed = await only();
  assert.equal(dismissed.state, "dismissed");
  assert.equal(dismissed.endedAt, dismissed.updatedAt);
  assert.equal(dismissed.note, "Maybe this weekend.");
  // Once past, it stays as it ended, whoever ends it again, with its reason;
  // only her note changes.
  await app(token, "dismiss-recommendation", { id: recommendation.id });
  assert.deepEqual(
    await send(key, "DELETE", `${path}/${recommendation.id}`),
    dismissed,
  );
  await assertRouteError(
    await v1(`${path}/${recommendation.id}`, withKey(key), "PATCH", {
      reason: "Try again.",
    }),
    {
      status: 400,
      message:
        "Only a waiting recommendation’s reason can change. This one was dismissed or withdrawn.",
      code: "RECOMMENDATION_NOT_WAITING",
    },
  );
  assert.deepEqual(await only(), dismissed);
  await app(token, "recommendation-note", {
    id: recommendation.id,
    note: "Too slow for me.",
  });

  // The title comes back as a new one, and the answer names the old one,
  // with her note.
  const past = await only();
  assert.equal(past.note, "Too slow for me.");
  const [again] = await add(key, [{ title: "movie:1", reason: "New cut." }]);
  assert.equal(again.result, "added");
  assert.notEqual(again.recommendation.id, recommendation.id);
  assert.deepEqual(again.earlier, [past]);
  const withdrawn = await send(
    key,
    "DELETE",
    `${path}/${again.recommendation.id}`,
  );
  assert.equal(withdrawn.state, "withdrawn");
  assert.equal(withdrawn.endedAt, withdrawn.updatedAt);
  await app(token, "dismiss-recommendation", { id: withdrawn.id });
  // A refused title names its past ones too.
  const [refused] = await add(key, [{ title: "movie:1", reason: 1 }]);
  assert.equal(refused.recommendation, null);
  assert.deepEqual(refused.earlier, [withdrawn, past]);
});

test("the list pages newest first, and since finds each edit", async () => {
  const { key, token } = await alice(5);
  await add(key, movies(1, 5));
  await age(48);
  const all = await readAll(key, path, 2);
  assert.equal(all.length, 5);
  assert.deepEqual(await readAll(key, path, 200), all);
  const [reasoned, noted, dismissed, withdrawn] = all;
  const since = new Date(Date.now() - 3_600_000).toISOString();
  assert.deepEqual(await readAll(key, `${path}?since=${since}`), []);

  const edited = await send(key, "PATCH", `${path}/${reasoned.id}`, {
    reason: "For a rainy day.",
  });
  assert.equal(edited.reason, "For a rainy day.");
  assert.equal(edited.createdAt, reasoned.createdAt);
  assert.ok(edited.updatedAt > since);
  await app(token, "recommendation-note", { id: noted.id, note: "Yes!" });
  await app(token, "dismiss-recommendation", { id: dismissed.id });
  await send(key, "DELETE", `${path}/${withdrawn.id}`);
  const changed = await readAll(key, `${path}?since=${since}`);
  assert.deepEqual(
    changed.map((item) => [item.id, item.state, item.reason, item.note]),
    [
      [withdrawn.id, "withdrawn", null, null],
      [dismissed.id, "dismissed", null, null],
      [noted.id, "waiting", null, "Yes!"],
      [reasoned.id, "waiting", "For a rainy day.", null],
    ],
  );
  assert.deepEqual(
    (await readAll(key, `${path}?until=${since}`)).map((item) => item.id),
    [all[4].id],
  );
  // Saving the same reason or note again is no edit.
  await send(key, "PATCH", `${path}/${reasoned.id}`, {
    reason: "For a rainy day.",
  });
  await app(token, "recommendation-note", { id: noted.id, note: "Yes!" });
  assert.deepEqual(await readAll(key, `${path}?since=${since}`), changed);
  assert.equal(
    (await send(key, "PATCH", `${path}/${reasoned.id}`, { reason: null }))
      .reason,
    null,
  );
});

test("a note holds at most 500 characters, and blank or null text removes it", async () => {
  const { key, token } = await alice(1);
  const [{ recommendation }] = await add(key, movies(1, 1));
  const note = async () => (await read(key, path)).items[0].note;
  const save = (body: object) =>
    action("recommendation-note", token, { id: recommendation.id, ...body });
  await app(token, "recommendation-note", {
    id: recommendation.id,
    note: ` ${"n".repeat(500)} `,
  });
  assert.equal(await note(), "n".repeat(500));
  await assertRouteError(await save({ note: "n".repeat(501) }), {
    status: 400,
    message: "A note must contain at most 500 characters.",
  });
  // A request that names no note removes none.
  for (const body of [{}, { note: 5 }])
    await assertRouteError(await save(body), {
      status: 400,
      message: "A note must be text, or null for none.",
    });
  await assertRouteError(
    await v1(`${path}/${recommendation.id}`, withKey(key), "PATCH", {}),
    { status: 400, message: "A reason must be text, or null for none." },
  );
  assert.equal(await note(), "n".repeat(500));
  for (const empty of [null, "  "]) {
    await app(token, "recommendation-note", {
      id: recommendation.id,
      note: "Not for me.",
    });
    await app(token, "recommendation-note", {
      id: recommendation.id,
      note: empty,
    });
    assert.equal(await note(), null);
  }
});

test("no other member reads, changes, or answers a member's recommendations", async () => {
  const { id, key, token } = await alice(1);
  const ben = await person("ben");
  await friend(id, ben);
  const bensToken = await bearerFor(ben);
  const bens = (await makeKey(ben, bensToken)).key;
  const [{ recommendation }] = await add(key, [
    { title: "movie:1", reason: "A secret reason." },
  ]);
  await app(token, "recommendation-note", {
    id: recommendation.id,
    note: "A secret note.",
  });
  await updateWatchStatus(id, "movie:1", "want_to_watch");
  const mine = await readAll(key, path);

  assert.deepEqual(await readAll(bens, path), []);
  // Neither her status nor her notification shows him where it came from. His
  // own agent's titles notify him next.
  const hidden = async (shared: string) =>
    assert.doesNotMatch(
      JSON.stringify(await read(bens, shared)),
      /secret|agent/,
      shared,
    );
  await hidden("/me/notifications");
  const [added] = await add(bens, movies(1, 1));
  assert.deepEqual([added.result, added.earlier], ["added", []]);
  assert.equal(added.viewer.status, null);
  const missing = { status: 404, message: "Recommendation not found." };
  for (const target of [recommendation.id, "999", "0", "x"]) {
    await assertRouteError(
      await v1(`${path}/${target}`, withKey(bens), "PATCH", { reason: "Mine" }),
      missing,
    );
    await assertRouteError(
      await v1(`${path}/${target}`, withKey(bens), "DELETE"),
      missing,
    );
    await assertRouteError(
      await action("dismiss-recommendation", bensToken, { id: target }),
      missing,
    );
    await assertRouteError(
      await action("recommendation-note", bensToken, { id: target, note: "x" }),
      missing,
    );
  }
  assert.deepEqual(await readAll(key, path), mine);
  for (const shared of [
    "/feed",
    "/people/alice/entries",
    "/titles/movie:1/entries",
  ])
    await hidden(shared);
});

test("opening the tab records when, for the member alone", async () => {
  const { id, token } = await alice(0);
  const opened = async () =>
    (
      await db.query<{ user_id: string; opened_at: Date }>(
        "SELECT user_id,opened_at FROM recommendations_opened",
      )
    ).rows;
  assert.deepEqual(await opened(), []);
  await app(token, "open-recommendations", {});
  await db.query(
    "UPDATE recommendations_opened SET opened_at=opened_at-interval '1 day'",
  );
  const [first] = await opened();
  assert.equal(first.user_id, id);
  await app(token, "open-recommendations", {});
  const [again, ...others] = await opened();
  assert.deepEqual(others, []);
  assert.ok(+again.opened_at - +first.opened_at >= 86_400_000);
});

test("once TMDB fails, a request asks it about no more titles", async (t) => {
  const asked = tmdb(t);
  const { key } = await alice(1);
  const printed = captureFailures(t);
  const results = await add(key, [
    ...movies(999, 999),
    ...movies(500, 516),
    ...movies(1, 1),
  ]);
  // Four go at once, so up to three others were already under way.
  assert.ok(asked.length < 17, `${asked.length} asked`);
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
  const unasked = results.filter((item) => !asked.includes(item.titleId));
  assert.deepEqual(outcomes(unasked), [
    ...Array(unasked.length - 1).fill("TITLE_UNAVAILABLE"),
    "added",
  ]);
  assert.equal(outcomes(results)[0], "TITLE_UNAVAILABLE");
});

// A request that names many titles sends TMDB no more than as many writes
// would. The clock stands still, so the limit regains nothing.
test("each title never stored draws on the member's limit for changes", async (t) => {
  const asked = tmdb(t);
  const { key } = await alice(0);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  refillRequestLimits();
  // The first request takes 21 of the burst's 30, one for itself, which
  // leaves the second 8 titles.
  assert.deepEqual(
    outcomes(await add(key, movies(900, 919))),
    Array(20).fill("TITLE_NOT_FOUND"),
  );
  const results = await add(key, movies(920, 939));
  assert.equal(asked.length, 28);
  const refused = results.filter((item) => item.code === "TITLE_UNAVAILABLE");
  assert.equal(refused.length, 12);
  assert.equal(
    refused[0].error,
    "Too many tries. Wait a moment, then try again.",
  );
});
