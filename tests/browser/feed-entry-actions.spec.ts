import { expect, type Locator, type Page } from "@playwright/test";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { friend, person, userId } from "./member-fixture";
import { failAction } from "./action-errors";
import {
  failOneRead,
  keepThroughFailedRead,
  openWithoutPolling,
  refreshOnReturn,
} from "./refresh-helpers";
import { expectThemedPage } from "./contrast";
import {
  chooseStatus,
  entryStatusButton,
  entryStatusName,
} from "./watch-status";
import { retryBusyWrites } from "./busy-writes";
import {
  chooseEntryAction,
  entryMenu,
  entryMenuButton,
  entryMenuItem,
  expectEntryActions,
} from "./entry-menu";

const { updateTitleActivity, watchStatus } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);
const { saveReview } = retryBusyWrites(
  await import("../../src/server/reviews"),
);
const { addComment, createTitleComment } = retryBusyWrites(
  await import("../../src/server/comments"),
);
const { setReaction } = retryBusyWrites(
  await import("../../src/server/reactions"),
);

// A feed entry's three actions and its More actions menu
// (docs/interface-design.md#three-actions-under-each-post--2026-12-23).

async function titles(rows: [id: string, name: string][]) {
  for (const [id, name] of rows) {
    const [kind, tmdb] = id.split(":");
    await db.query(
      `INSERT INTO title(id,kind,tmdb_id,name,release_date) VALUES($1,$2,$3,$4,'2024-01-01')
      ON CONFLICT DO NOTHING`,
      [id, kind, Number(tmdb), name],
    );
  }
}
const action = (scope: Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
// Where the reader saved each title to Want to watch, for usage telemetry.
async function saves(viewer: string) {
  return (
    await db.query(
      "SELECT title_id,surface FROM want_to_watch_save WHERE user_id=$1 ORDER BY title_id",
      [viewer],
    )
  ).rows;
}
// An icon button names its action, shows the name as its tooltip, and shows
// no text.
async function expectIcon(button: Locator, name: string) {
  await expect(button).toBeVisible();
  await expect(button).toHaveAccessibleName(name);
  await expect(button).toHaveAttribute("title", name);
  await expect(button).toHaveText("");
  await expect(button.locator("svg")).not.toHaveCount(0);
}
// The watch status button keeps its icon and full name, and shows its status
// beside the icon, or "Watch" without one, where that fits.
const statusLabel = (entry: Locator) => entry.locator(".status-label");
async function expectStatus(entry: Locator, status?: string, fits = true) {
  const button = entryStatusButton(entry);
  await expect(button).toHaveAccessibleName(entryStatusName(status));
  await expect(button).toHaveAttribute("title", entryStatusName(status));
  await expect(button.locator("svg")).toHaveCount(2);
  await expect(statusLabel(entry)).toHaveText(status ?? "Watch");
  await expect(statusLabel(entry)).toBeVisible({ visible: fits });
}
// The entry's action line holds exactly these buttons, on one line inside the
// page.
async function expectOneLine(page: Page, entry: Locator, names: string[]) {
  const buttons = entry.locator(".activity-card .item-actions button");
  await expect(buttons).toHaveCount(names.length);
  const centers: number[] = [];
  for (const [index, name] of names.entries()) {
    await expect(buttons.nth(index)).toHaveAccessibleName(name);
    const { x, y, width, height } = (await buttons.nth(index).boundingBox())!;
    expect(x + width).toBeLessThanOrEqual(page.viewportSize()!.width);
    centers.push(y + height / 2);
  }
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
}
// Doubles the entry's text, as a browser's text setting does.
const doubleText = (entry: Locator) =>
  entry.evaluate((root) => {
    const sizes = [root, ...root.querySelectorAll<HTMLElement>("*")].map(
      (element) => [element, parseFloat(getComputedStyle(element).fontSize)],
    ) as [HTMLElement, number][];
    for (const [element, size] of sizes)
      element.style.fontSize = `${size * 2}px`;
  });

test("each post's row holds the watch status, React, and Comment on one phone line, and its More actions menu holds the rest", async ({
  member,
}) => {
  const page = await member("iconviewer");
  const viewer = await userId(page);
  const maya = await person("iconmaya", "Maya Icon");
  await friend(viewer, maya);
  await titles([
    ["tv:998401", "Harbor Lights"],
    ["movie:998402", "Paper Boats"],
  ]);
  // A friend's review, which Report adds to, and the reader's own entries.
  const review = await saveReview(
    maya,
    "tv:998401",
    4,
    "Slow, then wonderful.",
    false,
  );
  const reply = await addComment(maya, review!, "Season two is better", false);
  const own = await updateTitleActivity(
    viewer,
    "movie:998402",
    "recommended",
    true,
  );
  const comment = await createTitleComment(
    viewer,
    "tv:998401",
    "Starting tonight",
    false,
  );
  const row = [entryStatusName(), "React", "Comment"];
  const entry = page.locator(`[data-item-id="${review}"]`);
  const card = entry.locator(".activity-card");
  const replied = entry.locator(`[data-comment-id="${reply}"]`);
  const ownEntry = page.locator(`[data-item-id="${own}"]`);
  const ownComment = page.locator(`[data-item-id="${comment}"]`);

  for (const path of ["/", "/people/iconmaya"]) {
    await page.goto(path);
    await expectStatus(entry);
    await expectOneLine(page, entry, row);
    for (const name of ["React", "Comment"])
      await expectIcon(action(card, name), name);
    await expectIcon(entryMenuButton(entry), "More actions");
    await expectEntryActions(entry, [
      "Recommend",
      "Rate or review",
      "Copy link to discussion",
      "Report",
    ]);
    for (const name of ["Reply", "React"])
      await expectIcon(action(replied, name), name);
  }

  // The reader's own entries offer the same actions, showing their choices,
  // with Delete in Report's place on what they wrote.
  await page.goto("/");
  await expectOneLine(page, ownEntry, row);
  await expectEntryActions(ownEntry, [
    "✓Recommended",
    "Rate or review",
    "Copy link to discussion",
  ]);
  await expectEntryActions(ownComment, [
    "Recommend",
    "Rate or review",
    "Copy link to discussion",
    "Delete",
  ]);

  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await entry.scrollIntoViewIfNeeded();
    await expectOneLine(page, entry, row);
    await card.screenshot({ path: `.cache/feed-entry-actions-${width}.png` });
  }

  // Compact title page entries leave the title actions to the header.
  await page.goto("/titles/tv/998401");
  await expect(entry).toHaveClass(/compact/);
  await expectOneLine(page, entry, row.slice(1));
  for (const name of ["React", "Comment"])
    await expectIcon(action(card, name), name);
  await expectEntryActions(entry, ["Copy link to discussion", "Report"]);
  await expectEntryActions(ownComment, ["Copy link to discussion", "Delete"]);
  await expectIcon(action(replied, "Reply"), "Reply");
  await entry.screenshot({ path: ".cache/feed-entry-actions-compact.png" });

  // Withdrawing Recommend takes the reader's own entry, and the menu with it,
  // out of the feed, so focus moves to the nearest entry.
  await page.goto("/");
  await chooseEntryAction(ownEntry, "Recommended");
  await expect(ownEntry).toBeHidden();
  await expect(page.locator("article.feed-entry:focus")).toHaveCount(1);
});

