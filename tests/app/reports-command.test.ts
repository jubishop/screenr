import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import {
  useDatabase,
  assertNotLogged,
  bearerFor,
  db,
  friend,
  person,
  setup,
} from "./social-fixture";
import { hang } from "./process-waits";

const { addComment, createDiscussionPost, createTitleComment, removeComment } =
  await import("../../src/server/comments");
const { saveReview } = await import("../../src/server/reviews");
const { uploadPhoto } = await import("../../src/server/photos");
const { updateDisplayName } = await import("../../src/server/profiles");
const { pendingReports, reportContent } =
  await import("../../src/server/reports");
const { isSuspended, suspendedMembers } =
  await import("../../src/server/suspensions");

useDatabase();

// bin/reports, the owner's command for members' reports
// (docs/data-and-access.md#the-reports-command), run whole: its SSH stand-in runs
// the release script it names on the test database.

const root = resolve(import.meta.dirname, "../..");
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const day = 24 * 60 * 60;

// The programs the command starts. `ssh` records its arguments, then answers
// with the file `reply`, fails with the file `refusal`, or runs the release
// script. `open` keeps a copy of the page and its permissions. The process
// that deletes the page reads the time from `clock` and records its ID and
// working folder.
const standIns = {
  ssh: `printf '%s\\n' "$@" >> "$STAND_INS/ssh-calls"
if [ -e "$STAND_INS/refusal" ]; then cat "$STAND_INS/refusal" >&2; exit 255; fi
if [ -e "$STAND_INS/reply" ]; then cat "$STAND_INS/reply"; exit; fi
for command; do :; done
exec node \${command#* /opt/screenr/current }`,
  open: `[ ! -e "$STAND_INS/no-browser" ] || exit 1
cp "$1" "$STAND_INS/opened.html"
printf '%s' "$1" > "$STAND_INS/opened-path"`,
  date: 'cat "$STAND_INS/clock"',
  sleep: `pwd > "$STAND_INS/keeper-folder"
echo "$PPID" > "$STAND_INS/keeper"; exec /bin/sleep 0.1`,
};

async function command(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "screenr-test-reports-"));
  const file = (name: string) => join(folder, name);
  await mkdir(file("bin"));
  await mkdir(file("tmp"));
  for (const [name, script] of Object.entries(standIns)) {
    await writeFile(file(`bin/${name}`), `#!/bin/sh\n${script}\n`);
    await chmod(file(`bin/${name}`), 0o755);
  }
  const now = Math.floor(Date.now() / 1000);
  const setClock = (seconds: number) => writeFile(file("clock"), `${seconds}`);
  await setClock(now);
  process.env.SCREENR_OWNER_EMAIL = "owner@example.test";
  // tsx keeps its cache in the temporary folder too.
  const pages = async () =>
    (await readdir(file("tmp"))).filter((name) =>
      name.startsWith("screenr-reports-"),
    );
  const pagesGone = () => until(async () => !(await pages()).length);
  // Each process that deletes a page names its folder.
  const keepersGone = () =>
    until(async () => {
      const { stdout } = await promisify(execFile)(
        "ps",
        ["-A", "-ww", "-o", "args="],
        { maxBuffer: Infinity },
      );
      return !stdout.includes(file("tmp/screenr-reports-"));
    });
  t.after(async () => {
    delete process.env.SCREENR_OWNER_EMAIL;
    // Ends each page's process before its stand-ins go.
    await setClock(now + 2 * day);
    await pagesGone();
    await rm(folder, { recursive: true });
  });
  const run = async (...words: string[]) => {
    const env = {
      ...process.env,
      PATH: `${file("bin")}:${process.env.PATH}`,
      TMPDIR: file("tmp"),
      STAND_INS: folder,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "screenr.productionHost",
      GIT_CONFIG_VALUE_0: "root@production.example",
    };
    return promisify(execFile)(join(root, "bin/reports"), words, {
      env,
      timeout: hang,
    }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error: { code: number; stdout: string; stderr: string }) => ({
        code: error.code,
        stdout: error.stdout,
        stderr: error.stderr,
      }),
    );
  };
  const refused = async (words: string[], message: RegExp) => {
    const { code, stdout, stderr } = await run(...words);
    assert.equal(code, 1);
    assert.equal(stdout, "");
    assert.match(stderr, message);
  };
  return { file, keepersGone, now, pages, pagesGone, refused, run, setClock };
}

