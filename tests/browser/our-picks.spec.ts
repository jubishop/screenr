import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./monitored-test";
import { failAction } from "./action-errors";
import { apiWrite, retryBusyWrites } from "./busy-writes";
import { friend, person, userId } from "./member-fixture";
import { fromToday } from "./release-titles";
import { storeTitle } from "./stored-titles";
import { entryStatusButton, statusButton } from "./watch-status";

const { updateTitleActivity, updateWatchStatus, watchStatus } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);

// Our picks (docs/watch-together.md#our-picks--2026-12-23): saving a title to
// watch with a friend from its title page and from a feed entry's status
// menu, and the pair's Watch together page. The application tests cover who
// can read and change a pick, and its notifications.
const pickButton = (page: Page) => page.locator(".pick-button button").first();
const panel = (page: Page) =>
  page.getByRole("dialog", { name: "Watch together" });
const saved = (page: Page, name: string) =>
  panel(page).getByRole("group", { name, exact: true });
const choose = (page: Page, name: RegExp) =>
  panel(page).getByRole("button", { name }).click();

// Doubles the size of all the text in `area`, as a browser's text setting
// does.
const doubleText = (area: Locator) =>
  area.evaluate((root) => {
    const sizes = [root, ...root.querySelectorAll<HTMLElement>("*")].map(
      (element) => [element, parseFloat(getComputedStyle(element).fontSize)],
    ) as [HTMLElement, number][];
    for (const [element, size] of sizes)
      element.style.fontSize = `${size * 2}px`;
  });