test("a post's More actions menu works by keyboard, closes on Escape, an outside click, or a move away, and stays on a phone screen", async ({
  member,
}) => {
  const page = await member("menukeys");
  const viewer = await userId(page);
  const maya = await person("menukeysmaya", "Maya Menu");
  await friend(viewer, maya);
  await titles([["movie:998403", "Signal Hill"]]);
  const review = await saveReview(maya, "movie:998403", 3, "Quiet.", false);
  await page.goto("/");
  const entry = page.locator(`[data-item-id="${review}"]`);
  const button = entryMenuButton(entry);
  const item = (name: string) => entryMenuItem(entry, name);
  await expect(button).toHaveAttribute("aria-haspopup", "menu");
  await expect(button).toHaveAttribute("aria-expanded", "false");

  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  for (const [key, name] of [
    [null, "Recommend"],
    ["ArrowDown", "Rate or review"],
    ["End", "Report"],
    ["ArrowDown", "Recommend"],
    ["ArrowUp", "Report"],
    ["Home", "Recommend"],
  ] as const) {
    if (key) await page.keyboard.press(key);
    await expect(item(name)).toBeFocused();
  }
  // Recommend is off, and Report stands apart in red.
  await expect(item("Recommend")).toHaveAttribute("aria-checked", "false");
  const color = (name: string) =>
    item(name).evaluate((element) => getComputedStyle(element).color);
  expect(await color("Report")).not.toBe(await color("Recommend"));
  await page.screenshot({ path: ".cache/feed-entry-menu-390.png" });
  await page.keyboard.press("Escape");
  await expect(entryMenu(entry)).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item("Report")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(entryMenu(entry)).toHaveCount(0);
  await button.click();
  await expect(item("Recommend")).toBeFocused();
  await page.mouse.click(2, 400);
  await expect(entryMenu(entry)).toHaveCount(0);

  // The menu stays inside the screen, clear of the phone's header and bar,
  // and opens upward low on the screen; larger text wraps inside it.
  const bounds = async (locator: Locator) => (await locator.boundingBox())!;
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const expectClear = async () => {
    const { x, y, width, height } = await bounds(entryMenu(entry));
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(y).toBeGreaterThanOrEqual(
      (await bounds(page.locator(".sidebar"))).height - 1,
    );
    expect(y + height).toBeLessThanOrEqual((await bounds(nav)).y + 1);
    return { y, height };
  };
  await button.click();
  await expectClear();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 844 });
  await doubleText(entry);
  await button.click();
  await expectClear();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  // The entry moves down until its button sits just above the bar.
  await entry.evaluate(
    (element, floor) => {
      const top = element.getBoundingClientRect().top;
      element.style.marginTop = `${floor - top - 60}px`;
    },
    (await bounds(nav)).y,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await button.click();
  const { y, height } = await expectClear();
  expect(y + height).toBeLessThanOrEqual((await bounds(button)).y);
});

