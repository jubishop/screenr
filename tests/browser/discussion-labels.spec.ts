import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./monitored-test";
import { prepareFriendship } from "./member-fixture";

async function noOverflow(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
}
const options = (select: Locator) => select.locator("option").allTextContents();

test("TV discussion posts take a season or episode label from TMDB pickers that stays outside the spoiler cover", async ({
  member,
}) => {
  test.setTimeout(120_000);
  const owner = await member("labelowner");
  const reader = await member("labelreader");
  await prepareFriendship(owner, reader);
  await owner.goto("/titles/tv/998020");
  await owner
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  const composer = owner.getByRole("form", { name: "New title comment" });
  const season = composer.getByLabel("Season", { exact: true });
  const episode = composer.getByLabel("Episode", { exact: true });
  // Specials have no "Season N" label, so the picker leaves them out.
  await expect(season).toBeEnabled();
  expect(await options(season)).toEqual(["No season", "Season 1", "Season 2"]);
  await expect(episode).toHaveCount(0);
  await season.selectOption({ label: "Season 2" });
  await expect(episode).toBeEnabled();
  // Episode names appear only in the picker.
  expect(await options(episode)).toEqual([
    "Whole season",
    "Episode 1 · Departure",
    "Episode 2 · Fog Bank",
    "Episode 3 · Night Crossing",
    "Episode 4 · Landfall",
  ]);
  await episode.selectOption({ label: "Episode 4 · Landfall" });
  await composer
    .getByLabel("Your comment", { exact: true })
    .fill("That ending!");
  await composer.getByLabel("Contains spoilers").check();
  // The draft keeps its label while the composer is closed.
  await composer.getByRole("button", { name: "Cancel", exact: true }).click();
  await owner
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  await expect(season).toHaveValue("2");
  await expect(episode).toHaveValue("4");
  for (const width of [390, 320]) {
    await noOverflow(owner, width);
    await owner.screenshot({ path: `.cache/label-composer-${width}.png` });
  }
  await owner.setViewportSize({ width: 1366, height: 900 });
  await composer.scrollIntoViewIfNeeded();
  await owner.screenshot({ path: ".cache/label-composer-1366.png" });
  await composer
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  // A post closes the composer and clears its draft, label included.
  await expect(composer).toHaveCount(0);
  await owner
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  await expect(
    composer.getByLabel("Your comment", { exact: true }),
  ).toHaveValue("");
  await expect(season).toHaveValue("");
  await expect(episode).toHaveCount(0);
  await season.selectOption({ label: "Season 1" });
  await expect(episode).toBeEnabled();
  await composer
    .getByLabel("Your comment", { exact: true })
    .fill("The first season holds up.");
  await composer
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  await expect(owner.locator("[data-item-id]")).toHaveCount(2);
  await noOverflow(owner, 390);

  for (const path of ["/titles/tv/998020", "/", "/people/labelowner"]) {
    await reader.goto(path);
    const spoiler = reader
      .locator("[data-item-id]")
      .filter({ hasText: "Season 2, Episode 4" });
    await expect(spoiler.locator(".discussion-label")).toHaveText(
      "Season 2, Episode 4",
    );
    await expect(
      spoiler.getByRole("button", { name: /Contains spoilers/ }),
    ).toBeVisible();
    await expect(spoiler).not.toContainText("That ending!");
    await expect(spoiler).not.toContainText("Landfall");
    const plain = reader
      .locator("[data-item-id]")
      .filter({ hasText: "The first season holds up." });
    await expect(plain.locator(".discussion-label")).toHaveText("Season 1");
    await noOverflow(reader, 320);
    await reader.screenshot({
      path: `.cache/label-feed-${path === "/" ? "feed" : path.split("/")[1]}-320.png`,
      fullPage: true,
    });
    await reader.setViewportSize({ width: 390, height: 844 });
    await spoiler.getByRole("button", { name: /Contains spoilers/ }).click();
    await expect(spoiler).toContainText("That ending!");
    await expect(spoiler.locator(".discussion-label")).toHaveText(
      "Season 2, Episode 4",
    );
  }
  await reader.setViewportSize({ width: 1366, height: 900 });
  await reader.goto("/");
  await reader.screenshot({ path: ".cache/label-feed-1366.png" });

  // Movies have no pickers, and a show whose TMDB season list can't be read
  // posts unlabeled.
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.goto("/titles/movie/987654");
  await owner
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  await expect(
    composer.getByLabel("Your comment", { exact: true }),
  ).toBeFocused();
  await expect(season).toHaveCount(0);
  await owner.goto("/titles/tv/998021");
  await owner
    .getByRole("button", { name: "Start a conversation", exact: true })
    .click();
  await expect(
    composer.getByText(
      "Seasons are unavailable right now, so this comment will have no season label.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(season).toHaveCount(0);
  await composer
    .getByLabel("Your comment", { exact: true })
    .fill("No season list here.");
  await composer
    .getByRole("button", { name: "Post comment", exact: true })
    .click();
  const unlabeled = owner
    .locator("[data-item-id]")
    .filter({ hasText: "No season list here." });
  await expect(unlabeled).toBeVisible();
  await expect(unlabeled.locator(".discussion-label")).toHaveCount(0);
});

test("a season or episode list that fails to load loads again when asked for again", async ({
  member,
}) => {
  const owner = await member("labelretry");
  const fail = (list: "seasons" | "episodes") =>
    owner.route(
      `**/api/screenr/${list}?**`,
      (route) =>
        route.fulfill({ status: 503, json: { error: "TMDB is unavailable." } }),
      { times: 1 },
    );
  await owner.goto("/titles/tv/998020");
  const start = owner.getByRole("button", {
    name: "Start a conversation",
    exact: true,
  });
  const composer = owner.getByRole("form", { name: "New title comment" });
  const cancel = composer.getByRole("button", { name: "Cancel", exact: true });
  const season = composer.getByLabel("Season", { exact: true });
  const episode = composer.getByLabel("Episode", { exact: true });
  const seasonsUnavailable = composer.getByText(
    "Seasons are unavailable right now, so this comment will have no season label.",
    { exact: true },
  );
  const episodeNames = [
    "Whole season",
    "Episode 1 · Departure",
    "Episode 2 · Fog Bank",
    "Episode 3 · Night Crossing",
  ];

  // Reopening the composer loads a failed season list again.
  await fail("seasons");
  await start.click();
  await expect(seasonsUnavailable).toBeVisible();
  await cancel.click();
  await start.click();
  await expect(season).toBeEnabled();
  await expect(seasonsUnavailable).toHaveCount(0);

  // So does a failed episode list, which choosing its season again also
  // loads.
  await fail("episodes");
  await season.selectOption({ label: "Season 1" });
  await expect(episode.locator("option")).toHaveText(["Episodes unavailable"]);
  await cancel.click();
  await start.click();
  await expect(episode).toBeEnabled();
  expect(await options(episode)).toEqual(episodeNames);
  await fail("episodes");
  await season.selectOption({ label: "Season 2" });
  await expect(episode.locator("option")).toHaveText(["Episodes unavailable"]);
  await season.selectOption({ label: "Season 1" });
  await season.selectOption({ label: "Season 2" });
  await expect(episode).toBeEnabled();
  expect(await options(episode)).toEqual([
    ...episodeNames,
    "Episode 4 · Landfall",
  ]);
});
