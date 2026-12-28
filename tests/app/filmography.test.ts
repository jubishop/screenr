import { test, beforeEach, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  useDatabase,
  db,
  person,
  captureFailures,
  bearerFor,
  failureEvents,
} from "./social-fixture";
import { failureRecord } from "../../scripts/failure-lines";
import { catalogClock } from "./catalog-clock";
const { initialScreen, loadScreen } = await import("../../src/server/screens");
const { refillRequestLimits } = await import("../../src/server/request-limits");
const { pruneCatalog } = await import("../../src/server/catalog-retention");
const { GET } = await import("../../src/app/api/screenr/[action]/route");

// A person's page (docs/cast-and-crew.md#person-page-implementation), from the
// one TMDB request that brings the person with every credit they have.

type Credit = Record<string, unknown>;
// A credit as TMDB lists it, for a movie or a show named after its ID, with no
// votes unless `more` gives some.
const credit = (media_type: "movie" | "tv", id: number, more: Credit) => ({
  id,
  media_type,
  ...(media_type === "movie"
    ? { title: `Movie ${id}`, release_date: "2020-01-01" }
    : { name: `Show ${id}`, first_air_date: "2020-01-01" }),
  overview: "A fictional title.",
  poster_path: `/poster-${id}.jpg`,
  adult: false,
  genre_ids: [18],
  vote_average: 0,
  vote_count: 0,
  ...more,
});
// A movie part, billed first unless `more` says otherwise.
const part = (id: number, character: unknown, more: Credit = {}) =>
  credit("movie", id, { character, order: 0, ...more });
// A part in a show, in ten episodes unless `more` says otherwise.
const role = (id: number, character: unknown, more: Credit = {}) =>
  credit("tv", id, { character, episode_count: 10, ...more });
const directed = (id: number, more: Credit = {}) =>
  credit("movie", id, { job: "Director", ...more });
const created = (id: number, more: Credit = {}) =>
  credit("tv", id, { job: "Creator", episode_count: 10, ...more });
const tmdbPerson = (
  id: number,
  { cast = [], crew = [] }: { cast?: unknown[]; crew?: unknown[] },
  more: Credit = {},
) => ({
  id,
  name: `Person ${id}`,
  known_for_department: "Acting",
  biography: `The life of person ${id}.`,
  profile_path: `/person-${id}.jpg`,
  combined_credits: { cast, crew },
  ...more,
});