// No text in `area` is cut off, by its own box or by the page's edge. A photo,
// or the letter in its place, keeps its size at any text size.
async function expectWhole(page: Page, area: Locator, width: number) {
  const cut = await area.evaluate((root) =>
    [root, ...root.querySelectorAll<HTMLElement>("*")]
      .filter(
        (element) =>
          !element.closest(".pick-photos, .avatar, svg") &&
          (element.scrollWidth > element.clientWidth + 1 ||
            element.scrollHeight > element.clientHeight + 1) &&
          getComputedStyle(element).display !== "inline",
      )
      .map((element) => element.outerHTML),
  );
  expect(cut).toEqual([]);
  const box = (await area.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
}

test("the title page's button saves a title with friends, names them whole at any text size, and marks it watched", async ({
  page,
  signIn,
}) => {
  const movie = "movie:997000";
  await storeTitle(movie, "Harbor Lights", null);
  await storeTitle("tv:997001", "The Long Tide", null);
  const viewer = await signIn(page, "pickviewer", { displayName: "Ann" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/titles/movie/997000");
  // A member with no friends has no one to save it with.
  await expect(statusButton(page)).toBeEnabled();
  await expect(pickButton(page)).toHaveCount(0);

  const maya = await person("pickmaya", "Maya");
  const long = await person(
    "picklong",
    "Maximiliana Featherstonehaugh-Cholmondeley",
  );
  await friend(viewer, maya);
  await friend(viewer, long);
  await updateWatchStatus(viewer, movie, "finished", "2025-03-01");
  await updateWatchStatus(maya, movie, "finished", "2025-03-01");
  await page.reload();
  await expect(statusButton(page)).toHaveText("✓ Finished");
  const button = pickButton(page);
  await expect(button).toHaveAccessibleName("Watch together");

  // The first time, it opens the friends to pick from, with a search.
  await button.click();
  await expect(panel(page)).toBeFocused();
  await expect(panel(page)).toContainText(
    "Pick a friend to save this movie for the two of you. Only you and that friend can see the pick.",
  );
  await page.screenshot({ path: ".cache/our-picks-choose-390.png" });
  await panel(page).getByLabel("Search friends").fill("feather");
  await expect(panel(page).getByRole("listitem")).toHaveCount(1);
  await panel(page).getByLabel("Search friends").fill("zz");
  await expect(panel(page).getByText("No friend matches.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  // A failed save says so and changes nothing.
  await failAction(page, "pick", "Saving is unavailable.");
  await button.click();
  await choose(page, /Maya/);
  await expect(page.locator(".title-hero .error")).toHaveText(
    "Saving is unavailable.",
  );
  await expect(button).toHaveAccessibleName("Watch together");
  await page.unroute("**/api/screenr/pick");
  await button.click();
  await choose(page, /Maya/);
  await expect(button).toHaveAccessibleName("✓ With Maya");
  await expect(button).toBeFocused();
  await expect(page.locator(".title-hero .error")).toHaveCount(0);

  // Another friend's name wraps, whatever its length and the text's size.
  await button.click();
  await expect(panel(page)).toContainText(
    "Each friend sees only the list they share with you.",
  );
  await expect(
    saved(page, "Maya").getByRole("link", { name: "See our list" }),
  ).toHaveAttribute("href", "/watch-together?with=pickmaya");
  await page.screenshot({ path: ".cache/our-picks-saved-390.png" });
  await panel(page)
    .getByRole("button", { name: "Save with another friend" })
    .click();
  await expect(panel(page).getByRole("listitem")).toHaveCount(1);
  await choose(page, /Maximiliana/);
  await expect(button).toHaveAccessibleName("✓ With 2 friends");
  await button.click();
  await saved(page, "Maya")
    .getByRole("button", { name: "Remove from our list" })
    .click();
  await expect(button).toHaveAccessibleName(
    "✓ With Maximiliana Featherstonehaugh-Cholmondeley",
  );
  // Neither friend's status changed.
  await expect(statusButton(page)).toHaveText("✓ Finished");

  // Another title offers the last friend picked in one tap, and an arrow to
  // the rest.
  await page.goto("/titles/tv/997001");
  await expect(button).toHaveAccessibleName(
    "Watch with Maximiliana Featherstonehaugh-Cholmondeley",
  );
  const area = page.locator(".pick-button");
  await expect(area.locator(".pick-photos")).toBeVisible();
  await doubleText(page.locator(".title-hero"));
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expectWhole(page, area, width);
    // The photo leaves its room to the words.
    expect((await area.locator(".pick-photos").boundingBox())!.width).toBe(0);
    await area.screenshot({ path: `.cache/our-picks-button-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const arrow = page.getByRole("button", {
    name: "Pick another friend to watch with",
  });
  await arrow.click();
  await expect(panel(page).getByRole("listitem")).toHaveCount(2);
  // Escape returns to the arrow, not the button, which would save the title.
  await page.keyboard.press("Escape");
  await expect(arrow).toBeFocused();
  await button.click();
  await expect(button).toHaveAccessibleName(
    "✓ With Maximiliana Featherstonehaugh-Cholmondeley",
  );
  await expect(button).toBeFocused();
  await expectWhole(page, area, 390);

  // Watched together finishes it here, today, for this member alone.
  await page.goto("/titles/movie/997000");
  await button.click();
  await saved(page, "Maximiliana Featherstonehaugh-Cholmondeley")
    .getByRole("button", { name: "Watched together" })
    .click();
  await expect(button).toHaveAccessibleName(/^Watch with Max/);
  const { today } = await page.evaluate(() => {
    const now = new Date();
    return {
      today: [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((part) => String(part).padStart(2, "0"))
        .join("-"),
    };
  });
  expect(await watchStatus(viewer, movie)).toEqual({
    status: "finished",
    finished_on: today,
  });
  expect((await watchStatus(maya, movie)).finished_on).toBe("2025-03-01");
});

test("a feed entry's status menu saves its title, and Watch together lists the pair's picks for both friends above what both want to watch", async ({
  member,
}) => {
  const movie = "movie:997010";
  const show = "tv:997011";
  const theaters = "movie:997012";
  const both = "movie:997013";
  await storeTitle(movie, "Harbor Lights", null);
  await storeTitle(show, "The Long Tide", null);
  await storeTitle(theaters, "Opening Weekend", {
    theatrical: [fromToday(-2)],
    digital: [],
  });
  await storeTitle(both, "Both Want This", null);
  const ann = await member("feedpicker", { displayName: "Ann" });
  const maya = await member("feedmaya", { displayName: "Maya" });
  const [annId, mayaId] = await Promise.all([userId(ann), userId(maya)]);
  await friend(annId, mayaId);
  await updateTitleActivity(mayaId, show, "recommended", true);
  await ann.goto("/");
  const entry = ann.getByRole("article").filter({ hasText: "The Long Tide" });
  const menu = entry.getByRole("menu", { name: "Watch status" });
  await entryStatusButton(entry).click();
  // The menu opens at the statuses; the pick leads them.
  await expect(
    menu.getByRole("menuitemradio", { name: "Want to watch" }),
  ).toBeFocused();
  await ann.keyboard.press("ArrowUp");
  await expect(
    menu.getByRole("menuitem", { name: "Watch together" }),
  ).toBeFocused();
  await ann.keyboard.press("Enter");
  await expect(panel(ann)).toBeFocused();
  await expect(menu).toHaveCount(0);
  await choose(ann, /Maya/);
  await expect(entryStatusButton(entry)).toBeFocused();
  await entryStatusButton(entry).click();
  await menu.getByRole("menuitem", { name: "✓ With Maya" }).click();
  await ann.screenshot({ path: ".cache/our-picks-feed-390.png" });
  await expect(
    saved(ann, "Maya").getByRole("link", { name: "See our list" }),
  ).toBeVisible();
  await ann.keyboard.press("Escape");
  await expect(entryStatusButton(entry)).toBeFocused();

  // The next entry's menu offers Maya in one tap.
  await updateTitleActivity(mayaId, theaters, "recommended", true);
  await ann.reload();
  const next = ann.getByRole("article").filter({ hasText: "Opening Weekend" });
  await entryStatusButton(next).click();
  const offer = next.getByRole("menuitem", { name: "Watch with Maya" });
  await expect(
    next.getByRole("menuitem", { name: "Pick another friend to watch with" }),
  ).toBeVisible();
  await ann.screenshot({ path: ".cache/our-picks-feed-menu-390.png" });
  await offer.click();
  await expect(offer).toHaveCount(0);
  await entryStatusButton(next).click();
  await expect(
    next.getByRole("menuitem", { name: "✓ With Maya" }),
  ).toBeVisible();

  // Maya sees both, and hers, on the pair's page. A title that is a pick and
  // that both want to watch is in Our picks alone.
  await apiWrite(maya, "pick", {
    title: movie,
    target: annId,
    change: "save",
  });
  for (const id of [annId, mayaId])
    for (const title of [movie, show, theaters, both])
      await updateWatchStatus(id, title, "want_to_watch");
  const picks = (page: Page) => page.getByRole("region", { name: "Our picks" });
  const shared = (page: Page) =>
    page.getByRole("region", { name: "Shared titles" });
  const pair = "/watch-together?with=feedpicker";
  await maya.goto(pair);
  await expect(picks(maya).getByRole("heading", { level: 3 })).toHaveText([
    "Harbor Lights",
    "Opening Weekend",
    "The Long Tide",
  ]);
  await expect(picks(maya).locator(".title-mark")).toHaveText([
    "Added by you",
    "Added by Ann",
    "Added by Ann",
  ]);
  await expect(shared(maya).getByRole("heading")).toHaveText([
    "Both want to watch",
    "Not on your services",
    "Both Want This",
  ]);
  for (const width of [1440, 390, 320]) {
    await maya.setViewportSize({ width, height: 900 });
    expect(
      await maya.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await maya.screenshot({
      path: `.cache/our-picks-page-${width}.png`,
      fullPage: true,
    });
  }
  // The filter covers both sections.
  const kind = (name: string) =>
    maya.getByRole("button", { name, exact: true });
  await kind("TV").click();
  await expect(picks(maya).getByRole("heading", { level: 3 })).toHaveText([
    "The Long Tide",
  ]);
  // The only show both want to watch is a pick.
  const allPicks = maya.getByRole("heading", { name: "All in Our picks." });
  await expect(allPicks).toBeVisible();
  await kind("All").click();
  await expect(allPicks).toHaveCount(0);

  // In theaters keeps the picks showing now.
  await maya.getByRole("link", { name: "In theaters", exact: true }).click();
  await expect(picks(maya).getByRole("heading", { level: 3 })).toHaveText([
    "Opening Weekend",
  ]);
  await expect(allPicks).toBeVisible();
  await maya.goto(pair);

  // Ann removes one from the title page, and it leaves Maya's page.
  await ann.goto("/titles/tv/997011");
  await pickButton(ann).click();
  await saved(ann, "Maya")
    .getByRole("button", { name: "Remove from our list" })
    .click();
  await expect(pickButton(ann)).toHaveAccessibleName("Watch with Maya");
  await expect(picks(maya).getByRole("heading", { level: 3 })).toHaveText([
    "Harbor Lights",
    "Opening Weekend",
  ]);
});

test("saved friends with the same display name add their usernames, and others show the name alone", async ({
  page,
  signIn,
}) => {
  const movie = "movie:997020";
  await storeTitle(movie, "Harbor Lights", null);
  const viewer = await signIn(page, "samepicker", { displayName: "Ann" });
  const same = "Maximiliana Featherstonehaugh";
  const [first, second, noor] = await Promise.all([
    person("max_featherstonehaugh_ny", same),
    person("maxfeather", same),
    person("samenoor", "Noor"),
  ]);
  for (const id of [first, second, noor]) await friend(viewer, id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/titles/movie/997020");
  const button = pickButton(page);
  const names = panel(page).locator(".pick-friend > :last-child");
  const save = async (name: RegExp, label: string) => {
    await button.click();
    const another = panel(page).getByRole("button", {
      name: "Save with another friend",
    });
    if (await another.isVisible()) await another.click();
    await choose(page, name);
    await expect(button).toHaveAccessibleName(label);
  };

  // In the panel, only a friend the title is saved with counts, not one left
  // to pick.
  await save(/@maxfeather/, `✓ With ${same} @maxfeather`);
  await save(/Noor/, "✓ With 2 friends");
  await button.click();
  await expect(names).toHaveText(["Noor", same]);
  await expect(saved(page, same)).toBeVisible();
  await page.keyboard.press("Escape");

  await save(/@max_featherstonehaugh_ny/, "✓ With 3 friends");
  await button.click();
  await expect(names).toHaveText([
    `${same} @max_featherstonehaugh_ny`,
    "Noor",
    `${same} @maxfeather`,
  ]);
  await expect(saved(page, "Noor")).toBeVisible();
  await expect(
    saved(page, `${same} @maxfeather`).getByRole("link", {
      name: "See our list",
    }),
  ).toHaveAttribute("href", "/watch-together?with=maxfeather");

  // The usernames wrap with the names at 200% text size.
  await panel(page).screenshot({ path: ".cache/our-picks-same-390.png" });
  await doubleText(panel(page));
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const row of await panel(page).getByRole("listitem").all())
      await expectWhole(page, row, width);
    await panel(page).screenshot({
      path: `.cache/our-picks-same-${width}-200.png`,
    });
  }

  // The label names the friend whose pick it removes, leaving one of the two.
  await saved(page, `${same} @max_featherstonehaugh_ny`)
    .getByRole("button", { name: "Remove from our list" })
    .click();
  await expect(button).toHaveAccessibleName("✓ With 2 friends");
  await button.click();
  await expect(names).toHaveText(["Noor", same]);
  await expect(
    saved(page, same).getByRole("link", { name: "See our list" }),
  ).toHaveAttribute("href", "/watch-together?with=maxfeather");
});

test("the button adds the username of a friend who shares a display name with another, on a title page and in a feed entry's status menu", async ({
  page,
  signIn,
}) => {
  await storeTitle("movie:997030", "Harbor Lights", null);
  await storeTitle("movie:997031", "Opening Weekend", null);
  await storeTitle("tv:997032", "The Long Tide", null);
  const viewer = await signIn(page, "buttonpicker", { displayName: "Ann" });
  const same = "Maximiliana Featherstonehaugh";
  const [first, second, noor] = await Promise.all([
    person("max_featherstonehaugh_la", same),
    person("maxbutton", same),
    person("buttonnoor", "Noor"),
  ]);
  for (const id of [first, second, noor]) await friend(viewer, id);
  await updateTitleActivity(noor, "tv:997032", "recommended", true);
  await page.setViewportSize({ width: 390, height: 844 });
  const button = pickButton(page);
  const named = `${same} @max_featherstonehaugh_la`;
  // The words show the username whole at 200% text size, too.
  const expectWords = async (area: Locator, words: string, shot: string) => {
    await expect(area.locator(".pick-words")).toHaveText(words);
    await area.screenshot({ path: `.cache/our-picks-${shot}-390.png` });
    await doubleText(area);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expectWhole(page, area, width);
      await area.screenshot({
        path: `.cache/our-picks-${shot}-${width}-200.png`,
      });
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };

  // A friend whose name no other friend has keeps the short words.
  await page.goto("/titles/movie/997030");
  await button.click();
  await choose(page, /Noor/);
  await expect(button).toHaveAccessibleName("✓ With Noor");
  await page.goto("/titles/movie/997031");
  await expect(button).toHaveAccessibleName("Watch with Noor");

  // The other friend counts though the title isn't saved with them.
  await page
    .getByRole("button", { name: "Pick another friend to watch with" })
    .click();
  await choose(page, /@max_featherstonehaugh_la/);
  await expect(button).toHaveAccessibleName(`✓ With ${named}`);
  await expectWords(
    page.locator(".pick-button"),
    `✓ With ${named}`,
    "named-saved",
  );

  // The feed entry's menu offers the same friend, then says who has it.
  await page.goto("/");
  const entry = page.getByRole("article").filter({ hasText: "The Long Tide" });
  const area = entry.locator(".status-pick");
  await entryStatusButton(entry).click();
  const offer = entry.getByRole("menuitem", {
    name: `Watch with ${named}`,
    exact: true,
  });
  await expect(offer).toBeVisible();
  await expectWords(area, `Watch with ${named}`, "named-menu-offer");
  await offer.click();
  await expect(area).toHaveCount(0);
  await entryStatusButton(entry).click();
  await expect(
    entry.getByRole("menuitem", { name: `✓ With ${named}`, exact: true }),
  ).toBeVisible();
  await expectWords(area, `✓ With ${named}`, "named-menu-saved");

  // So does another title's page, before and after it saves the title.
  await page.goto("/titles/movie/997030");
  await button.click();
  await saved(page, "Noor")
    .getByRole("button", { name: "Remove from our list" })
    .click();
  await expect(button).toHaveAccessibleName(`Watch with ${named}`);
  await expectWords(
    page.locator(".pick-button"),
    `Watch with ${named}`,
    "named-offer",
  );
  await button.click();
  await expect(button).toHaveAccessibleName(`✓ With ${named}`);
});