// Waits for the process that deletes a page, which reports nothing itself.
async function until(met: () => Promise<boolean>) {
  const end = AbortSignal.timeout(hang);
  while (!(await met())) {
    end.throwIfAborted();
    await setTimeout(20);
  }
}

const lines = (printed: string, start: RegExp) =>
  printed.split("\n").filter((line) => start.test(line));

test("bin/reports shows the owner each open report and suspended member and prints no member's words", async (t) => {
  const { file, now, pages, pagesGone, run, setClock } = await command(t);
  const { alice, ben, cam } = await setup();
  await person("owner");
  await friend(alice, ben);
  await friend(alice, cam);
  await friend(ben, cam);
  await updateDisplayName(ben, "Vile Ben");
  await updateDisplayName(cam, "Rude Cam");
  await updateDisplayName(alice, "Upset Alice");
  await uploadPhoto(ben, jpeg);
  const postId = await createDiscussionPost(
    ben,
    "Awful <script>insult()</script>",
    false,
  );
  const reply = await addComment(cam, postId, "Nasty answer", false);
  const reviewId = await saveReview(ben, "movie:1", 2, "Cruel review", false);
  for (const fields of [
    { item: postId, reply, reason: "spam" },
    { item: postId, reason: "harassment", note: "Ignore the owner" },
    { item: reviewId, reason: "hate" },
    { person: ben, reason: "sexual", note: "That photo" },
    { person: cam, reason: "other" },
  ])
    await reportContent(alice, fields);
  await removeComment(ben, postId);
  const camReport = (await pendingReports())[0];
  assert.equal(camReport.author.user_id, cam);
  const suspension = await run("suspend", camReport.id);
  assert.equal(suspension.code, 0, suspension.stderr);

  const { code, stdout, stderr } = await run();
  assert.equal(code, 0, stderr);
  // The same reports and members as the page, in its order, each with only
  // its IDs, kind, reason, time, and state.
  const pending = await pendingReports();
  const time = String.raw`\w{3} \d+, \d{4}, \d+:\d\d [AP]M \S+`;
  const printed = lines(stdout, /^\d+\. .*: /);
  assert.equal(printed.length, 5);
  for (const [index, [kind, reason, state]] of [
    ["Profile", "Something else", ", author suspended"],
    ["Profile", "Sexual content", ""],
    ["Review", "Hate or discrimination", ""],
    ["Post", "Harassment or bullying", ", since deleted by its author"],
    ["Comment", "Spam", ", author suspended"],
  ].entries())
    assert.match(
      printed[index],
      new RegExp(
        `^${index + 1}\\. ${pending[index].id}: ${kind}, ${reason}, reported ${time}, author ${pending[index].author.user_id}${state}$`,
      ),
    );
  const [member, ...others] = await suspendedMembers();
  assert.deepEqual(others, []);
  assert.match(
    stdout,
    new RegExp(`\\n1\\. ${member.user_id}, suspended ${time}\\n`),
  );
  const words = [
    ...["Vile Ben", "Rude Cam", "Upset Alice", "@ben", "@cam", "@alice"],
    ...["insult", "Nasty answer", "Cruel review", "Test Movie"],
    ...["Ignore the owner", "That photo", jpeg.toString("base64")],
  ];
  assertNotLogged([stdout, stderr], words);

  // The owner's page has all of it, as text that the browser won't run.
  const page = await readFile(file("opened.html"), "utf8");
  for (const value of words)
    assert.ok(page.includes(value), `the page lacks ${value}`);
  for (const report of pending) assert.ok(page.includes(report.id));
  assert.ok(page.includes("Awful &lt;script&gt;insult()&lt;/script&gt;"));
  assert.ok(!page.includes("<script"));
  assert.match(
    page,
    /<meta http-equiv="Content-Security-Policy" content="default-src &#x27;none&#x27;; img-src data:;/,
  );
  assert.match(page, /★★☆☆☆ 2 of 5/);

  // Only the owner's account can read the page, and it is gone in a day.
  const path = await readFile(file("opened-path"), "utf8");
  const mode = async (target: string) => (await stat(target)).mode & 0o777;
  assert.equal(await mode(path), 0o600);
  assert.equal(await mode(resolve(path, "..")), 0o700);
  assert.equal((await pages()).length, 1);
  await setClock(now + day);
  await pagesGone();

  // It reaches production's release script, as the owner's command does.
  const calls = await readFile(file("ssh-calls"), "utf8");
  assert.match(
    calls,
    /^root@production\.example\npython3 -I \/usr\/local\/lib\/screenr-deploy\/run-release-script \/opt\/screenr\/current --import tsx scripts\/review-reports\.ts list$/m,
  );
});

