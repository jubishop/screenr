import { expect, type Request, type Response } from "@playwright/test";
import { test } from "./monitored-test";
import { db } from "./database-fixture";
import { prepareFriendship } from "./member-fixture";
import { apiWrite } from "./busy-writes";
import { commits } from "../../scripts/browser-interactive";
import { nextPoll } from "./refresh-helpers";
import { chooseStatus, entryStatusName, statusButton } from "./watch-status";

const isScreenRead = (read: Request | Response) =>
  new URL(read.url()).pathname === "/api/screenr/screen";

test("unchanged refreshes send no body and render nothing, while changes and times still update", async ({
  member,
}) => {
  const poster = await member("unchangedposter");
  const viewer = await member("unchangedviewer");
  await prepareFriendship(poster, viewer);
  const { id: entry } = await apiWrite(poster, "activity", {
    title: "movie:987654",
    field: "recommended",
    value: true,
  });
  // Relative times last only until the reader's midnight, so the entry and
  // the viewer's clock share a fixed noon, ahead of the reply's real time.
  const noon = Date.parse(`${new Date().getUTCFullYear() + 1}-06-15T19:00:00Z`);
  await db.query("UPDATE feed_item SET activity_at=$1 WHERE id=$2", [
    new Date(noon).toISOString(),
    entry,
  ]);
  // Signing in opened a page that polls. Leave it, so the count holds only
  // reads that the next page sends.
  await viewer.goto("about:blank");
  const reads: Response[] = [];
  viewer.on("response", (response) => {
    if (isScreenRead(response)) reads.push(response);
  });
  // Paused timers poll only when the test advances the viewer's clock.
  await viewer.clock.install({ time: noon });
  await viewer.clock.pauseAt(noon + 1000);
  await viewer.goto("/");
  const item = viewer.locator(`[data-item-id="${entry}"]`);
  const time = item.locator("time").first();
  await expect(time).toHaveText("now");
  await item.getByRole("button", { name: "Comment", exact: true }).click();
  const draft = viewer.getByLabel("Add your reply");
  await draft.fill("Keep this unsent reply");
  // The page brought its first screen, so loading it didn't read again.
  expect(reads).toHaveLength(0);

  const rendered = await commits(viewer);
  expect(rendered).toBeGreaterThan(0);
  let version: string | null = null;
  for (let poll = 0; poll < 2; poll++) {
    const read = await nextPoll(viewer, isScreenRead);
    expect(read.status()).toBe(304);
    expect((await read.request().sizes()).responseBodySize).toBe(0);
    version ??= await read.request().headerValue("if-none-match");
    expect(await read.request().headerValue("if-none-match")).toBe(version);
  }
  expect(version).toMatch(/^W\/"[\w-]{43}"$/);
  expect(await commits(viewer)).toBe(rendered);
  await expect(draft).toHaveValue("Keep this unsent reply");

  // A change sends the whole screen, which the page renders.
  await apiWrite(poster, "comment", {
    conversation: entry,
    body: "A reply after quiet refreshes",
    spoiler: false,
  });
  const changed = await nextPoll(viewer, isScreenRead);
  expect(changed.status()).toBe(200);
  expect((await changed.request().sizes()).responseBodySize).toBeGreaterThan(0);
  const newActivity = viewer.getByRole("button", { name: /New activity/ });
  await expect(newActivity).toBeVisible();
  expect(await commits(viewer)).toBeGreaterThan(rendered);
  const latest = await nextPoll(viewer, isScreenRead);
  expect(latest.status()).toBe(304);
  expect(await latest.request().headerValue("if-none-match")).toBe(
    changed.headers().etag,
  );

  // Relative times advance without a changed refresh.
  await expect(time).toHaveText("now");
  await viewer.clock.fastForward(60_000);
  await expect(time).toHaveText("1m");
  await newActivity.click();
  await expect(
    viewer.getByText("A reply after quiet refreshes", { exact: true }),
  ).toBeVisible();
  await expect(draft).toHaveValue("Keep this unsent reply");
});

test("Back and Forward read the screen at once instead of showing the copy cached before a change", async ({
  member,
}) => {
  const friend = await member("historyfriend");
  const viewer = await member("historyviewer");
  await prepareFriendship(friend, viewer);
  const recommended = await apiWrite(friend, "activity", {
    title: "movie:987654",
    field: "recommended",
    value: true,
  });
  const entry = viewer.locator(`[data-item-id="${recommended.id}"]`);
  const status = (label?: string) =>
    entry.getByRole("button", { name: entryStatusName(label), exact: true });
  const ownEntry = viewer
    .locator(".activity-by")
    .filter({ hasText: "historyviewer wants to watch" });
  // Paused timers never poll, so only a read on arrival can bring the change
  // to a screen that history navigation restores.
  await viewer.clock.install();
  await viewer.clock.pauseAt(Date.now() + 1000);
  await viewer.goto("/");
  await expect(status()).toBeVisible();
  await entry.getByRole("heading", { level: 2 }).getByRole("link").click();
  await expect(
    viewer.getByRole("heading", { level: 1, name: "The Lantern Room" }),
  ).toBeVisible();
  await chooseStatus(viewer, "Want to watch");

  await viewer.goBack();
  await expect(status("Want to watch")).toBeVisible();
  await expect(ownEntry).toBeVisible();
  await viewer.goForward();
  await expect(statusButton(viewer)).toHaveText("Want to watch");
});
