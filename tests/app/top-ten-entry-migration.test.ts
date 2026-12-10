import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { Pool } from "pg";
import { testDatabaseURL } from "./social-fixture";

// Migration 046 adds top 10 feed entries without backfilling existing lists,
// keeps existing data intact, and keeps the previous release's writes working
// during activation or rollback.
test("top 10 entry migration creates no entries for existing lists and enforces entry constraints", async () => {
  const pool = new Pool({ connectionString: testDatabaseURL });
  const client = await pool.connect();
  const rows = async (sql: string) => (await client.query(sql)).rows;
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA top_ten_entry_migration_test");
    await client.query("SET LOCAL search_path=top_ten_entry_migration_test");
    await client.query(`CREATE TABLE "user" (id text PRIMARY KEY);
      CREATE TABLE account (id text PRIMARY KEY);
      CREATE TABLE session (id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        "expiresAt" timestamptz NOT NULL DEFAULT now()+interval '1 day')`);
    const prior = (await readdir("db"))
      .filter((name) => name.endsWith(".sql") && name < "046-")
      .sort();
    for (const name of prior)
      await client.query(await readFile(`db/${name}`, "utf8"));
    await client.query(`INSERT INTO "user" VALUES ('alice'),('ben');
      INSERT INTO profile(user_id,username,display_name) SELECT id,id,id FROM "user";
      INSERT INTO friendship(low_id,high_id,requested_by,accepted_at) VALUES ('alice','ben','ben',now());
      INSERT INTO title(id,kind,tmdb_id,name) VALUES ('movie:1','movie',1,'Film'),('tv:2','tv',2,'Show');
      INSERT INTO conversation(id,owner_id,title_id) VALUES
        (gen_random_uuid(),'alice','movie:1'),(gen_random_uuid(),'alice','tv:2');
      INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active)
        SELECT gen_random_uuid(),id,owner_id,title_id,'recommended',true FROM conversation;
      INSERT INTO top_ten(owner_id,title_id,rank) VALUES ('alice','movie:1',1),('alice','tv:2',2);
      INSERT INTO comment(conversation_id,feed_item_id,author_id,body)
        SELECT conversation_id,id,'ben','Recommend reply' FROM feed_item WHERE title_id='movie:1';
      INSERT INTO reaction(user_id,feed_item_id,kind) SELECT 'ben',id,'love' FROM feed_item WHERE title_id='movie:1'`);
    const tables = [
      "conversation",
      "feed_item",
      "top_ten",
      "comment",
      "reaction",
      "notification",
    ];
    const snapshot = async () => {
      const result: Record<string, Record<string, unknown>[]> = {};
      for (const table of tables)
        result[table] = await rows(
          `SELECT * FROM ${table} t ORDER BY t::text COLLATE "C"`,
        );
      return result;
    };
    const notifications = await rows(
      "SELECT id,item_id FROM visible_notification ORDER BY id",
    );
    const before = await snapshot();

    await client.query(await readFile("db/046-top-ten-entries.sql", "utf8"));
    // Existing lists create no top 10 feed entries, and existing rows stay intact.
    assert.deepEqual(await rows("SELECT * FROM top_ten_entry"), []);
    const after = await snapshot();
    for (const table of tables)
      assert.deepEqual(
        after[table].map(
          ({ top_ten_entry_id, ...row }: Record<string, unknown>) => {
            assert.equal(top_ten_entry_id ?? null, null);
            return row;
          },
        ),
        before[table],
        table,
      );
    assert.deepEqual(
      await rows("SELECT id,item_id FROM visible_notification ORDER BY id"),
      notifications,
    );

    // This release writes top 10 entries, replies, reactions, and notifications.
    await client.query(`INSERT INTO top_ten_entry(id,conversation_id,owner_id,title_id,rank,added_at)
      SELECT gen_random_uuid(),id,owner_id,title_id,1,now() FROM conversation WHERE title_id='movie:1'`);
    const [entry] = await rows("SELECT id FROM top_ten_entry");
    await client.query(`INSERT INTO comment(conversation_id,top_ten_entry_id,author_id,body)
        SELECT conversation_id,id,'ben','Top 10 reply' FROM top_ten_entry;
      INSERT INTO reaction(user_id,top_ten_entry_id,kind) SELECT 'ben',id,'haha' FROM top_ten_entry;
      INSERT INTO notification(recipient_id,actor_id,kind,entry_id) VALUES ('ben','alice','friend_activity','${entry.id}')`);
    assert.deepEqual(
      await rows(
        "SELECT v.item_id FROM visible_notification v JOIN comment c ON c.id=v.comment_id WHERE c.body='Top 10 reply'",
      ),
      [{ item_id: entry.id }],
    );
    assert.deepEqual(
      await rows(
        "SELECT item_id,title_id FROM visible_notification WHERE kind='friend_activity'",
      ),
      [{ item_id: entry.id, title_id: "movie:1" }],
    );

    // Withdrawing hides the friend activity notification.
    await client.query("UPDATE top_ten_entry SET active=false");
    assert.deepEqual(
      await rows(
        "SELECT item_id FROM visible_notification WHERE kind='friend_activity'",
      ),
      [],
    );

    // The previous release's replies and reactions still pass the updated checks.
    await client.query(`INSERT INTO comment(conversation_id,feed_item_id,author_id,body)
        SELECT conversation_id,id,'alice','Previous release reply' FROM feed_item WHERE title_id='tv:2';
      INSERT INTO reaction(user_id,feed_item_id,kind) SELECT 'alice',id,'like' FROM feed_item WHERE title_id='tv:2'`);

    // Constraints keep one entry per person and title, ranks 1 through 10,
    // and exactly one target per reply and reaction.
    const rejects = async (sql: string, code: string) => {
      await client.query("SAVEPOINT probe");
      await assert.rejects(client.query(sql), { code });
      await client.query("ROLLBACK TO SAVEPOINT probe");
    };
    await rejects(
      `INSERT INTO top_ten_entry(id,conversation_id,owner_id,title_id,rank)
       SELECT gen_random_uuid(),conversation_id,owner_id,title_id,2 FROM top_ten_entry`,
      "23505",
    );
    for (const rank of [0, 11])
      await rejects(`UPDATE top_ten_entry SET rank=${rank}`, "23514");
    await rejects(
      `INSERT INTO comment(conversation_id,author_id,body)
       SELECT id,'ben','No entry' FROM conversation WHERE title_id='movie:1'`,
      "23514",
    );
    await rejects(
      `INSERT INTO comment(conversation_id,feed_item_id,top_ten_entry_id,author_id,body)
       SELECT e.conversation_id,f.id,e.id,'ben','Two targets' FROM top_ten_entry e
       JOIN feed_item f ON f.conversation_id=e.conversation_id`,
      "23514",
    );
    await rejects(
      `INSERT INTO comment(conversation_id,top_ten_entry_id,author_id,body)
       SELECT c.id,e.id,'ben','Wrong conversation' FROM top_ten_entry e
       JOIN conversation c ON c.id<>e.conversation_id LIMIT 1`,
      "23503",
    );
    await rejects(
      `INSERT INTO reaction(user_id,feed_item_id,top_ten_entry_id,kind)
       SELECT 'alice',f.id,e.id,'like' FROM top_ten_entry e
       JOIN feed_item f ON f.conversation_id=e.conversation_id`,
      "23514",
    );
    await rejects(
      "INSERT INTO reaction(user_id,top_ten_entry_id,kind) SELECT 'ben',id,'sad' FROM top_ten_entry",
      "23505",
    );
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
