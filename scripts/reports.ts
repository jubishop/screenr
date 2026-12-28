import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ReviewAction } from "../src/server/reports";
import type { ReviewList } from "./review-reports";
import {
  kindNames,
  reasonLabels,
  reportsPage,
  shownTime,
} from "./reports-page";

// bin/reports: the owner's review of members' reports, run on their Mac by an
// agent (docs/data-and-access.md#the-reports-command). Production's side is
// scripts/review-reports.ts. The owner reads and the agent acts: names, notes,
// reported text, and photos go only to a private page that opens in the
// owner's browser, and this prints none of them, since what it prints becomes
// model input, which could also let a member's words steer the agent.

const usage = `Usage: bin/reports
       bin/reports remove|dismiss|suspend REPORT
       bin/reports lift MEMBER

Without an action, lists production's open reports and suspended members by
ID, and opens a private page with their details for the owner to read. Never
read that page yourself: ask the owner which action to take on each.

  remove   Hide the item from everyone, its author included, and resolve every
           open report of it. A profile loses its photo and display name.
  dismiss  Resolve only this report.
  suspend  Sign the report's author out everywhere and hide everything they
           wrote until it is lifted. The report stays open.
  lift     Lift a member's suspension.

Production's SSH destination is the Git config key screenr.productionHost.`;

const done: Record<ReviewAction | "lift", string> = {
  remove: "Removed the item and resolved every open report of it.",
  dismiss: "Dismissed the report.",
  suspend: "Suspended the report's author. The report stays open.",
  lift: "Lifted the member's suspension.",
};

const run = promisify(execFile);
const reportId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const memberId = /^[\w-]{1,255}$/;

// Runs production's side over SSH, through the release's one-off script
// runner, and returns what it prints. An error never repeats that.
async function production(...words: string[]) {
  const host = await run("git", ["config", "--get", "screenr.productionHost"])
    .then(({ stdout }) => stdout.trim())
    .catch(() => "");
  if (!host || host.startsWith("-"))
    throw new Error(
      "Name production's SSH destination with: git config screenr.productionHost root@YOUR_SSH_HOST",
    );
  const command = `python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx scripts/review-reports.ts ${words.join(" ")}`;
  try {
    const { stdout } = await run(
      "ssh",
      ["-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", host, command],
      { maxBuffer: Infinity, timeout: 5 * 60_000 },
    );
    return stdout;
  } catch (error) {
    const { stderr, code, signal } = error as {
      stderr?: string;
      code?: number | string;
      signal?: string;
    };
    throw new Error(
      stderr?.trim() ||
        `Production didn't answer: ssh ended with ${signal ?? code}.`,
    );
  }
}

// The list, once everything that this prints from it has the form of an ID, a
// time, or a known kind or reason, so no member's words can stand in for one.
// JSON.parse's own error would quote what it read.
function parsedList(printed: string): ReviewList {
  const time = (value: string) => new Date(value).toISOString() === value;
  try {
    const list = JSON.parse(printed) as ReviewList;
    if (
      list.reports.every(
        (report) =>
          reportId.test(report.id) &&
          memberId.test(report.author.user_id) &&
          Object.hasOwn(kindNames, report.kind) &&
          Object.hasOwn(reasonLabels, report.reason) &&
          time(report.created_at),
      ) &&
      list.suspended.every(
        (member) => memberId.test(member.user_id) && time(member.suspended_at),
      )
    )
      return list;
  } catch {
    // Reported below.
  }
  throw new Error("Production's list of reports isn't in the expected form.");
}

// Each page is in a private folder of its own in the user's temporary folder,
// which macOS empties at startup. A process that outlives this one deletes it
// after `pageLife`, by the clock so that sleep doesn't extend it, or when a
// logout or shutdown ends that process. It ends within a minute of a page
// deleted sooner, and works outside the checkout, which would otherwise look in
// use to cleanup. Each listing also deletes what an earlier one left past that
// time, as when something killed its process.
const pageLife = 12 * 60 * 60_000;
const pagePrefix = "screenr-reports-";
const holder = `trap 'rm -rf -- "$1"' EXIT
trap 'exit 0' HUP INT TERM
while [ -e "$1" ] && [ "$(date +%s)" -lt "$2" ]; do sleep 60 & wait $!; done`;

async function deleteOldPages() {
  for (const name of await readdir(tmpdir())) {
    if (!name.startsWith(pagePrefix)) continue;
    const folder = join(tmpdir(), name);
    const made = await stat(folder).catch(() => null);
    if (made && made.mtimeMs < Date.now() - pageLife)
      await rm(folder, { recursive: true, force: true });
  }
}

async function openPage(list: ReviewList) {
  const deleted = new Date(Date.now() + pageLife);
  const folder = await mkdtemp(resolve(tmpdir(), pagePrefix));
  try {
    const seconds = Math.floor(deleted.getTime() / 1000);
    const keeper = spawn(
      "/bin/sh",
      ["-c", holder, "sh", folder, `${seconds}`],
      {
        cwd: "/",
        detached: true,
        stdio: "ignore",
      },
    );
    await once(keeper, "spawn");
    keeper.unref();
    const page = join(folder, "reports.html");
    await writeFile(page, reportsPage(list, deleted), { mode: 0o600 });
    await run("open", [page]);
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw new Error(
      `Could not open the page with the details, so it is deleted: ${(error as Error).message}`,
    );
  }
  return deleted;
}

async function list() {
  await deleteOldPages();
  const found = parsedList(await production("list"));
  const { reports, suspended } = found;
  console.log(
    reports.length
      ? "Open reports, newest first. Act on each within 24 hours."
      : "No open reports.",
  );
  reports.forEach((report, index) =>
    console.log(
      [
        `${index + 1}. ${report.id}: ${kindNames[report.kind]}`,
        reasonLabels[report.reason],
        `reported ${shownTime(report.created_at)}`,
        `author ${report.author.user_id}`,
        ...(report.author.suspended ? ["author suspended"] : []),
        ...(report.gone ? ["since deleted by its author"] : []),
      ].join(", "),
    ),
  );
  console.log(
    suspended.length
      ? "Suspended members, most recently suspended first."
      : "No suspended members.",
  );
  suspended.forEach((member, index) =>
    console.log(
      `${index + 1}. ${member.user_id}, suspended ${shownTime(member.suspended_at)}`,
    ),
  );
  if (!reports.length && !suspended.length) return;
  const deleted = await openPage(found);
  console.log(
    `The owner's browser has their details, on a private page that deletes itself around ${shownTime(deleted.toISOString())}. Don't read it: ask the owner which action to take on each.`,
  );
}

async function act(action: keyof typeof done, id: string) {
  const [form, name] =
    action === "lift" ? [memberId, "MEMBER"] : [reportId, "REPORT"];
  if (!form.test(id))
    throw new Error(`${name} must be an ID that bin/reports lists.`);
  await production(action, id);
  console.log(done[action]);
}

try {
  const [action, id, ...rest] = process.argv.slice(2);
  if (action === "--help" || action === "-h") console.log(usage);
  else if (action === undefined) await list();
  else if (Object.hasOwn(done, action) && id !== undefined && !rest.length)
    await act(action as keyof typeof done, id);
  else throw new Error(usage);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