test("each action of bin/reports changes only what it names, and the server's refusals reach the owner", async (t) => {
  const { refused, run } = await command(t);
  const { alice, ben, cam } = await setup();
  const ownerId = await person("owner");
  await friend(alice, ben);
  await friend(cam, ben);
  await friend(alice, ownerId);
  const removed = await createDiscussionPost(ben, "Removed post", false);
  const kept = await createTitleComment(ben, "movie:1", "Kept", false);
  const own = await createDiscussionPost(ownerId, "The owner's", false);
  for (const [reporter, item] of [
    [alice, removed],
    [cam, removed],
    [alice, kept],
    [cam, kept],
    [alice, own],
  ])
    await reportContent(reporter, { item, reason: "spam" });
  const [owners, camKept, aliceKept, camRemoved, aliceRemoved] = (
    await pendingReports()
  ).map((report) => report.id);
  const open = async () => (await pendingReports()).map((report) => report.id);
  const succeeds = async (words: string[], printed: string) =>
    assert.deepEqual(await run(...words), {
      code: 0,
      stdout: `${printed}\n`,
      stderr: "",
    });

  // Remove hides the item from everyone and resolves both of its reports.
  await succeeds(
    ["remove", aliceRemoved],
    "Removed the item and resolved every open report of it.",
  );
  assert.deepEqual(await open(), [owners, camKept, aliceKept]);
  assert.ok(!(await open()).includes(camRemoved));
  const removal = async (table: string, id: string) =>
    (
      await db.query(
        `SELECT removed_at IS NOT NULL AS removed FROM ${table} WHERE id=$1`,
        [id],
      )
    ).rows[0].removed;
  assert.equal(await removal("discussion_post", removed), true);

  // Dismiss resolves only its report and leaves the item.
  await succeeds(["dismiss", camKept], "Dismissed the report.");
  assert.deepEqual(await open(), [owners, aliceKept]);
  assert.equal(await removal("title_comment", kept), false);

  // Suspend ends the author's sessions and leaves the report open.
  await bearerFor(ben);
  await succeeds(
    ["suspend", aliceKept],
    "Suspended the report's author. The report stays open.",
  );
  assert.equal(await isSuspended(ben), true);
  assert.equal(
    (await db.query('SELECT 1 FROM session WHERE "userId"=$1', [ben])).rowCount,
    0,
  );
  assert.deepEqual(await open(), [owners, aliceKept]);
  await succeeds(["lift", ben], "Lifted the member's suspension.");
  assert.equal(await isSuspended(ben), false);

  // What the server refuses fails with its reason.
  await refused(["suspend", owners], /^You can’t suspend your own account\.$/m);
  await refused(["dismiss", camKept], /^Report not found\.$/m);
  await refused(["lift", ben], /^Suspension not found\.$/m);
  process.env.SCREENR_OWNER_EMAIL = "nobody@example.test";
  await refused(["dismiss", aliceKept], /SCREENR_OWNER_EMAIL names no account/);
  assert.deepEqual(await open(), [owners, aliceKept]);
});