test("a post's watch status shows its words where they fit on one line with React and Comment, and its icon alone elsewhere", async ({
  member,
}) => {
  const page = await member("labelfit");
  const viewer = await userId(page);
  const maya = await person("labelfitmaya", "Maya Label");
  await friend(viewer, maya);
  await titles([["movie:998404", "Night Ferry"]]);
  const id = await updateTitleActivity(
    maya,
    "movie:998404",
    "recommended",
    true,
  );
  const other = await person("labelfitana", "Ana Label");
  await friend(maya, other);
  await page.goto("/");
  const entry = page.locator(`[data-item-id="${id}"]`);
  const row = (status?: string) => [
    entryStatusName(status),
    "React",
    "Comment",
  ];
  await expectStatus(entry);

  // The longest status fits a phone's line without reaction counts.
  await chooseStatus(page, "Stopped watching", entry);
  await expectStatus(entry, "Stopped watching");
  await expectOneLine(page, entry, row("Stopped watching"));

  // Reaction counts take its room, and a wider screen or fewer counts give it
  // back.
  await setReaction(maya, id!, null, "like");
  await setReaction(other, id!, null, "love");
  await expectStatus(entry, "Stopped watching", false);
  await expectOneLine(page, entry, [
    entryStatusName("Stopped watching"),
    "Like: 1",
    "Love: 1",
    "React",
    "Comment",
  ]);
  await entry.screenshot({ path: ".cache/feed-entry-counts-390.png" });
  await page.setViewportSize({ width: 1366, height: 844 });
  await expectStatus(entry, "Stopped watching");
  await page.setViewportSize({ width: 390, height: 844 });
  await expectStatus(entry, "Stopped watching", false);
  for (const person of [maya, other])
    await setReaction(person, id!, null, null);
  await expectStatus(entry, "Stopped watching");

  // Twice the text still fits a short status at 390px. On a narrower screen,
  // the icon stands alone and the row keeps one line.
  await chooseStatus(page, "Finished", entry);
  await doubleText(entry);
  await expectStatus(entry, "Finished");
  await expectOneLine(page, entry, row("Finished"));
  await entry.screenshot({ path: ".cache/feed-entry-large-text-390.png" });
  await page.setViewportSize({ width: 280, height: 844 });
  await expectStatus(entry, "Finished", false);
  await expectOneLine(page, entry, row("Finished"));
});

