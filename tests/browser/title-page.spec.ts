import { expect, type Locator, type Page } from "@playwright/test";
import { db } from "./database-fixture";
import { expectTextContrast, expectThemedPage } from "./contrast";
import { test } from "./monitored-test";
import { friend, person } from "./member-fixture";
import { apiWrite, retryBusyWrites } from "./busy-writes";
import { entryMenuButton, expectEntryActions } from "./entry-menu";
import { failOneRead, openWithoutPolling, readAgain } from "./refresh-helpers";
import { storeTitle } from "./stored-titles";
import { doubleText, expectWhole } from "./text-size";
import { statusButton } from "./watch-status";

const { updateTitleActivity, updateTopTen, updateWatchStatus } =
  retryBusyWrites(await import("../../src/server/title-actions"));
const { saveReview } = retryBusyWrites(
  await import("../../src/server/reviews"),
);
const { createTitleComment } = retryBusyWrites(
  await import("../../src/server/comments"),
);

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error(`${locator} has no layout box`);
  return bounds;
}

test("title pages show compact entries, a friend line that moves to each entry, and Start a conversation on the heading row", async ({
  page,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const viewer = await signIn(page, "linetess", { displayName: "Tess Viewer" });
  const [maya, sam, ana, lee, theo, kai, stranger] = [
    await person("linemaya", "Maya Chen"),
    await person("linesam", "Sam Okafor"),
    await person("lineana", "Ana Ruiz"),
    await person("linelee", "Lee Wong"),
    await person("linetheo", "Theo Park"),
    await person("linekai", "Kai Moss"),
    await person("linestranger", "Stranger Danger"),
  ];
  for (const id of [maya, sam, ana, lee, theo, kai]) await friend(viewer, id);
  await db.query(`INSERT INTO title(id,kind,tmdb_id,name) VALUES
    ('movie:996090','movie',996090,'Friend Line Movie'),
    ('movie:996091','movie',996091,'Quiet Movie') ON CONFLICT DO NOTHING`);
  await updateTitleActivity(viewer, "movie:996090", "recommended", true);
  for (const id of [maya, sam, ana, lee, stranger])
    await updateTitleActivity(id, "movie:996090", "recommended", true);
  // Saves can land in the same millisecond, where the friend line falls back
  // to item IDs, so space the recommendations a minute apart, oldest first.
  for (const [i, owner] of [maya, sam, ana, lee].entries())
    await db.query(
      `UPDATE feed_item SET activity_at=now()-make_interval(mins=>$2)
      WHERE owner_id=$1 AND title_id='movie:996090' AND item_type='recommended'`,
      [owner, 4 - i],
    );
  const theoEntry = await updateTitleActivity(
    theo,
    "movie:996090",
    "want_to_watch",
    true,
  );
  const mayaComment = await createTitleComment(
    maya,
    "movie:996090",
    "The ending stayed with me.",
    false,
  );
  const spoiler = await createTitleComment(
    sam,
    "movie:996090",
    "The visitor was the narrator.",
    true,
  );
  const own = await createTitleComment(
    viewer,
    "movie:996090",
    "My own note",
    false,
  );
  const ids = Object.fromEntries(
    (
      await db.query(
        `SELECT owner_id,id::text FROM feed_item
        WHERE title_id='movie:996090' AND item_type='recommended'`,
      )
    ).rows.map((row) => [row.owner_id, row.id]),
  );

  await page.goto("/titles/movie/996090");
  const line = page.locator(".friend-activity");
  // Newest first, three names per group; the viewer and nonfriends are absent.
  await expect(line).toHaveText(
    "Recommended by Lee Wong, Ana Ruiz, Sam Okafor, and 1 more · Theo Park wants to watch",
  );
  const header = page.locator(".title-hero");
  await expect(
    header.getByRole("button", { name: "Recommended", exact: true }),
  ).toBeVisible();
  const entries = page.locator("[data-item-id]");
  await expect(entries).toHaveCount(9);

  // Compact entries: no poster, title, metadata, or title actions.
  await expect(entries.locator(".poster")).toHaveCount(0);
  await expect(entries.getByRole("heading")).toHaveCount(0);
  await expect(entries.getByText("Movie", { exact: true })).toHaveCount(0);
  await expect(
    entries.getByRole("button", { name: /^Watch status/ }),
  ).toHaveCount(0);
  const mayaItem = page.locator(`[data-item-id="${mayaComment}"]`);
  await expect(mayaItem.locator(".activity-by")).toContainText(
    "Maya Chen commented",
  );
  await expect(mayaItem).not.toContainText("commented on");
  await expect(mayaItem).toContainText("The ending stayed with me.");
  await expectEntryActions(mayaItem, ["Copy link to discussion", "Report"]);
  await expect(
    page.getByRole("article", { name: /^Maya Chen commented · / }),
  ).toHaveAttribute("data-item-id", mayaComment);
  const spoilerItem = page.locator(`[data-item-id="${spoiler}"]`);
  await expect(
    spoilerItem.getByRole("button", {
      name: "Contains spoilers · Reveal discussion",
    }),
  ).toBeVisible();
  await expect(spoilerItem).not.toContainText("The visitor was the narrator.");
  await expectEntryActions(page.locator(`[data-item-id="${own}"]`), [
    "Copy link to discussion",
    "Delete",
  ]);
  // Every revealed entry keeps its reactions and discussion.
  const revealed = entries.filter({ hasNot: page.locator(".spoiler") });
  await expect(revealed).toHaveCount(8);
  for (const item of await revealed.all()) {
    await expect(
      item.getByRole("button", { name: "React", exact: true }),
    ).toHaveCount(1);
    await expect(
      item.getByRole("button", { name: "Comment", exact: true }),
    ).toHaveCount(1);
  }

  // Start a conversation sits on the heading row and opens the composer below.
  const heading = page.getByRole("heading", { name: "Around this title" });
  const start = page.getByRole("button", {
    name: "Start a conversation",
    exact: true,
  });
  await expect(page.getByText("Your circle’s conversations")).toHaveCount(0);
  await expect(page.locator(".title-comment-composer")).toHaveCount(0);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    // The friend line follows the synopsis, before availability.
    const synopsis = await box(header.locator(".overview"));
    const lineBox = await box(line);
    expect(lineBox.y).toBeGreaterThanOrEqual(synopsis.y + synopsis.height);
    expect(lineBox.y).toBeLessThan(
      (await box(page.getByRole("heading", { name: "Where to watch" }))).y,
    );
    await expectTextContrast(line);
    await expectTextContrast(line.getByRole("link", { name: "Lee Wong" }));
    // The heading and its button share a row.
    const headingBox = await box(heading);
    const startBox = await box(start);
    expect(startBox.y).toBeLessThan(headingBox.y + headingBox.height);
    expect(startBox.y + startBox.height).toBeGreaterThan(headingBox.y);
    expect(startBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
    // More actions ends the author line, at the card's right edge.
    const leeItem = page.locator(`[data-item-id="${ids[lee]}"]`);
    const author = await box(leeItem.locator(".activity-by"));
    const more = await box(entryMenuButton(leeItem));
    const card = await box(leeItem.locator(".activity-card"));
    expect(more.y).toBeLessThan(author.y + author.height);
    expect(more.y + more.height).toBeGreaterThan(author.y);
    expect(more.x).toBeGreaterThan(author.x);
    expect(card.x + card.width - (more.x + more.width)).toBeLessThan(20);
    await page.screenshot({
      path: `.cache/title-page-${width}.png`,
      fullPage: true,
    });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await start.click();
  const composer = page.getByRole("form", { name: "New title comment" });
  await expect(composer.getByLabel("Your comment")).toBeFocused();
  expect((await box(composer)).y).toBeGreaterThan(
    (await box(heading)).y + (await box(heading)).height,
  );
  await composer.getByRole("button", { name: "Cancel" }).click();
  await expect(composer).toHaveCount(0);
  await expect(start).toBeFocused();

  // A name moves to that friend's entry and focuses it, clear of the
  // phone header, without changing the address.
  const url = page.url();
  await line.getByRole("link", { name: "Theo Park" }).click();
  const theoItem = page.locator(`[data-item-id="${theoEntry}"]`);
  await expect(theoItem).toBeFocused();
  await expect(theoItem).toBeInViewport();
  const headerBottom = await page
    .locator(".sidebar")
    .evaluate((element) => element.getBoundingClientRect().bottom);
  expect((await box(theoItem)).y).toBeGreaterThanOrEqual(headerBottom);
  expect(page.url()).toBe(url);
  await line.getByRole("link", { name: "Sam Okafor" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(`[data-item-id="${ids[sam]}"]`)).toBeFocused();
  await expect(page.locator(`[data-item-id="${ids[sam]}"]`)).toBeInViewport();

  // New friend activity updates the line at once. Choosing the new name
  // shows the entry waiting behind New activity.
  const kaiEntry = await updateTitleActivity(
    kai,
    "movie:996090",
    "want_to_watch",
    true,
  );
  await expect(line).toContainText("Kai Moss and Theo Park want to watch");
  await expect(
    page.getByRole("button", { name: "New activity (1)" }),
  ).toBeVisible();
  const kaiItem = page.locator(`[data-item-id="${kaiEntry}"]`);
  await expect(kaiItem).toHaveCount(0);
  await line.getByRole("link", { name: "Kai Moss" }).click();
  await expect(kaiItem).toBeFocused();
  await expect(kaiItem).toBeInViewport();
  await expect(page.getByRole("button", { name: /^New activity/ })).toHaveCount(
    0,
  );

  // Friends and profile feeds keep full entries.
  await page.goto("/");
  const full = page.locator(`[data-item-id="${ids[lee]}"]`);
  await expect(
    full.getByRole("heading", { name: "Friend Line Movie" }),
  ).toBeVisible();
  await expect(
    full.getByRole("button", { name: "Watch status", exact: true }),
  ).toBeVisible();
  await expect(full.locator(".activity-by")).toContainText(
    "Lee Wong recommends",
  );

  // With no friend's action, only the viewer's own and a nonfriend's, the
  // line is hidden.
  await updateTitleActivity(viewer, "movie:996091", "recommended", true);
  await updateTitleActivity(stranger, "movie:996091", "recommended", true);
  await page.goto("/titles/movie/996091");
  await expect(
    page.getByRole("button", { name: "Recommended", exact: true }),
  ).toBeVisible();
  await expect(page.locator("[data-item-id]")).toHaveCount(1);
  await expect(line).toHaveCount(0);
});

// The regrouped header: docs/interface-design.md#title-page-header--2026-12-23
const longSynopsis =
  "A sailor pulled from the winter sea remembers nothing but the way to a lighthouse that no chart shows. " +
  "Hunted along the coast by the people who lost him there, he trades passage with a mapmaker who has reasons of her own to keep moving. " +
  "Each harbor returns a piece of who he was, and each piece makes him less sure he wants the rest. " +
  "By the time the light comes into view, he has to decide which of the two of them it was built to guide home.";
const storeSynopsis = async (id: string, name: string, overview: string) => {
  await storeTitle(id, name, null, undefined, "PG-13");
  await db.query("UPDATE title SET overview=$2 WHERE id=$1", [id, overview]);
};
const tileRow = (page: Page) => page.locator(".title-hero .action-tiles");
const tiles = (page: Page) => tileRow(page).getByRole("button");
const stacked = (page: Page) =>
  tileRow(page).evaluate((row) => {
    const [first, second] = [...row.children].map((tile) =>
      tile.getBoundingClientRect(),
    );
    return second.top >= first.bottom;
  });
const more = (page: Page) =>
  page.getByRole("button", { name: "More of the synopsis", exact: true });
// The label font of phones without Avenir Next, which is wider.
const useArial = (page: Page) =>
  page.evaluate(() => {
    document.body.style.fontFamily = 'Arial, "Liberation Sans"';
  });

// A viewer with a friend who recommends the title and whom Our picks offers,
// on the title's page with nothing chosen. `choose` chooses everything.
async function headerPage(
  page: Page,
  signIn: (page: Page, name: string) => Promise<string>,
  name: string,
  first: number,
) {
  const viewer = await signIn(page, name);
  const maya = await person(`${name}maya`, "Maya");
  await friend(viewer, maya);
  const id = `movie:${first}`;
  const others = Array.from({ length: 9 }, (_, i) => `movie:${first + i + 1}`);
  await storeSynopsis(id, "The Harbor Identity", longSynopsis);
  for (const other of others) await storeTitle(other, "Other Pick", null);
  await updateTitleActivity(maya, id, "recommended", true);
  await apiWrite(page, "pick", {
    title: others[0],
    target: maya,
    change: "save",
  });
  await page.goto(`/titles/movie/${first}`);
  await useArial(page);
  await expect(statusButton(page)).toBeEnabled();
  return async () => {
    for (const listed of [...others, id])
      await updateTopTen(viewer, listed, "add");
    await updateWatchStatus(viewer, id, "finished", "2025-03-01");
    await saveReview(viewer, id, 4, "Salt and fog.", false);
    await expect(tiles(page)).toHaveText([
      "Recommended",
      "Edit review",
      "#10 in top 10",
    ]);
    await expect(statusButton(page)).toHaveText("Finished");
  };
}

for (const width of [390, 1366])
  test(`the title header sets the status by the poster, three equal tiles, Our picks, and the synopsis in order at ${width}px`, async ({
    page,
    signIn,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const choose = await headerPage(
      page,
      signIn,
      `titleheader${width}`,
      width === 390 ? 996200 : 996220,
    );
    const hero = page.locator(".title-hero");
    const status = statusButton(page);
    const picks = page.locator(".pick-button");
    async function expectLayout(shot: string) {
      const poster = await box(hero.locator(".poster"));
      const name = await box(hero.getByRole("heading", { level: 1 }));
      const statusBox = await box(status);
      expect(name.x).toBeGreaterThanOrEqual(poster.x + poster.width);
      expect(name.y).toBeLessThan(poster.y + poster.height);
      expect(statusBox.x).toBe(name.x);
      expect(statusBox.y).toBeGreaterThanOrEqual(name.y + name.height);
      expect(statusBox.y).toBeLessThan(poster.y + poster.height);
      // Equal tiles on one line, each with its icon above its label. A phone
      // gives them the page's width, and desktop the same beside the poster.
      await expectWhole(page, tileRow(page), width);
      const [first, second, third] = await Promise.all(
        [0, 1, 2].map((index) => box(tiles(page).nth(index))),
      );
      const start = width === 390 ? poster.x : name.x;
      expect(first.x).toBe(start);
      expect(first.y).toBeGreaterThanOrEqual(statusBox.y + statusBox.height);
      if (width === 390)
        expect(first.y).toBeGreaterThanOrEqual(poster.y + poster.height);
      for (const tile of [second, third]) {
        expect(tile.y).toBe(first.y);
        expect(tile.height).toBe(first.height);
        expect(Math.abs(tile.width - first.width)).toBeLessThan(1);
      }
      expect(second.x).toBeGreaterThan(first.x + first.width);
      expect(third.x).toBeGreaterThan(second.x + second.width);
      for (const tile of await tiles(page).all()) {
        const icon = await box(tile.locator("svg"));
        const label = await box(tile.locator(".tile-label"));
        expect(label.y).toBeGreaterThanOrEqual(icon.y + icon.height);
      }
      // Our picks has the row beneath, as wide as the tiles.
      const picksBox = await box(picks);
      expect(picksBox.x).toBe(start);
      expect(picksBox.y).toBeGreaterThan(first.y + first.height);
      expect(
        Math.abs(picksBox.x + picksBox.width - (third.x + third.width)),
      ).toBeLessThan(1);
      expect(picksBox.width).toBeLessThanOrEqual(430);
      // Then three lines of the synopsis, with More, and the friend line.
      const synopsis = await box(hero.locator(".overview"));
      const line = await hero
        .locator(".overview")
        .evaluate((element) =>
          parseFloat(getComputedStyle(element).lineHeight),
        );
      expect(synopsis.x).toBe(start);
      expect(synopsis.y).toBeGreaterThan(picksBox.y + picksBox.height);
      expect(Math.abs(synopsis.height - 3 * line)).toBeLessThan(1);
      const moreBox = await box(more(page));
      expect(moreBox.x).toBeGreaterThan(synopsis.x + synopsis.width);
      expect(moreBox.y).toBeGreaterThan(synopsis.y + line);
      expect(moreBox.y).toBeLessThan(synopsis.y + synopsis.height);
      expect((await box(page.locator(".friend-activity"))).y).toBeGreaterThan(
        synopsis.y + synopsis.height,
      );
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expectThemedPage(page, `${shot} ${colorScheme}`);
        await page.screenshot({
          path: `.cache/title-header-${shot}-${colorScheme}-${width}.png`,
        });
      }
      await page.emulateMedia({ colorScheme: "light" });
    }

    await expect(status).toHaveText("Watch");
    await expect(status).toHaveAccessibleName("Watch status");
    await expect(tiles(page)).toHaveText([
      "Recommend",
      "Rate or review",
      "Top 10",
    ]);
    for (const [index, name] of [
      "Recommend to friends",
      "Rate or review",
      "Add to top 10",
    ].entries())
      await expect(tiles(page).nth(index)).toHaveAccessibleName(name);
    await expect(picks).toHaveText("MWatch with Maya");
    await expect(hero.locator(".chosen")).toHaveCount(0);
    await expect(hero.locator(".primary")).toHaveCount(0);
    await expectLayout("none");

    // Choices sit on the pressed background; a review isn't one.
    await choose();
    await expect(status).toHaveAccessibleName("Watch status: Finished");
    for (const chosen of [status, tiles(page).nth(0), tiles(page).nth(2)])
      await expect(chosen).toHaveClass(/\bchosen\b/);
    await expect(hero.locator(".chosen")).toHaveCount(3);
    await expectLayout("all");
  });

test("at 200% text size the title header stacks its tiles and moves the poster above, and every label shows whole", async ({
  page,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const choose = await headerPage(page, signIn, "titlelarge", 996240);
  const hero = page.locator(".title-hero");
  const parts = [
    hero.locator(".title-heading"),
    tileRow(page),
    page.locator(".pick-button"),
  ];
  // The smallest phones keep every label whole at the usual size, too.
  await page.setViewportSize({ width: 320, height: 844 });
  for (const part of parts) await expectWhole(page, part, 320);
  for (const state of ["none", "all"]) {
    if (state === "all") {
      await page.reload();
      await useArial(page);
      await choose();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await doubleText(hero);
    await expect.poll(() => stacked(page)).toBe(true);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await stacked(page)).toBe(true);
      const poster = await box(hero.locator(".poster"));
      expect((await box(parts[0])).y).toBeGreaterThanOrEqual(
        poster.y + poster.height,
      );
      for (const part of parts) await expectWhole(page, part, width);
      const row = await box(tileRow(page));
      let bottom = row.y;
      for (const tile of await tiles(page).all()) {
        const bounds = await box(tile);
        expect(bounds.width).toBe(row.width);
        expect(bounds.y).toBeGreaterThanOrEqual(bottom);
        bottom = bounds.y + bounds.height;
        const icon = await box(tile.locator("svg"));
        const label = await box(tile.locator(".tile-label"));
        expect(label.x).toBeGreaterThanOrEqual(icon.x + icon.width);
        expect(label.y).toBeLessThan(icon.y + icon.height);
      }
      await hero.screenshot({
        path: `.cache/title-header-${state}-200-${width}.png`,
      });
    }
    // More room puts them back on one line at once, not a frame later, so
    // nothing below them moves after the page resizes.
    await page.setViewportSize({ width: 1366, height: 844 });
    expect(await stacked(page)).toBe(false);
    for (const part of parts) await expectWhole(page, part, 1366);
  }
});

test("More shows the rest of a cut synopsis in place, by keyboard and mouse, and keeps it open through refreshes", async ({
  page,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "synopsisreader");
  const middling = longSynopsis.split(". ").slice(0, 2).join(". ") + ".";
  await storeSynopsis("movie:996260", "Long Synopsis", longSynopsis);
  await storeSynopsis("movie:996261", "Middling Synopsis", middling);
  const synopsis = page.locator(".title-hero .overview");
  const whole = () =>
    synopsis.evaluate(
      (element) => element.scrollHeight <= element.clientHeight + 1,
    );

  // The cut text stays in the page for screen readers.
  await openWithoutPolling(page, "/titles/movie/996260");
  await expect(synopsis).toHaveText(longSynopsis);
  await expect(more(page)).toHaveText("More");
  expect(await whole()).toBe(false);
  await more(page).focus();
  await page.keyboard.press("Enter");
  await expect(more(page)).toHaveCount(0);
  expect(await whole()).toBe(true);
  // Focus stays at the text rather than returning to the top of the page.
  await expect(synopsis).toBeFocused();
  await failOneRead(page);
  await expect(synopsis).toHaveCount(0);
  await readAgain(page);
  await expect(synopsis).toHaveText(longSynopsis);
  expect(await whole()).toBe(true);
  await expect(more(page)).toHaveCount(0);

  // Text that fits three lines on a wide page has no More until the page is
  // narrower.
  await page.setViewportSize({ width: 1366, height: 844 });
  await page.goto("/titles/movie/996261");
  await expect(statusButton(page)).toBeEnabled();
  expect(await whole()).toBe(true);
  await expect(more(page)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await more(page).click();
  await expect(more(page)).toHaveCount(0);
  expect(await whole()).toBe(true);
});
