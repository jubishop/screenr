import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { Pool } from "pg";
import { testDatabaseURL } from "./social-fixture";

const migration = "047-not-interested";

// The Not interested migration adds an owner-only table without changing
// existing rows, and its triggers keep the status exclusive while a rollback
// runs the previous release, which doesn't know it.
test("Not interested migration keeps existing data and ends the status when the previous release turns on another", async () => {
  const pool = new Pool({ connectionString: testDatabaseURL });
  const client = await pool.connect();
  const rows = async (sql: string) => (await client.query(sql)).rows;
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA not_interested_migration_test");
    await client.query("SET LOCAL search_path=not_interested_migration_test");
    await client.query(`CREATE TABLE "user" (id text PRIMARY KEY);
      CREATE TABLE account (id text PRIMARY KEY);
      CREATE TABLE session (id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        "expiresAt" timestamptz NOT NULL DEFAULT now()+interval '1 day')`);
    const prior = (await readdir("db"))
      .filter((name) => name.endsWith(".sql") && name < `${migration}.sql`)
      .sort();
    for (const name of prior)
      await client.query(await readFile(`db/${name}`, "utf8"));
    await client.query(`INSERT INTO "user" VALUES ('alice'),('ben');
      INSERT INTO profile(user_id,username,display_name) SELECT id,id,id FROM "user";
      INSERT INTO title(id,kind,tmdb_id,name) VALUES
        ('movie:1','movie',1,'Film'),('tv:2','tv',2,'Show'),('movie:3','movie',3,'Other');
      INSERT INTO conversation(id,owner_id,title_id) SELECT gen_random_uuid(),u.id,t.id
        FROM "user" u CROSS JOIN title t;
      INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active)
        SELECT gen_random_uuid(),id,owner_id,title_id,'want_to_watch',false FROM conversation
        WHERE owner_id='alice' AND title_id='movie:1';
      INSERT INTO watch_progress(id,conversation_id,owner_id,title_id,status,active)
        SELECT gen_random_uuid(),id,owner_id,title_id,'watching',false FROM conversation
        WHERE owner_id='alice' AND title_id='tv:2'`);
    const tables = ["conversation", "feed_item", "watch_progress"];
    const snapshot = async () => {
      const result: Record<string, Record<string, unknown>[]> = {};
      for (const table of tables)
        result[table] = await rows(
          `SELECT * FROM ${table} t ORDER BY t::text COLLATE "C"`,
        );
      return result;
    };
    const before = await snapshot();

    await client.query(await readFile(`db/${migration}.sql`, "utf8"));
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await rows("SELECT * FROM not_interested"), []);

    const stored = async () =>
      (
        await rows(
          "SELECT user_id||' '||title_id AS row FROM not_interested ORDER BY 1",
        )
      ).map(({ row }) => row);
    const mark = async () =>
      (await rows("SELECT mark FROM screen_change"))[0].mark as string;
    const marked = await mark();
    await client.query(`INSERT INTO not_interested(user_id,title_id)
      SELECT u.id,t.id FROM "user" u CROSS JOIN title t`);
    // Feeds read the reader's own status, so writes advance the change mark.
    assert.notEqual(await mark(), marked);

    // The previous release turns on Want to watch, Recommend, or a progress
    // status without knowing Not interested; each ends it for that member
    // and title only. A withdrawal or a finished date leaves it alone.
    await client.query(`UPDATE feed_item SET active=false;
      UPDATE watch_progress SET finished_on='2026-10-01'`);
    assert.equal((await stored()).length, 6);
    await client.query(
      "UPDATE feed_item SET active=true WHERE owner_id='alice' AND title_id='movie:1'",
    );
    await client.query(
      "UPDATE watch_progress SET status='finished',active=true WHERE owner_id='alice' AND title_id='tv:2'",
    );
    await client.query(`INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active)
      SELECT gen_random_uuid(),id,owner_id,title_id,'recommended',true FROM conversation
      WHERE owner_id='ben' AND title_id='movie:3'`);
    await client.query(`INSERT INTO watch_progress(id,conversation_id,owner_id,title_id,status)
      SELECT gen_random_uuid(),id,owner_id,title_id,'stopped' FROM conversation
      WHERE owner_id='ben' AND title_id='movie:1'`);
    assert.deepEqual(await stored(), ["alice movie:3", "ben tv:2"]);

    // One row per member and title, for real members and titles; deleting
    // either deletes it, as the previous release's account deletion and
    // catalog cleanup do.
    const rejects = async (sql: string, code: string) => {
      await client.query("SAVEPOINT probe");
      await assert.rejects(client.query(sql), { code });
      await client.query("ROLLBACK TO SAVEPOINT probe");
    };
    await rejects(
      "INSERT INTO not_interested(user_id,title_id) VALUES ('alice','movie:3')",
      "23505",
    );
    await rejects(
      "INSERT INTO not_interested(user_id,title_id) VALUES ('nobody','movie:3')",
      "23503",
    );
    await rejects(
      "INSERT INTO not_interested(user_id,title_id) VALUES ('alice','movie:9')",
      "23503",
    );
    await client.query(`DELETE FROM feed_item WHERE owner_id='ben';
      DELETE FROM watch_progress WHERE owner_id='ben';
      DELETE FROM conversation WHERE owner_id='ben';
      DELETE FROM "user" WHERE id='ben'`);
    await client.query(`DELETE FROM feed_item WHERE title_id='movie:3';
      DELETE FROM watch_progress WHERE title_id='movie:3';
      DELETE FROM conversation WHERE title_id='movie:3';
      DELETE FROM title WHERE id='movie:3'`);
    assert.deepEqual(await stored(), []);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