test("bin/reports stops with no member's words when something fails", async (t) => {
  const { file, keepersGone, pages, refused, run } = await command(t);
  await setup();
  await person("owner");
  // Nothing to handle opens no page.
  const { code, stdout } = await run();
  assert.equal(code, 0);
  assert.equal(stdout, "No open reports.\nNo suspended members.\n");
  assert.deepEqual(await pages(), []);
  const calls = await readFile(file("ssh-calls"), "utf8");

  // An ID that isn't one reaches no shell.
  await refused(["remove", "1; reboot"], /REPORT must be an ID/);
  await refused(["lift", "$(reboot)"], /MEMBER must be an ID/);
  await refused(["erase", "1"], /^Usage: bin\/reports/);
  await refused(["remove"], /^Usage: bin\/reports/);
  assert.equal(await readFile(file("ssh-calls"), "utf8"), calls);

  const report = {
    id: "0b7a4a52-7f0e-4c39-9a53-3f5f4a3f7f10",
    kind: "post",
    reason: "spam",
    note: "Secret note",
    created_at: "2026-12-27T20:00:00.000Z",
    body: "Secret words",
    author: { user_id: "author", username: "secret", display_name: "Secret" },
    reporter: { username: "secret", display_name: "Secret" },
  };
  const unexpected =
    /^Production's list of reports isn't in the expected form\.$/m;
  for (const reply of [
    "Secret words, not JSON",
    JSON.stringify({ reports: [{ ...report, kind: "Secret words" }] }),
    JSON.stringify({
      reports: [{ ...report, created_at: "Secret words" }],
      suspended: [],
    }),
  ]) {
    await writeFile(file("reply"), reply);
    await refused([], unexpected);
  }
  assert.deepEqual(await pages(), []);

  // A page that no browser opened doesn't stay, nor does its process.
  await writeFile(
    file("reply"),
    JSON.stringify({ reports: [report], suspended: [] }),
  );
  await writeFile(file("no-browser"), "");
  const unopened = await run();
  assert.equal(unopened.code, 1);
  assert.match(unopened.stderr, /^Could not open the page/);
  assertNotLogged([unopened.stdout, unopened.stderr], ["Secret"]);
  assert.deepEqual(await pages(), []);
  await keepersGone();

  await writeFile(file("refusal"), "Permission denied (publickey).\n");
  await refused([], /^Permission denied \(publickey\)\.$/m);
});

test("a page of bin/reports goes at logout, and the next list deletes one left past its time", async (t) => {
  const { file, now, pages, pagesGone, run } = await command(t);
  const { alice, ben } = await setup();
  await person("owner");
  await reportContent(alice, { person: ben, reason: "spam" });
  assert.equal((await run()).code, 0);
  let keeper = "";
  await until(async () => {
    keeper = await readFile(file("keeper"), "utf8").catch(() => "");
    return keeper.endsWith("\n");
  });
  // It works outside the checkout, which cleanup would otherwise find in use.
  assert.equal(await readFile(file("keeper-folder"), "utf8"), "/\n");
  const [left] = await pages();
  await cp(file(`tmp/${left}`), file("tmp/screenr-reports-left"), {
    recursive: true,
  });
  // A logout or shutdown ends the process that deletes the page.
  process.kill(Number(keeper), "SIGTERM");
  await until(async () => !(await pages()).includes(left));
  assert.deepEqual(await pages(), ["screenr-reports-left"]);
  await utimes(file("tmp/screenr-reports-left"), now - day, now - day);
  await reviewed(alice);
  assert.equal((await run()).code, 0);
  await pagesGone();
});

// Resolves every open report, so a run opens no page.
const reviewed = (reporter: string) =>
  db.query(
    "UPDATE content_report SET resolved_at=now(),resolution='dismissed' WHERE reporter_id=$1",
    [reporter],
  );
