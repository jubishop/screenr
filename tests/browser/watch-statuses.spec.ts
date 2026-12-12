import { expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { browserConfig } from "../../scripts/browser-config";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { prepareFriendship } from "./member-fixture";
import {
  chooseStatus,
  entryStatusButton,
  entryStatusName,
  statusButton,
} from "./watch-status";

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error(`${locator} has no layout box`);
  return bounds;
}
// The open panel stays on screen and the page never scrolls sideways.
async function expectPanelOnScreen(page: Page, screenshot: string) {
  const { width } = page.viewportSize()!;
  await page
    .locator(".status-panel")
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  const panel = await box(page.locator(".status-panel"));
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(width);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
  await page.screenshot({ path: `.cache/${screenshot}-${width}.png` });
}

test("members choose, date, and clear watch statuses from the title page, and friends see one progress entry", async ({
  member,
}) => {
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name,overview,release_date) VALUES
    ('tv:998201','tv',998201,'The Night Ferry','A fictional show.','2024-01-05'),
    ('movie:998202','movie',998202,'Glass Orchard','A fictional film.','2023-05-01')
    ON CONFLICT DO NOTHING`);
  // Distinct names let the scenario repeat against the same database.
  const name = `status_${randomUUID().slice(0, 8)}`;
  const viewer = await member(name);
  const friend = await member(`${name}_friend`);
  await prepareFriendship(viewer, friend);
  await viewer.goto("/titles/tv/998201");
  const button = statusButton(viewer);
  const menu = viewer.getByRole("menu", { name: "Watch status" });
  const choice = (name: string) =>
    menu.getByRole("menuitemradio", { name, exact: true });
  // The viewer's own entry's author line, after the name.
  const own = viewer
    .locator(".feed-entry")
    .filter({ has: viewer.getByRole("link", { name, exact: true }) })
    .locator(".activity-by > .muted")
    .first();
  await expect(button).toHaveText("+ Want to watch");
  await expect(button).toHaveAttribute("aria-expanded", "false");

  // The menu lists every TV status, marks none, and focuses the first.
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitemradio")).toHaveText([
    "Want to watch",
    "Watching",
    "Caught up",
    "Finished",
    "Stopped watching",
    "Not interested",
  ]);
  await expect(menu.locator('[aria-checked="true"]')).toHaveCount(0);
  await expect(menu.getByRole("menuitem")).toHaveCount(0);
  await expect(viewer.getByLabel("Last finished")).toHaveCount(0);
  await expect(choice("Want to watch")).toBeFocused();
  await expectPanelOnScreen(viewer, "watch-status-menu");
  await choice("Watching").click();
  await expect(button).toHaveText("✓ Watching");
  await expect(button).toBeFocused();
  await expect(own).toHaveText("is watching");

  // Keyboard: arrows open and move, Home and End jump, Escape returns.
  await button.press("ArrowDown");
  await expect(choice("Want to watch")).toBeFocused();
  await viewer.keyboard.press("End");
  await expect(
    menu.getByRole("menuitem", { name: "Clear status", exact: true }),
  ).toBeFocused();
  await viewer.keyboard.press("ArrowUp");
  await expect(choice("Not interested")).toBeFocused();
  await viewer.keyboard.press("Home");
  await viewer.keyboard.press("ArrowDown");
  await expect(choice("Watching")).toBeFocused();
  await expect(choice("Watching")).toHaveAttribute("aria-checked", "true");
  await viewer.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  // An outside press closes it too.
  await button.click();
  await viewer.getByRole("heading", { level: 1 }).click();
  await expect(menu).toHaveCount(0);

  // Finished sets today's date, which the member can change or clear. The
  // entry shows only its own time, never the last-finished date.
  await button.press("Enter");
  await expect(choice("Watching")).toBeFocused();
  await viewer.keyboard.press("ArrowDown");
  await viewer.keyboard.press("ArrowDown");
  await viewer.keyboard.press("Enter");
  await expect(button).toHaveText("✓ Finished");
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(new Date());
  await expect(own).toHaveText("finished");
  await button.click();
  await expect(menu.getByRole("menuitem")).toHaveText(["Clear status"]);
  const date = viewer.getByLabel("Last finished");
  await expect(date).toHaveValue(today);
  await expectPanelOnScreen(viewer, "watch-status-finished");
  const save = viewer.getByRole("button", { name: "Save date", exact: true });
  await expect(save).toBeDisabled();
  await date.fill("2024-03-09");
  await save.click();
  await expect(button).toHaveText("✓ Finished");
  await button.click();
  await expect(viewer.getByLabel("Last finished")).toHaveValue("2024-03-09");
  await expect(own).toHaveText("finished");
  const clear = viewer.getByRole("button", { name: "Clear date", exact: true });
  await clear.click();
  // Reopening shows the cleared date, which the entry never showed.
  await button.click();
  await expect(viewer.getByLabel("Last finished")).toHaveValue("");
  await expect(clear).toHaveCount(0);
  await viewer.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(own).toHaveText("finished");
  await chooseStatus(viewer, "Caught up");
  await expect(own).toHaveText("is caught up");

  // A friend sees the entry and saves the show from its status menu.
  await friend.goto("/");
  const entry = friend
    .locator(".feed-entry")
    .filter({ hasText: `${name} is caught up` });
  await expect(entry).toHaveCount(1);
  await chooseStatus(friend, "Want to watch", entry);
  await friend.goto("/titles/tv/998201");
  await expect(statusButton(friend)).toHaveText("✓ Want to watch");
  await chooseStatus(friend, "Watching");
  // Others' entries show the friend's own status on their status icons.
  await friend.goto("/");
  await expect(entryStatusButton(entry)).toHaveAccessibleName(
    entryStatusName("Watching"),
  );
  const id = await entry.getAttribute("data-item-id");
  const reply = await friend.request.post("/api/screenr/comment", {
    headers: { Origin: browserConfig.baseURL },
    data: { conversation: id, body: "No spoilers please", spoiler: false },
  });
  expect(reply.status()).toBe(200);

  // Clearing keeps an entry with replies, marked as no longer current, and
  // erases the last-finished date with the status.
  await viewer.reload();
  await chooseStatus(viewer, "Finished");
  await chooseStatus(viewer, "Clear status");
  await expect(own).toHaveText("removed their watch status");
  await expect(
    viewer.getByText("No spoilers please", { exact: true }),
  ).toBeVisible();

  for (const width of [390, 1366]) {
    await viewer.setViewportSize({ width, height: 844 });
    await button.click();
    await expect(viewer.getByLabel("Last finished")).toHaveCount(0);
    await expectPanelOnScreen(viewer, "watch-status-panel");
    await viewer.keyboard.press("Escape");
  }
  // Movies have no Caught up.
  await viewer.goto("/titles/movie/998202");
  await statusButton(viewer).click();
  await expect(menu.getByRole("menuitemradio")).toHaveText([
    "Want to watch",
    "Watching",
    "Finished",
    "Stopped watching",
    "Not interested",
  ]);
});

// The private Not interested status:
// docs/product-brief.md#not-interested--2026-12-07
test("members choose and clear Not interested from the title page, which asks before it removes a top 10 Recommend", async ({
  member,
}) => {
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name,overview,release_date) VALUES
    ('movie:998204','movie',998204,'Paper Lanterns','A fictional film.','2022-07-07')
    ON CONFLICT DO NOTHING`);
  const viewer = await member(`uninterested_${randomUUID().slice(0, 8)}`);
  await viewer.goto("/titles/movie/998204");
  const button = statusButton(viewer);
  const menu = viewer.getByRole("menu", { name: "Watch status" });
  const choice = (name: string) =>
    menu.getByRole("menuitemradio", { name, exact: true });
  const header = (name: string) =>
    viewer.locator(".title-hero").getByRole("button", { name, exact: true });

  // Without a Recommend, it saves at once and replaces the status.
  await chooseStatus(viewer, "Want to watch");
  await chooseStatus(viewer, "Not interested");
  await button.click();
  await expect(choice("Not interested")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(choice("Want to watch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  // No progress entry, so no Last finished date.
  await expect(viewer.getByLabel("Last finished")).toHaveCount(0);
  await expectPanelOnScreen(viewer, "watch-status-not-interested");
  await viewer.keyboard.press("Escape");
  await viewer.reload();
  await expect(button).toHaveText("✓ Not interested");
  await chooseStatus(viewer, "Clear status");

  // Recommend ends it; choosing it again with a top 10 place asks first.
  await chooseStatus(viewer, "Not interested");
  await header("Add to top 10").click();
  await expect(header("✓ #1 in your top 10")).toBeVisible();
  await expect(header("✓ Recommended")).toBeVisible();
  await expect(button).toHaveText("+ Want to watch");
  await button.click();
  await choice("Not interested").click();
  const switching = viewer.getByRole("group", {
    name: "Switch to Not interested? This removes your recommendation, and Paper Lanterns leaves your top 10 at #1.",
    exact: true,
  });
  await switching.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(switching).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveText("+ Want to watch");
  await button.click();
  await choice("Not interested").click();
  await switching
    .getByRole("button", { name: "Switch to Not interested", exact: true })
    .click();
  await expect(switching).toHaveCount(0);
  await expect(button).toHaveText("✓ Not interested");
  await expect(button).toBeFocused();
  await expect(header("Recommend to friends")).toBeVisible();
  await expect(header("Add to top 10")).toBeVisible();
  await chooseStatus(viewer, "Clear status");
});

// The chevron marks the button as a menu, not a one-tap action like
// Recommend: docs/interface-design.md#watch-status-button-on-title-pages--2026-10-12
test("the status button shows a menu chevron after its label on phone and desktop in both themes", async ({
  member,
}) => {
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name,overview,release_date) VALUES
    ('tv:998203','tv',998203,'Lantern Street','A fictional show.','2024-02-02')
    ON CONFLICT DO NOTHING`);
  const viewer = await member(`chevron_${randomUUID().slice(0, 8)}`);
  await viewer.goto("/titles/tv/998203");
  const button = statusButton(viewer);
  const chevron = button.locator(".icon");
  async function expectChevron(label: string, screenshot: string) {
    await expect(button).toHaveText(label);
    await expect(button).toHaveAttribute("aria-haspopup", "menu");
    await expect(chevron).toBeVisible();
    const measured = await button.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element.firstChild!);
      const icon = element.querySelector(".icon")!;
      const style = getComputedStyle(icon);
      const rect = (box: DOMRect) => ({
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
      });
      return {
        button: rect(element.getBoundingClientRect()),
        label: rect(range.getBoundingClientRect()),
        icon: rect(icon.getBoundingClientRect()),
        neighborHeight: document
          .querySelector(".title-hero button.secondary:not([aria-haspopup])")!
          .getBoundingClientRect().height,
        ink: getComputedStyle(element).color,
        stroke: style.stroke,
        strokeWidth: parseFloat(style.strokeWidth),
      };
    });
    const { icon, label: text, button: bounds } = measured;
    // Larger than the app's other icons, with a heavier stroke in the
    // label's own color, without making the button taller than its
    // neighbors.
    expect(icon.right - icon.left).toBeGreaterThan(20);
    expect(icon.bottom - icon.top).toBeGreaterThan(20);
    expect(bounds.bottom - bounds.top).toBe(measured.neighborHeight);
    expect(measured.strokeWidth).toBeGreaterThan(2);
    expect(measured.stroke).toBe(measured.ink);
    // On the label's line, just after it, inside the button.
    expect(icon.left).toBeGreaterThanOrEqual(text.right);
    expect(icon.left - text.right).toBeLessThanOrEqual(12);
    expect(icon.right).toBeLessThanOrEqual(bounds.right);
    expect(
      Math.abs(icon.top + icon.bottom - (text.top + text.bottom)) / 2,
    ).toBeLessThanOrEqual(2);
    const { width } = viewer.viewportSize()!;
    for (const colorScheme of ["light", "dark"] as const) {
      await viewer.emulateMedia({ colorScheme });
      await viewer.locator(".title-hero").screenshot({
        path: `.cache/${screenshot}-${colorScheme}-${width}.png`,
      });
    }
    await viewer.emulateMedia({ colorScheme: "light" });
  }
  // The chevron points down while closed and up while open.
  const flipped = () =>
    chevron.evaluate((element) => getComputedStyle(element).transform);
  for (const [width, height] of [
    [390, 844],
    [1366, 768],
  ]) {
    await viewer.setViewportSize({ width, height });
    await expectChevron("+ Want to watch", "watch-status-chevron-none");
    expect(await flipped()).toBe("none");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    expect(await flipped()).toBe("matrix(-1, 0, 0, -1, 0, 0)");
    await viewer.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await chooseStatus(viewer, "Watching");
    await expectChevron("✓ Watching", "watch-status-chevron-watching");
    await chooseStatus(viewer, "Clear status");
  }
});