test("a Recommend that fails from a long post's menu brings its message into view once", async ({
  member,
}) => {
  const page = await member("longpost");
  const maya = await person("longpostmaya", "Maya Long");
  await friend(await userId(page), maya);
  await titles([["movie:998405", "Long Shadows"]]);
  const id = await saveReview(
    maya,
    "movie:998405",
    5,
    "Every scene earns its place. ".repeat(60),
    false,
  );
  await openWithoutPolling(page, "/");
  const entry = page.locator(`[data-item-id="${id}"]`);
  const message = "Screenr is busy. Please try again.";
  await failAction(page, "activity", message);
  await expect(entryStatusButton(entry)).not.toBeInViewport();
  await chooseEntryAction(entry, "Recommend");
  const alert = entry.locator(".action-error");
  await expect(alert).toHaveText(message);
  await expect(alert).toBeInViewport({ ratio: 1 });
  // Clear of the phone's navigation bar, with a pixel for rounding.
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const [shown, bar] = [await alert.boundingBox(), await nav.boundingBox()];
  expect(shown!.y + shown!.height).toBeLessThanOrEqual(bar!.y + 1);
  await expect(entryMenuButton(entry)).toBeFocused();

  // A failed read hides the entry. The next one shows it with its message
  // again, but no longer scrolls there.
  await page.evaluate(() => window.scrollTo(0, 0));
  await failOneRead(page);
  await expect(alert).toHaveCount(0);
  await refreshOnReturn(page);
  await expect(alert).toHaveText(message);
  await expect(alert).not.toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("a feed entry's status menu sets and clears every status and the last-finished date, saving Want to watch from where it was chosen", async ({
  member,
}) => {
  const page = await member("iconstatus");
  const viewer = await userId(page);
  const maya = await person("iconstatusmaya", "Maya Status");
  await friend(viewer, maya);
  await titles([
    ["tv:998411", "Tide Tables"],
    ["movie:998412", "Glass Garden"],
    ["movie:998413", "North Window"],
  ]);
  const show = await updateTitleActivity(
    maya,
    "tv:998411",
    "recommended",
    true,
  );
  const movie = await updateTitleActivity(
    maya,
    "movie:998412",
    "want_to_watch",
    true,
  );
  const own = await updateTitleActivity(
    viewer,
    "movie:998413",
    "recommended",
    true,
  );
  await page.goto("/");
  const entry = page.locator(`[data-item-id="${show}"]`);
  const button = entryStatusButton(entry);
  const menu = entry.getByRole("menu", { name: "Watch status" });
  await expectStatus(entry);
  await expect(button).toHaveAttribute("aria-haspopup", "menu");

  // A TV title offers Caught up; each choice saves with the title page's
  // rules and shows on the button.
  await button.click();
  await expect(menu.getByRole("menuitemradio")).toHaveText([
    "Want to watch",
    "Watching",
    "Caught up",
    "Finished",
    "Stopped watching",
    "Not interested",
  ]);
  await expect(menu.getByRole("menuitemradio").first()).toBeFocused();
  await page.screenshot({ path: ".cache/feed-entry-status-menu-390.png" });
  await expectThemedPage(page, "feed status menu");
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();

  // Low on a phone screen, the panel opens upward when it fits above the
  // button and otherwise scrolls into view, clear of the header and the
  // navigation bar either way.
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const bounds = async (locator: Locator) => (await locator.boundingBox())!;
  const headerHeight = (await bounds(page.locator(".sidebar"))).height;
  async function openClear(scope: Locator) {
    await entryStatusButton(scope).click();
    const panel = await bounds(scope.locator(".status-panel"));
    // A pixel allows for rounding.
    expect(panel.y).toBeGreaterThanOrEqual(headerHeight - 1);
    expect(panel.y + panel.height).toBeLessThanOrEqual(
      (await bounds(nav)).y + 1,
    );
    const opener = await bounds(entryStatusButton(scope));
    await page.keyboard.press("Escape");
    return { panel, opener };
  }
  // With the page at its top, the button sits just above the bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  const low = await bounds(button);
  await page.setViewportSize({
    width: 390,
    height: Math.ceil(low.y + low.height + (await bounds(nav)).height + 4),
  });
  const upward = await openClear(entry);
  expect(upward.panel.y + upward.panel.height).toBeLessThanOrEqual(
    upward.opener.y,
  );
  // Just beneath the header, on a screen too short for the panel beneath the
  // button, it has no room above either.
  const first = page.locator(`[data-item-id="${own}"]`);
  const { panel } = await openClear(first);
  await page.setViewportSize({
    width: 390,
    height: Math.ceil(panel.height + 150),
  });
  await entryStatusButton(first).evaluate((element) =>
    element.scrollIntoView({ block: "start" }),
  );
  expect((await bounds(entryStatusButton(first))).y).toBeLessThan(
    headerHeight + 2,
  );
  await openClear(first);
  await page.setViewportSize({ width: 390, height: 844 });

  for (const status of ["Want to watch", "Watching", "Caught up"]) {
    await chooseStatus(page, status, entry);
    await expectStatus(entry, status);
  }
  expect((await watchStatus(viewer, "tv:998411")).status).toBe("caught_up");
  // Finished sets the reader's local date, which the menu then edits.
  await chooseStatus(page, "Finished", entry);
  const today = await page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, "0"))
      .join("-");
  });
  expect(await watchStatus(viewer, "tv:998411")).toEqual({
    status: "finished",
    finished_on: today,
  });
  await button.click();
  const date = entry.getByLabel("Last finished");
  await expect(date).toHaveValue(today);
  await date.fill("2026-10-01");
  await action(entry, "Save date").click();
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect
    .poll(async () => (await watchStatus(viewer, "tv:998411")).finished_on)
    .toBe("2026-10-01");
  await page.reload();
  await button.click();
  await expect(date).toHaveValue("2026-10-01");
  await action(entry, "Clear date").click();
  await expect
    .poll(async () => (await watchStatus(viewer, "tv:998411")).finished_on)
    .toBeNull();
  await chooseStatus(page, "Stopped watching", entry);
  // Not interested shows too, and the friend's entry stays.
  await chooseStatus(page, "Not interested", entry);
  await expectStatus(entry, "Not interested");
  expect((await watchStatus(viewer, "tv:998411")).status).toBe(
    "not_interested",
  );
  await page.reload();
  await expectStatus(entry, "Not interested");
  await page.screenshot({ path: ".cache/feed-entry-not-interested-390.png" });
  await chooseStatus(page, "Clear status", entry);
  expect(await watchStatus(viewer, "tv:998411")).toEqual({
    status: null,
    finished_on: null,
  });

  // A movie offers no Caught up. Want to watch from a friend's entry reports
  // where it was saved.
  const movieEntry = page.locator(`[data-item-id="${movie}"]`);
  await entryStatusButton(movieEntry).click();
  await expect(
    movieEntry.getByRole("menu").getByRole("menuitemradio"),
  ).toHaveText([
    "Want to watch",
    "Watching",
    "Finished",
    "Stopped watching",
    "Not interested",
  ]);
  await page.keyboard.press("Escape");
  await chooseStatus(page, "Want to watch", movieEntry);

  // The reader's own entry follows the same rules: Want to watch withdraws
  // its Recommend, so the entry leaves and focus moves to the nearest one.
  const ownEntry = page.locator(`[data-item-id="${own}"]`);
  await entryStatusButton(ownEntry).click();
  await ownEntry
    .getByRole("menu")
    .getByRole("menuitemradio", { name: "Want to watch", exact: true })
    .click();
  await expect(ownEntry).toBeHidden();
  await expect(page.locator("article.feed-entry:focus")).toHaveCount(1);
  expect((await watchStatus(viewer, "movie:998413")).status).toBe(
    "want_to_watch",
  );
  expect(await saves(viewer)).toEqual([
    { title_id: "movie:998412", surface: "friend_entry" },
    { title_id: "movie:998413", surface: null },
    { title_id: "tv:998411", surface: "friend_recommendation" },
  ]);

  // A failed change shows its message beneath the entry's action line.
  await failAction(page, "watch-status", "Screenr is busy. Please try again.");
  await entryStatusButton(movieEntry).click();
  await movieEntry
    .getByRole("menu")
    .getByRole("menuitemradio", { name: "Watching", exact: true })
    .click();
  await expect(movieEntry.locator(".action-error")).toHaveText(
    "Screenr is busy. Please try again.",
  );
  await expect(entryStatusButton(movieEntry)).toHaveAccessibleName(
    entryStatusName("Want to watch"),
  );
});

