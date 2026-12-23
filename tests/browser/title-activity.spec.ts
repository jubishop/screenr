import { expect, type Locator } from "@playwright/test";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { friend, userId } from "./member-fixture";
import {
  chooseStatus,
  entryStatusButton,
  entryStatusName,
} from "./watch-status";
import { retryBusyWrites } from "./busy-writes";
import {
  chooseEntryAction,
  entryMenuButton,
  entryMenuItem,
  expectEntryActions,
} from "./entry-menu";

const { updateTitleActivity } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);
const { addComment } = retryBusyWrites(
  await import("../../src/server/comments"),
);

test("title and feed actions switch exclusively and restore each original discussion", async ({
  page,
  member,
  signIn,
}) => {
  const ownerPage = await member("exclusiveowner");
  const owner = await userId(ownerPage);
  const viewer = await signIn(page, "exclusiveviewer");
  await friend(owner, viewer);
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name) VALUES
    ('movie:987654','movie',987654,'The Lantern Room') ON CONFLICT DO NOTHING`);
  const friendItem = await updateTitleActivity(
    owner,
    "movie:987654",
    "recommended",
    true,
  );
  const recommendation = await updateTitleActivity(
    viewer,
    "movie:987654",
    "recommended",
    true,
  );
  const recommendationReply = await addComment(
    owner,
    recommendation,
    "Recommendation discussion",
    false,
  );
  const wanted = await updateTitleActivity(
    viewer,
    "movie:987654",
    "want_to_watch",
    true,
  );
  const wantedReply = await addComment(
    owner,
    wanted,
    "Watch discussion",
    false,
  );
  await updateTitleActivity(viewer, "movie:987654", "recommended", true);
  await page.setViewportSize({ width: 390, height: 900 });

  const button = (scope: Locator, name: string) =>
    scope.getByRole("button", { name, exact: true });
  // A full feed entry's Recommend, in its menu, and its status button.
  async function entryStates(
    entry: Locator,
    recommended: boolean,
    want: boolean,
  ) {
    await expect(entryStatusButton(entry)).toHaveAccessibleName(
      entryStatusName(want ? "Want to watch" : undefined),
    );
    await entryMenuButton(entry).click();
    await expect(
      entryMenuItem(entry, recommended ? "Recommended" : "Recommend"),
    ).toHaveAttribute("aria-checked", String(recommended));
    await page.keyboard.press("Escape");
  }
  // The title page header's buttons.
  async function states(scope: Locator, recommended: boolean, want: boolean) {
    await expect(
      button(scope, recommended ? "✓ Recommended" : "Recommend to friends"),
    ).toBeVisible();
    await expect(
      button(scope, want ? "✓ Want to watch" : "+ Want to watch"),
    ).toBeVisible();
    await expect(
      button(scope, recommended ? "Recommend to friends" : "✓ Recommended"),
    ).toHaveCount(0);
    await expect(
      button(scope, want ? "+ Want to watch" : "✓ Want to watch"),
    ).toHaveCount(0);
  }
  // Title page entries are compact; their header owns the title actions.
  for (const path of ["/people/exclusiveowner", "/"]) {
    await page.goto(path);
    const entry = page.locator(`[data-item-id="${friendItem}"]`);
    await entryStates(entry, true, false);
    await chooseStatus(page, "Want to watch", entry);
    await entryStates(entry, false, true);
    await page.reload();
    await entryStates(entry, false, true);
    await chooseEntryAction(entry, "Recommend");
    await entryStates(entry, true, false);
    await chooseEntryAction(entry, "Recommended");
    await entryStates(entry, false, false);
    await chooseEntryAction(entry, "Recommend");
    await entryStates(entry, true, false);
    await page.reload();
    await entryStates(entry, true, false);
  }

  await page.goto("/titles/movie/987654");
  const compact = page.locator(`[data-item-id="${friendItem}"]`);
  await expectEntryActions(compact, ["Copy link to discussion"]);
  await expect(entryStatusButton(compact)).toHaveCount(0);
  // The title header's status menu chooses Want to watch.
  const header = page.locator(".title-hero .inline-actions");
  await states(header, true, false);
  await chooseStatus(page, "Want to watch");
  await states(header, false, true);
  const recEntry = page.locator(`[data-item-id="${recommendation}"]`);
  const watchEntry = page.locator(`[data-item-id="${wanted}"]`);
  await expect(recEntry).toContainText("removed their recommendation");
  await expect(
    recEntry.locator(`[data-comment-id="${recommendationReply}"]`),
  ).toContainText("Recommendation discussion");
  await expect(
    watchEntry.locator(`[data-comment-id="${wantedReply}"]`),
  ).toContainText("Watch discussion");
  await chooseStatus(page, "Clear status");
  await states(header, false, false);
  await chooseStatus(page, "Want to watch");
  await states(header, false, true);
  await expect(watchEntry).toContainText("wants to watch");
  await button(header, "Recommend to friends").click();
  await states(header, true, false);
  await expect(recEntry).toContainText("recommends");
  await expect(
    recEntry.locator(`[data-comment-id="${recommendationReply}"]`),
  ).toContainText("Recommendation discussion");
  await expect(watchEntry).toContainText("removed Want to watch");
  await page.reload();
  await states(header, true, false);
  await expect(
    watchEntry.locator(`[data-comment-id="${wantedReply}"]`),
  ).toContainText("Watch discussion");

  // The friend's own choice is unaffected by the viewer's changes.
  await ownerPage.goto("/people/exclusiveviewer");
  await entryStates(
    ownerPage.locator(`[data-item-id="${recommendation}"]`),
    true,
    false,
  );
});
