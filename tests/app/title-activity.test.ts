import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { db, useDatabase } from "./social-fixture";

const { changeRelationship } = await import("../../src/server/relationships");
const { thread, conversations } = await import("../../src/server/feed");
const { updateTitleActivity } = await import("../../src/server/title-actions");
const { addComment } = await import("../../src/server/comments");
const { setReaction } = await import("../../src/server/reactions");

useDatabase();
beforeEach(async () => {
  await db.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
    VALUES ('owner','Owner','owner@example.test',true,now(),now()),
           ('friend','Friend','friend@example.test',true,now(),now());
    INSERT INTO profile(user_id,username,display_name)
    VALUES ('owner','owner','Owner'),('friend','friend','Friend');
    INSERT INTO title(id,kind,tmdb_id,name) VALUES ('movie:78','movie',78,'Switching')`);
  await changeRelationship("owner", "friend", "request");
  await changeRelationship("friend", "owner", "accept");
});

for (const first of ["recommended", "want_to_watch"] as const) {
  const second = first === "recommended" ? "want_to_watch" : "recommended";
  test(`switching from ${first} preserves both discussions and restores original entries`, async () => {
    const original = await updateTitleActivity(
      "owner",
      "movie:78",
      first,
      true,
    );
    const comment = await addComment(
      "friend",
      original,
      "Original comment",
      false,
    );
    await addComment("owner", original, "Nested reply", false, comment);
    await setReaction("friend", original, null, "love");
    const before = await thread("friend", original);
    const other = await updateTitleActivity("owner", "movie:78", second, true);
    assert.notEqual(original, other);
    const withdrawn = await thread("friend", original);
    assert.equal(withdrawn.conversation.active, false);
    assert.deepEqual(
      withdrawn.conversation.activity_at,
      before.conversation.activity_at,
    );
    assert.deepEqual(withdrawn.comments, before.comments);
    const otherComment = await addComment(
      "friend",
      other,
      "Other discussion",
      false,
    );

    assert.equal(
      await updateTitleActivity("owner", "movie:78", first, true),
      original,
    );
    const restored = await thread("friend", original);
    assert.equal(restored.conversation.active, true);
    assert.deepEqual(restored.comments, before.comments);
    assert.deepEqual(
      restored.conversation.reactions,
      before.conversation.reactions,
    );
    assert.ok(
      new Date(restored.conversation.activity_at).getTime() >
        new Date(before.conversation.activity_at).getTime(),
    );
    assert.equal((await thread("friend", other)).conversation.active, false);

    assert.equal(
      await updateTitleActivity("owner", "movie:78", second, true),
      other,
    );
    assert.equal((await thread("friend", other)).comments[0].id, otherComment);
    assert.equal((await thread("friend", original)).conversation.active, false);
    await updateTitleActivity("owner", "movie:78", second, false);
    const removed = await thread("friend", other);
    assert.equal(removed.conversation.active, false);
    assert.equal(
      (await conversations("owner")).some((item) => item.active),
      false,
    );
    assert.equal(
      await updateTitleActivity("owner", "movie:78", second, true),
      other,
    );
    assert.deepEqual(
      (await thread("friend", other)).comments,
      removed.comments,
    );

    for (const filter of [{}, { title: "movie:78" }, { owner: "owner" }]) {
      const entries = await conversations("owner", filter);
      assert.equal(entries.length, 2);
      for (const entry of entries) {
        assert.equal(entry.viewer_recommended, second === "recommended");
        assert.equal(entry.viewer_want_to_watch, second === "want_to_watch");
      }
    }
  });
}

// Feed items are the only action model; the conversation row anchors them
// and holds no action state.
test("action writes share one conversation anchor that holds only its identity", async () => {
  await updateTitleActivity("owner", "movie:78", "recommended", true);
  await updateTitleActivity("owner", "movie:78", "want_to_watch", true);
  const anchors = (
    await db.query("SELECT * FROM conversation WHERE owner_id='owner'")
  ).rows;
  assert.equal(anchors.length, 1);
  const [{ id, created_at, ...identity }] = anchors;
  assert.ok(created_at instanceof Date);
  assert.deepEqual(identity, { owner_id: "owner", title_id: "movie:78" });
  assert.deepEqual(
    (
      await db.query(
        "SELECT conversation_id,item_type,active FROM feed_item WHERE owner_id='owner' ORDER BY item_type",
      )
    ).rows,
    [
      { conversation_id: id, item_type: "recommended", active: false },
      { conversation_id: id, item_type: "want_to_watch", active: true },
    ],
  );
});

// Withdrawing changes only an entry that exists, so an action never set
// leaves no conversation to keep the title from catalog pruning.
test("withdrawing an action that was never set writes nothing and returns no entry", async () => {
  for (const field of ["recommended", "want_to_watch"])
    assert.equal(
      await updateTitleActivity("owner", "movie:78", field, false),
      null,
    );
  for (const table of ["conversation", "feed_item"])
    assert.deepEqual(
      (await db.query(`SELECT 1 FROM ${table} WHERE owner_id='owner'`)).rows,
      [],
      table,
    );
  // A set action's entry stays for a later switch back, so withdrawing it,
  // again too, returns that entry.
  const entry = await updateTitleActivity(
    "owner",
    "movie:78",
    "recommended",
    true,
  );
  for (let time = 0; time < 2; time++)
    assert.equal(
      await updateTitleActivity("owner", "movie:78", "recommended", false),
      entry,
    );
});

test("concurrent and repeated action writes leave one active entry without duplicating or bumping it", async () => {
  const ids = await Promise.all(
    ["recommended", "want_to_watch", "recommended", "want_to_watch"].map(
      (field) => updateTitleActivity("owner", "movie:78", field, true),
    ),
  );
  assert.equal(ids[0], ids[2]);
  assert.equal(ids[1], ids[3]);
  const entries = await conversations("owner");
  assert.equal(entries.length, 1);
  const active = entries[0];
  await Promise.all(
    Array.from({ length: 4 }, () =>
      updateTitleActivity("owner", "movie:78", active.item_type, true),
    ),
  );
  assert.deepEqual(
    (await thread("owner", active.id)).conversation.activity_at,
    active.activity_at,
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS active FROM feed_item WHERE owner_id='owner' AND active",
      )
    ).rows[0].active,
    1,
  );
});

test("database rejects conflicting active feed items on inserts and updates", async () => {
  const recommendation = await updateTitleActivity(
    "owner",
    "movie:78",
    "recommended",
    true,
  );
  await assert.rejects(
    db.query(
      `INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active)
    SELECT gen_random_uuid(),conversation_id,owner_id,title_id,'want_to_watch',true
    FROM feed_item WHERE id=$1`,
      [recommendation],
    ),
    { code: "23505" },
  );
  // Switching to Want to watch and back leaves an inactive Want to watch.
  await updateTitleActivity("owner", "movie:78", "want_to_watch", true);
  await updateTitleActivity("owner", "movie:78", "recommended", true);
  await assert.rejects(
    db.query(
      "UPDATE feed_item SET active=true WHERE owner_id='owner' AND item_type='want_to_watch'",
    ),
    { code: "23505" },
  );
  assert.equal(
    (await thread("owner", recommendation)).conversation.active,
    true,
  );
});