test("a feed entry's review editor saves, edits, and removes the reader's review", async ({
  member,
}) => {
  const page = await member("iconreview");
  const viewer = await userId(page);
  const maya = await person("iconreviewmaya", "Maya Review");
  await friend(viewer, maya);
  await titles([["movie:998421", "Lamplight"]]);
  const recommendation = await updateTitleActivity(
    maya,
    "movie:998421",
    "recommended",
    true,
  );
  await openWithoutPolling(page, "/");
  const entry = page.locator(`[data-item-id="${recommendation}"]`);
  const form = entry.getByRole("form", { name: "Your review" });
  const star = (count: number) =>
    form.getByRole("radio", {
      name: `${count} star${count === 1 ? "" : "s"}`,
      exact: true,
    });
  const text = form.getByRole("textbox", { name: "Your review (optional)" });
  const save = form.getByRole("button", { name: "Save review", exact: true });
  const ownReview = (page: Page) =>
    page.locator(".feed-entry").filter({
      has: page.getByRole("link", { name: "iconreview", exact: true }),
    });

  // The form opens beneath the entry's actions, on the first star.
  await chooseEntryAction(entry, "Rate or review");
  await expect(star(1)).toBeFocused();
  await star(4).check();
  await text.fill("A warm little film.");
  await page.screenshot({ path: ".cache/feed-entry-review-form-390.png" });
  await save.click();
  await expect(form).toHaveCount(0);
  await expect(entryMenuButton(entry)).toBeFocused();
  await expectEntryActions(entry, [
    "Recommend",
    "Edit your review",
    "Copy link to discussion",
  ]);
  await expect(ownReview(page)).toHaveCount(1);
  await expect(ownReview(page).locator(".review-stars")).toHaveText("★★★★☆");

  // Editing starts from the saved review, from any entry for the title.
  for (const scope of [entry, ownReview(page)]) {
    await chooseEntryAction(scope, "Edit your review");
    const editor = scope.getByRole("form", { name: "Your review" });
    await expect(editor.getByRole("radio", { name: "4 stars" })).toBeChecked();
    await expect(
      editor.getByRole("textbox", { name: "Your review (optional)" }),
    ).toHaveValue("A warm little film.");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(entryMenuButton(scope)).toBeFocused();
  }
  await chooseEntryAction(entry, "Edit your review");
  await star(5).check();
  await save.click();
  await expect(ownReview(page).locator(".review-stars")).toHaveText("★★★★★");
  await expect(ownReview(page).locator(".activity-by")).toContainText("Edited");

  // Remove asks first, and a failed read keeps the question open.
  await chooseEntryAction(entry, "Edit your review");
  const confirm = await keepThroughFailedRead(page, {
    open: form.getByRole("button", { name: "Remove review", exact: true }),
    question: "Remove your review? Its rating and text will be erased.",
    action: "Remove",
    content: entry.getByRole("heading", { name: "Lamplight" }),
  });
  await confirm.click();
  await expect(form).toHaveCount(0);
  await expect(entryMenuButton(entry)).toBeFocused();
  await expect(ownReview(page)).toHaveCount(0);

  // Removing it from the reader's own review entry, which has no replies,
  // takes that entry out of the feed, so focus moves to the nearest entry.
  await chooseEntryAction(entry, "Rate or review");
  await star(3).check();
  await save.click();
  await expect(ownReview(page)).toHaveCount(1);
  const mine = ownReview(page);
  await chooseEntryAction(mine, "Edit your review");
  await mine
    .getByRole("form", { name: "Your review" })
    .getByRole("button", { name: "Remove review", exact: true })
    .click();
  await mine
    .getByRole("group", { name: /^Remove your review\?/ })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(ownReview(page)).toHaveCount(0);
  await expect(
    page.locator(`article[data-item-id="${recommendation}"]`),
  ).toBeFocused();
});
