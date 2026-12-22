import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import { Client } from "pg";
import { testDatabaseURL } from "../../scripts/checkout";
import { hang } from "./process-waits";

const execute = promisify(execFile);

// Runs the documented command in the database SCREENR_PERF_DATABASE names.
// Each test names its own database, in a form no checkout derives, so no
// other checkout's preparation drops it as stale.
function build(database: string, ...args: string[]) {
  return execute(
    "npm",
    ["run", "--silent", "synthetic-circles", "--", ...args],
    {
      timeout: hang,
      env: { ...process.env, SCREENR_PERF_DATABASE: database },
    },
  );
}

function connect(database: string) {
  const url = new URL(testDatabaseURL);
  url.pathname = `/${database}`;
  return new Client({ connectionString: url.href });
}

const fixtureDatabase = () =>
  `screenr_perf_fixture_${randomBytes(6).toString("hex")}_test`;

test("the synthetic circles command refuses any database but a separate test database", async (t) => {
  const admin = connect("postgres");
  await admin.connect();
  t.after(() => admin.end());
  const named = `screenr_perf_${randomBytes(6).toString("hex")}`;
  const uncounted = fixtureDatabase();
  for (const [database, args, refusal] of [
    [named, ["1"], /must name a database ending in _test/],
    [
      new URL(testDatabaseURL).pathname.slice(1),
      ["1"],
      /apart from the application tests'/,
    ],
    [uncounted, [], /Give the number of circles to build/],
    [uncounted, ["0"], /Give the number of circles to build/],
  ] as const)
    await assert.rejects(
      build(database, ...args),
      (error: Error & { code?: number; stderr?: string }) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr ?? "", refusal);
        return true;
      },
    );
  // Each refusal came before the command created or changed any database.
  const { rowCount } = await admin.query(
    "SELECT 1 FROM pg_database WHERE datname = ANY($1)",
    [[named, uncounted]],
  );
  assert.equal(rowCount, 0);
});

test("the synthetic circles command builds a one-year circle in a migrated test database with production's plan settings", async (t) => {
  const database = fixtureDatabase();
  const admin = connect("postgres");
  await admin.connect();
  t.after(async () => {
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    await admin.end();
  });
  const { stdout } = await build(database, "1");
  assert.match(
    stdout,
    new RegExp(
      `^Built 1 synthetic one-year circle in ${database}: 15 members, 4,800 entries, 12,750 replies, [\\d,]+ entry reactions, and [\\d,]+ reply reactions\\.\\n$`,
    ),
  );

  const client = connect(database);
  await client.connect();
  try {
    // Reaction counts depend on random(); these don't.
    const { rows } = await client.query(
      `SELECT (SELECT count(*)::int FROM profile) AS members,
        (SELECT count(*)::int FROM friendship WHERE accepted_at IS NOT NULL) AS friendships,
        (SELECT count(*)::int FROM watch_progress) + (SELECT count(*)::int FROM review)
          + (SELECT count(*)::int FROM top_ten_entry) + (SELECT count(*)::int FROM feed_item)
          + (SELECT count(*)::int FROM title_comment)
          + (SELECT count(*)::int FROM discussion_post) AS entries,
        (SELECT count(*)::int FROM comment) AS replies`,
    );
    assert.deepEqual(rows[0], {
      members: 15,
      friendships: 105,
      entries: 4_800,
      replies: 12_750,
    });
    // A new session in the database takes production's settings.
    const conf = await readFile("ops/host/postgresql.conf", "utf8");
    for (const setting of ["work_mem", "max_parallel_workers_per_gather"]) {
      const { rows } = await client.query<{ value: string }>(
        "SELECT current_setting($1) AS value",
        [setting],
      );
      assert.match(
        conf,
        new RegExp(`^${setting} = '?${rows[0].value}'?$`, "m"),
        `${setting} is ${rows[0].value}, unlike ops/host/postgresql.conf.`,
      );
    }
  } finally {
    await client.end();
  }
});