// The fake TMDB answers a person from `people`, by ID, and 404 for anyone
// else; `status` fails every request instead, and `held` keeps each request
// waiting.
let people: Record<number, unknown>;
let status: number;
let held: boolean;
let requests: string[];
const server = createServer((request, response) => {
  requests.push(request.url!);
  if (held) return;
  const id = Number(/^\/person\/(\d+)\?/.exec(request.url!)?.[1]);
  const found = people[id];
  response
    .writeHead(status !== 200 ? status : found ? 200 : 404, {
      "Content-Type": "application/json",
    })
    .end(JSON.stringify(status === 200 && found ? found : {}));
});
useDatabase({
  setUp: async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    process.env.SCREENR_TEST_TMDB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.TMDB_READ_TOKEN = "filmography-test-token";
  },
});
// Each test runs the catalog's deadlines on a clock that only it moves.
let clock: ReturnType<typeof catalogClock>;
let viewer: string;
beforeEach(async (t) => {
  people = {};
  status = 200;
  held = false;
  requests = [];
  viewer = await person("viewer");
  await db.query("DELETE FROM filmography");
  clock = catalogClock(t as TestContext);
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// Each page is a visit of its own, never part of a burst of people never
// stored (docs/data-and-access.md#request-limits).
async function personPage(id: number | string) {
  refillRequestLimits();
  const screen = await loadScreen(viewer, `/filmography/${id}`);
  if (screen.kind !== "filmography") throw new Error("Expected a person");
  return screen;
}
const names = (titles: { name: string }[]) => titles.map(({ name }) => name);
const expire = () =>
  db.query(
    "UPDATE filmography SET fetched_at=now()-interval '2 days',retry_after=NULL",
  );
// A read of the screen through the API, as the browser's refreshes send it.
async function read(path: string, bearer: string, held?: string) {
  return GET(
    new Request(
      `http://localhost:3000/api/screenr/screen?${new URLSearchParams({ path })}`,
      {
        headers: {
          Authorization: `Bearer ${bearer}`,
          ...(held ? { "If-None-Match": held } : {}),
        },
      },
    ),
    { params: Promise.resolve({ action: "screen" }) },
  );
}

test("a person's page shows who they are and their titles, from one TMDB request a day and without storing a title", async () => {
  people[31] = tmdbPerson(
    31,
    {
      cast: [
        role(2, "John (voice)", {
          name: "Harbor: the animated series",
          first_air_date: "2026-11-01",
          vote_average: 9,
          vote_count: 19,
        }),
        part(1, "Greg", { vote_average: 6.84, vote_count: 20 }),
      ],
    },
    {
      name: " Mark Harbor ",
      biography: " Mark was born.\r\n\r\nHe acted. ",
    },
  );
  const page = await personPage(31);
  assert.deepEqual(page.person, {
    id: 31,
    name: "Mark Harbor",
    department: "Acting",
    biography: "Mark was born.\n\nHe acted.",
    photoPath: "/person-31.jpg",
  });
  // A score needs 20 votes, as everywhere else.
  assert.deepEqual(page.titles, [
    {
      id: "tv:2",
      kind: "tv",
      name: "Harbor: the animated series",
      poster_path: "/poster-2.jpg",
      release_date: "2026-11-01",
      role: "as John (voice)",
      tmdb_score: null,
    },
    {
      id: "movie:1",
      kind: "movie",
      name: "Movie 1",
      poster_path: "/poster-1.jpg",
      release_date: "2020-01-01",
      role: "as Greg",
      tmdb_score: 68,
    },
  ]);
  assert.deepEqual(requests, [
    "/person/31?append_to_response=combined_credits",
  ]);
  assert.deepEqual(
    (await db.query("SELECT id FROM title WHERE id IN ('movie:1','tv:2')"))
      .rows,
    [],
  );

  // The next read sends nothing to TMDB, and the first read's version already
  // answers it.
  const bearer = await bearerFor(viewer);
  await db.query("DELETE FROM filmography");
  const first = await read("/filmography/31", bearer);
  assert.equal(first.status, 200);
  requests = [];
  const again = await read(
    "/filmography/31",
    bearer,
    first.headers.get("ETag")!,
  );
  assert.equal(again.status, 304);
  assert.deepEqual(requests, []);
});

test("the page lists what the person acted in, directed, or created, without adult titles, talk shows, news, or appearances as themselves", async () => {
  people[32] = tmdbPerson(32, {
    cast: [
      part(1, "Greg"),
      part(2, "Greg", { adult: true }),
      role(3, "Host", { genre_ids: [10767] }),
      role(4, "Anchor", { genre_ids: [35, 10763] }),
      ...[
        "Self",
        "self",
        "Self - Guest",
        "Self – Host",
        "Self (archive footage)",
        "Self/Various",
        "Himself",
        "Herself - Host",
        "Themselves",
      ].map((character, index) => part(10 + index, character)),
      // Characters who only sound like it.
      part(20, "Self-Made Man"),
      part(21, "Selfridge"),
      part(22, "The Self"),
      // An appearance as themselves beside a part in the same show.
      role(23, "Self - Guest"),
      role(23, "Dr. Bay"),
    ],
    crew: [
      directed(30),
      credit("tv", 31, { job: "Director", episode_count: 1 }),
      created(32),
      directed(33, { adult: true }),
      created(34, { genre_ids: [10767] }),
      ...[
        "Producer",
        "Executive Producer",
        "Writer",
        "Assistant Director",
        "Director of Photography",
      ].map((job, index) => credit("movie", 40 + index, { job })),
    ],
  });
  assert.deepEqual(
    Object.fromEntries(
      (await personPage(32)).titles.map(({ id, role }) => [id, role]),
    ),
    {
      "movie:1": "as Greg",
      "movie:20": "as Self-Made Man",
      "movie:21": "as Selfridge",
      "movie:22": "as The Self",
      "tv:23": "as Dr. Bay",
      "movie:30": "Director",
      "tv:31": "Director",
      "tv:32": "Creator",
    },
  );
});

test("a title is listed once with every role the person had", async () => {
  people[33] = tmdbPerson(33, {
    cast: [
      part(1, " Mr. Skip "),
      part(2, "Twin A"),
      part(2, "Twin B"),
      part(2, "Twin A"),
      part(3, ""),
      part(4, null),
      role(5, "Larry"),
      // A note without a name, which TMDB has for some narrators.
      role(6, "(voice)"),
      role(7, "(archive footage) (uncredited)"),
      role(8, "(Young) Larry"),
    ],
    crew: [
      directed(1),
      directed(1),
      directed(3),
      credit("tv", 5, { job: "Director" }),
      created(5),
    ],
  });
  assert.deepEqual(
    Object.fromEntries(
      (await personPage(33)).titles.map(({ id, role }) => [id, role]),
    ),
    {
      "movie:1": "Director, as Mr. Skip",
      "movie:2": "as Twin A, Twin B",
      "movie:3": "Director",
      "movie:4": null,
      "tv:5": "Creator, Director, as Larry",
      "tv:6": null,
      "tv:7": null,
      "tv:8": "as (Young) Larry",
    },
  );
});

test("titles come newest first, then those without a date, each tie by name and then ID", async () => {
  const dated = (id: number, title: string, release_date?: string | null) =>
    part(id, "Greg", { title, release_date });
  people[34] = tmdbPerson(34, {
    cast: [
      dated(1, "Undated B", ""),
      dated(2, "Undated A", null),
      dated(3, "Undated C", undefined),
      dated(4, "Old", "1999-12-31"),
      dated(10, "Same", "2020-05-01"),
      dated(9, "Same", "2020-05-01"),
      dated(5, "Élan", "2020-05-01"),
      dated(6, "Fog", "2020-05-01"),
      role(7, "Greg", { name: "Next year", first_air_date: "2027-01-01" }),
    ],
  });
  assert.deepEqual(
    (await personPage(34)).titles.map(({ id, name }) => [id, name]),
    [
      ["tv:7", "Next year"],
      ["movie:5", "Élan"],
      ["movie:6", "Fog"],
      ["movie:9", "Same"],
      ["movie:10", "Same"],
      ["movie:4", "Old"],
      ["movie:2", "Undated A"],
      ["movie:1", "Undated B"],
      ["movie:3", "Undated C"],
    ],
  );
});

test("Known for ranks leading and regular parts by votes, leaving out cameos and one-episode parts", async () => {
  const votes = (vote_count: number) => ({ vote_count });
  people[35] = tmdbPerson(35, {
    cast: [
      // The most votes go to a cameo, a guest part, and an unbilled part.
      part(1, "Woman in Hotel", { order: 68, ...votes(9000) }),
      role(2, "Witness", { episode_count: 1, ...votes(8000) }),
      part(3, "Bystander", { order: undefined, ...votes(7000) }),
      part(4, "Eleventh", { order: 10, ...votes(6900) }),
      role(5, "Neighbor", { episode_count: 4, ...votes(6800) }),
      part(6, "Self", { ...votes(6700) }),
      part(7, "Tenth", { order: 9, ...votes(500) }),
      role(8, "Regular", { episode_count: 5, ...votes(600) }),
      // Two parts in one show, for five episodes together.
      role(9, "Twin A", { episode_count: 2, ...votes(550) }),
      role(9, "Twin B", { episode_count: 3, ...votes(550) }),
      ...[10, 11, 12, 13, 14, 15].map((id) => part(id, "Lead", votes(id))),
    ],
  });
  const page = await personPage(35);
  assert.deepEqual(
    page.knownFor.map(({ id }) => id),
    [
      "tv:8",
      "tv:9",
      "movie:7",
      "movie:15",
      "movie:14",
      "movie:13",
      "movie:12",
      "movie:11",
    ],
  );
  assert.deepEqual(page.knownFor[0], {
    id: "tv:8",
    name: "Show 8",
    poster_path: "/poster-8.jpg",
  });
  // The list still has everything but the appearance as themselves.
  assert.equal(page.titles.length, 14);
});

test("a director's row counts the movies they directed, and a creator's the shows they created", async () => {
  // Someone TMDB files under Acting, whose best-known titles they made.
  people[36] = tmdbPerson(36, {
    cast: [
      part(1, "Frances", { vote_count: 300 }),
      part(2, "Party Guest", { order: 30, vote_count: 900 }),
    ],
    crew: [
      directed(3, { vote_count: 800 }),
      directed(4, { vote_count: 700 }),
      // Directing one episode doesn't make a show theirs.
      credit("tv", 5, { job: "Director", episode_count: 1, vote_count: 990 }),
      ...[6, 7, 8, 9].map((id) =>
        directed(id, { vote_count: id, release_date: "" }),
      ),
    ],
  });
  const director = await personPage(36);
  assert.equal(director.titles.length, 9);
  assert.deepEqual(
    names(director.knownFor),
    [3, 4, 1, 9, 8, 7, 6].map((id) => `Movie ${id}`),
  );

  people[37] = tmdbPerson(
    37,
    {
      crew: [
        ...Array.from({ length: 9 }, (_, index) =>
          created(index + 1, { episode_count: 1, vote_count: index }),
        ),
        credit("tv", 10, { job: "Writer", vote_count: 999 }),
      ],
    },
    { known_for_department: "Writing" },
  );
  const creator = await personPage(37);
  assert.equal(creator.person.department, "Writing");
  assert.deepEqual(
    new Set(creator.titles.map(({ role }) => role)),
    new Set(["Creator"]),
  );
  assert.deepEqual(
    names(creator.knownFor),
    [9, 8, 7, 6, 5, 4, 3, 2].map((id) => `Show ${id}`),
  );
});

test("someone with eight titles or fewer has no Known for row, and one with none has an empty list", async () => {
  const lead = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      part(index + 1, "Lead", { vote_count: 100 }),
    );
  people[38] = tmdbPerson(38, { cast: lead(8) });
  const few = await personPage(38);
  assert.equal(few.titles.length, 8);
  assert.deepEqual(few.knownFor, []);
  people[39] = tmdbPerson(39, { cast: lead(9) });
  assert.equal((await personPage(39)).knownFor.length, 8);

  // Nothing TMDB says about them but a name.
  people[40] = tmdbPerson(
    40,
    { cast: [part(1, "Self")], crew: [directed(2, { adult: true })] },
    { known_for_department: null, biography: " ", profile_path: null },
  );
  const { person: unknown, knownFor, titles } = await personPage(40);
  assert.deepEqual(unknown, {
    id: 40,
    name: "Person 40",
    department: null,
    biography: null,
    photoPath: null,
  });
  assert.deepEqual([knownFor, titles], [[], []]);
});

test("a person is refreshed after a day within two seconds, kept through a failed refresh, and retried after five minutes", async (t) => {
  const printed = captureFailures(t);
  people[41] = tmdbPerson(41, { cast: [part(1, "Greg")] });
  await personPage(41);
  assert.deepEqual(
    clock.requests.map(({ timeout }) => timeout),
    [8000],
  );
  people[41] = tmdbPerson(41, { cast: [part(2, "Greg")] });
  await db.query("UPDATE filmography SET fetched_at=now()-interval '23 hours'");
  assert.deepEqual(names((await personPage(41)).titles), ["Movie 1"]);
  assert.equal(requests.length, 1);

  // Whatever way TMDB fails, the stored page shows and waits five minutes.
  const failures: [string, () => void][] = [
    ["a server error", () => (status = 503)],
    ["a 404", () => delete people[41]],
    ["an invalid answer", () => (people[41] = { id: 41 })],
  ];
  for (const [failure, fail] of failures) {
    await expire();
    fail();
    requests = [];
    for (let visit = 1; visit <= 2; visit++)
      assert.deepEqual(
        names((await personPage(41)).titles),
        ["Movie 1"],
        failure,
      );
    assert.equal(requests.length, 1, `${failure} is not retried at once`);
    const { rows } = await db.query<{ wait: number }>(
      "SELECT round(extract(epoch FROM retry_after-now()))::int AS wait FROM filmography",
    );
    assert.ok(rows[0].wait > 290 && rows[0].wait <= 300, failure);
    status = 200;
  }

  // A refresh that takes longer than two seconds ends then.
  await expire();
  held = true;
  requests = [];
  const slow = personPage(41);
  await clock.until(() => requests.length === 1, "the refresh");
  clock.advanceTo(2000);
  assert.deepEqual(names((await slow).titles), ["Movie 1"]);
  held = false;
  assert.deepEqual(failureEvents(printed), [
    "catalog request failed",
    "catalog response invalid",
    "catalog request failed",
  ]);

  people[41] = tmdbPerson(41, { cast: [part(2, "Greg")] });
  await db.query(
    "UPDATE filmography SET retry_after=now()-interval '1 second'",
  );
  assert.deepEqual(names((await personPage(41)).titles), ["Movie 2"]);
  requests = [];
  await personPage(41);
  assert.deepEqual(requests, [], "a successful refresh is current for a day");
});

test("a malformed ID or a person TMDB lacks is not found, and only the latter asks TMDB", async () => {
  for (const id of [
    "0",
    "031",
    "-31",
    "3.1",
    "31a",
    "movie:31",
    "1".repeat(20),
  ])
    assert.deepEqual(
      await initialScreen(viewer, `/filmography/${id}`),
      { data: null, error: "Person not found.", status: 404 },
      id,
    );
  assert.deepEqual(requests, []);
  assert.deepEqual(await initialScreen(viewer, "/filmography/42"), {
    data: null,
    error: "Person not found.",
    status: 404,
  });
  assert.equal(requests.length, 1);
  assert.equal((await db.query("SELECT 1 FROM filmography")).rowCount, 0);
});

test("a person never stored shows an error when TMDB fails or answers with an invalid person, logged without its values", async (t) => {
  const printed = captureFailures(t);
  status = 503;
  assert.deepEqual(await initialScreen(viewer, "/filmography/43"), {
    data: null,
    error: "The movie catalog is temporarily unavailable. Please try again.",
    status: 502,
  });
  assert.deepEqual(failureEvents(printed), ["catalog request failed"]);
  status = 200;
  printed.length = 0;
  const valid = tmdbPerson(43, {});
  const invalid = [
    [],
    { ...valid, id: 44 },
    { ...valid, name: " " },
    { ...valid, combined_credits: undefined },
    { ...valid, combined_credits: { cast: [] } },
    { ...valid, combined_credits: { crew: [] } },
    tmdbPerson(43, { cast: [null] }),
    tmdbPerson(43, { cast: [part(1, "Greg", { media_type: undefined })] }),
    tmdbPerson(43, { cast: [part(1, "Greg", { id: "1" })] }),
    tmdbPerson(43, { cast: [part(1, "Greg", { title: undefined })] }),
    tmdbPerson(43, { crew: [directed(1, { job: undefined })] }),
  ];
  for (const [index, answer] of invalid.entries()) {
    people[43] = answer;
    refillRequestLimits();
    assert.equal(
      (await initialScreen(viewer, "/filmography/43")).status,
      502,
      `answer ${index}`,
    );
  }
  assert.deepEqual(
    printed.map((line) => {
      const { event, lookup } = failureRecord(line)!;
      return { event, lookup };
    }),
    invalid.map(() => ({
      event: "catalog response invalid",
      lookup: "person",
    })),
  );
  assert.ok(printed.every((line) => !line.includes("Greg")));
  assert.equal((await db.query("SELECT 1 FROM filmography")).rowCount, 0);
});

test("pages of people never stored share the limit for titles never stored", async () => {
  people[44] = tmdbPerson(44, { cast: [part(1, "Greg")] });
  await personPage(44);
  refillRequestLimits();
  const bearer = await bearerFor(viewer);
  // Movies and people TMDB lacks, which each read looks up again.
  for (let visit = 1; visit <= 10; visit++) {
    const path = visit % 2 ? "/filmography/45" : "/titles/movie/45";
    assert.equal((await read(path, bearer)).status, 404, `visit ${visit}`);
  }
  requests = [];
  const refused = await read("/filmography/45", bearer);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("Retry-After"), "2");
  assert.deepEqual(requests, [], "a refused page asks TMDB for nothing");
  // A stored person's page takes no token, due for a refresh or not, and
  // neither does a malformed ID.
  assert.equal((await read("/filmography/44", bearer)).status, 200);
  await expire();
  assert.equal((await read("/filmography/44", bearer)).status, 200);
  assert.equal(requests.length, 1);
  assert.equal((await read("/filmography/none", bearer)).status, 404);
  // Another member has a limit of their own.
  const other = await bearerFor(await person("other"));
  assert.equal((await read("/filmography/45", other)).status, 404);
});

test("cleanup deletes a person 30 days after their data expired", async () => {
  await db.query(
    `INSERT INTO filmography(person_id,filmography,fetched_at,retry_after) VALUES
    (1,'{}',now()-interval '31 days 1 hour',NULL),
    (2,'{}',now()-interval '30 days 23 hours',NULL),
    (3,'{}',now()-interval '90 days',now()-interval '30 days 1 hour'),
    (4,'{}',now()-interval '90 days',now()-interval '29 days'),
    (5,'{}',now(),NULL)`,
  );
  await pruneCatalog();
  assert.deepEqual(
    (
      await db.query<{ id: number }>(
        "SELECT person_id::int AS id FROM filmography ORDER BY 1",
      )
    ).rows.map(({ id }) => id),
    [2, 4, 5],
  );
});
