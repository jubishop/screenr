import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

// Values a developer shell might export. They are set before the shared setup
// loads, as an inherited environment would be.
const inherited = {
  TMDB_READ_TOKEN: "inherited-tmdb-token",
  SCREENR_TEST_TMDB_URL: "http://127.0.0.1:9",
  EMAIL_TRANSPORT: "resend",
  RESEND_API_KEY: "inherited-resend-key",
  EMAIL_FROM: "Inherited <inherited@example.test>",
  GOOGLE_CLIENT_ID: "inherited-google-client",
  GOOGLE_CLIENT_SECRET: "inherited-google-secret",
  GOOGLE_IOS_CLIENT_ID: "inherited-google-ios-client",
  APPLE_TEAM_ID: "INHERITED1",
  APPLE_KEY_ID: "INHERITED2",
  APPLE_PRIVATE_KEY: "aW5oZXJpdGVkLWtleQ==",
  SENTRY_DSN: "https://inherited-key@sentry.example.test/1",
};
Object.assign(process.env, inherited);
const { assertNotLogged, db, useDatabase } = await import("./social-fixture");
const { searchTitles } = await import("../../src/server/catalog");
const { migrate } = await import("../../scripts/migrate");

// An earlier suite may have migrated the database already, so this clears the
// checksums that each migration run records where they are missing. A setup
// that ran beside the suite's own migration would still find them missing.
await migrate();
await db.query("UPDATE screenr_migration SET checksum=NULL");
let missing: number | null;
useDatabase({
  reset: false,
  setUp: async () => {
    missing = (
      await db.query("SELECT FROM screenr_migration WHERE checksum IS NULL")
    ).rowCount;
  },
});

test("a suite's own setup starts only once its database is migrated", () => {
  assert.equal(missing, 0);
});

test("no suite that uses the database has a top-level before hook of its own", async () => {
  // node:test starts a file's top-level before hooks together, so such a hook
  // could reach the database before useDatabase migrates it (#964).
  const suites: string[] = [];
  const separate: string[] = [];
  const directory = new URL("./", import.meta.url);
  for (const file of (await readdir(directory)).sort()) {
    if (!file.endsWith(".test.ts")) continue;
    const source = await readFile(new URL(file, directory), "utf8");
    if (!/^useDatabase\(/m.test(source)) continue;
    suites.push(file);
    if (/^before\(/m.test(source)) separate.push(file);
  }
  assert.ok(suites.length > 0);
  assert.deepEqual(separate, [], "Pass each one to useDatabase as setUp.");
});

test("the shared setup clears provider credentials inherited from the shell", async () => {
  for (const name of Object.keys(inherited))
    assert.equal(process.env[name], undefined, `${name} must be cleared`);
  const fetch = mock.method(globalThis, "fetch", async () =>
    Response.json({ results: [] }),
  );
  await assert.rejects(searchTitles("lantern"), {
    status: 503,
    message: "The movie catalog is not configured yet.",
  });
  assert.equal(fetch.mock.callCount(), 0, "no catalog request may be sent");
});

// Stack frames name files by the checkout's path, which can hold any word, as
// every checkout under macOS's /private/tmp holds "private" (#487).
test("a check that values were never logged ignores each word of the checkout's own path, and only there", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url)).replace(
    /\/$/,
    "",
  );
  // A frame names the path or its file URL, and a JSON line escapes the path.
  const lines = [root, pathToFileURL(root).href, JSON.stringify(root)];
  const words = root.split("/").filter(Boolean);
  assertNotLogged(lines, words);
  for (const word of words)
    assert.throws(() => assertNotLogged([...lines, word], [word]), {
      message: `Logged ${word}`,
    });
});
