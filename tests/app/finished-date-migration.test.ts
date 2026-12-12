import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { Pool } from "pg";
import { testDatabaseURL } from "./social-fixture";

const migration = "054-erase-withdrawn-finished-dates";

// A last-finished date exists only alongside a progress status (issue #789).
// The migration erases the dates that withdrawn progress entries kept, and its
// trigger keeps the rule while a rollback runs the previous release, which
// withdraws an entry without erasing its date.
test("finished date migration erases withdrawn entries' dates and keeps the rule for the previous release", async () => {
  const pool = new Pool({ connectionString: testDatabaseURL });
  const client = await pool.connect();
  const rows = async (sql: string) => (await client.query(sql)).rows;
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA finished_date_migration_test");
    await client.query("SET LOCAL search_path=finished_date_migration_test");
    await client.query(`CREATE TABLE "user" (id text PRIMARY KEY);
      CREATE TABLE account (id text PRIMARY KEY);
      CREATE TABLE session (id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        "expiresAt" timestamptz NOT NULL DEFAULT now()+interval '1 day')`);
    const prior = (await readdir("db"))
      .filter((name) => name.endsWith(".sql") && name < `${migration}.sql`)
      .sort();
    for (const name of prior)
      await client.query(await readFile(`db/${name}`, "utf8"));
    // Alice finished movie:1 and rewatches tv:2, both current; Ben cleared
    // movie:1 after finishing it and tv:2 before finishing it.
    await client.query(`INSERT INTO "user" VALUES ('alice'),('ben');
      INSERT INTO profile(user_id,username,display_name) SELECT id,id,id FROM "user";
      INSERT INTO title(id,kind,tmdb_id,name) VALUES ('movie:1','movie',1,'Film'),('tv:2','tv',2,'Show');
      INSERT INTO conversation(id,owner_id,title_id) SELECT gen_random_uuid(),u.id,t.id
        FROM "user" u CROSS JOIN title t;
      INSERT INTO watch_progress(id,conversation_id,owner_id,title_id,status,finished_on,active,activity_at)
        SELECT gen_random_uuid(),id,owner_id,title_id,
          CASE WHEN title_id='tv:2' AND owner_id='alice' THEN 'watching' ELSE 'finished' END,
          CASE WHEN title_id='tv:2' AND owner_id='ben' THEN NULL ELSE '2026-10-01'::date END,
          owner_id='alice','2026-10-02'
        FROM conversation`);
    // Each entry's owner, title, status, state, date, and activity date.
    const progress = async () =>
      (
        await rows(`SELECT owner_id||' '||title_id||' '||status||' '||active||' '||
          coalesce(finished_on::text,'-')||' '||activity_at::date AS row
          FROM watch_progress ORDER BY 1`)
      ).map(({ row }) => row);
    assert.deepEqual(await progress(), [
      "alice movie:1 finished true 2026-10-01 2026-10-02",
      "alice tv:2 watching true 2026-10-01 2026-10-02",
      "ben movie:1 finished false 2026-10-01 2026-10-02",
      "ben tv:2 finished false - 2026-10-02",
    ]);

    // Only the withdrawn entry's date goes; every other field stays.
    await client.query(await readFile(`db/${migration}.sql`, "utf8"));
    assert.deepEqual(await progress(), [
      "alice movie:1 finished true 2026-10-01 2026-10-02",
      "alice tv:2 watching true 2026-10-01 2026-10-02",
      "ben movie:1 finished false - 2026-10-02",
      "ben tv:2 finished false - 2026-10-02",
    ]);

    // The previous release withdraws an entry without erasing its date, and
    // saves a date on an entry whatever its status. The trigger erases or
    // drops a date on a withdrawn entry, and leaves a current one's alone.
    await client.query(`UPDATE watch_progress SET active=false
      WHERE owner_id='alice' AND title_id='movie:1' AND active`);
    await client.query(`UPDATE watch_progress SET finished_on='2026-10-03'
      WHERE owner_id='ben' AND title_id='movie:1'`);
    await client.query(`UPDATE watch_progress SET finished_on='2026-10-04'
      WHERE owner_id='alice' AND title_id='tv:2'`);
    assert.deepEqual(await progress(), [
      "alice movie:1 finished false - 2026-10-02",
      "alice tv:2 watching true 2026-10-04 2026-10-02",
      "ben movie:1 finished false - 2026-10-02",
      "ben tv:2 finished false - 2026-10-02",
    ]);
    // A withdrawn entry chosen again starts without a date, and Finished
    // sets one, as the previous release writes them.
    await client.query(`UPDATE watch_progress SET status='watching',active=true
      WHERE owner_id='ben' AND title_id='movie:1'`);
    await client.query(`UPDATE watch_progress SET status='finished',active=true,finished_on='2026-10-05'
      WHERE owner_id='ben' AND title_id='tv:2'`);
    assert.deepEqual(await progress(), [
      "alice movie:1 finished false - 2026-10-02",
      "alice tv:2 watching true 2026-10-04 2026-10-02",
      "ben movie:1 watching true - 2026-10-02",
      "ben tv:2 finished true 2026-10-05 2026-10-02",
    ]);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
