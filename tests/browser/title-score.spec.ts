import { expect, type Locator, type Page } from "@playwright/test";
import { expectTextContrast } from "./contrast";
import { test } from "./monitored-test";
import { db } from "./database-fixture";
import { friend, person } from "./member-fixture";
import { fromToday } from "./release-titles";
import { storeTitle } from "./stored-titles";
import { retryBusyWrites } from "./busy-writes";

const { updateTitleActivity } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);

// TMDB's user score (docs/title-catalog.md#tmdb-user-score-implementation):
// the unmodified TMDB logo and a whole percentage, above a title page's synopsis
// and beside a title card's release status.
const widths = [1366, 390, 320];

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

// The badge reads as the logo, then the score, on one line, and the logo has
// loaded at about the height of the text.
async function expectScore(status: Locator, percent: string) {
  const score = status.locator(".tmdb-score");
  await expect(score).toHaveText(percent);
  const logo = score.getByRole("img", { name: "TMDB" });
  await expect(logo).toHaveAttribute("src", "/tmdb.svg");
  await expect
    .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  const [image, text] = await Promise.all([
    logo.boundingBox(),
    score.boundingBox(),
  ]);
  expect(image!.height).toBeGreaterThanOrEqual(8);
  expect(image!.height).toBeLessThanOrEqual(12);
  expect(image!.width / image!.height).toBeCloseTo(273.42 / 35.52, 0);
  expect(text!.height).toBeLessThan(30);
  await expectTextContrast(score);
}

test("title pages show the TMDB logo and score directly above the synopsis only with 20 votes", async ({
  page,
  signIn,
}) => {
  await signIn(page, "scorepage");
  const showing = await storeTitle(
    "movie:996600",
    "Rated Showing",
    { theatrical: [fromToday(-5)], digital: [] },
    { average: 7.346, count: 312 },
  );
  expect(showing).toBe("In theaters");
  await storeTitle(
    "tv:996601",
    "Rated Without Dates",
    { premiere: fromToday(-900), network: "Netflix", seasons: [] },
    { average: 8.15, count: 20 },
  );
  await storeTitle(
    "movie:996602",
    "Barely Rated",
    { theatrical: [fromToday(-5)], digital: [] },
    { average: 9.9, count: 19 },
  );

  const line = page.locator(".title-hero .title-status");
  const synopsis = page.locator(".title-hero .synopsis");
  const whereToWatch = page.getByRole("region", { name: "Where to watch" });
  // The space above the synopsis, or above the score's line when it has one.
  const gapBelowActions = async (below: Locator) => {
    const actions = (await page.locator(".action-tiles").boundingBox())!;
    return (await below.boundingBox())!.y - (actions.y + actions.height);
  };
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/titles/movie/996600");
    await expectScore(line, "73%");
    await expect(line.locator("p")).toHaveCount(1);
    await expect(page.locator(".title-status + .synopsis")).toBeVisible();
    const gap = await gapBelowActions(line);
    expect(gap).toBeGreaterThan(0);
    // The release status stays atop Where to watch, without the score.
    await expect(whereToWatch.locator(".title-status")).toHaveText(showing);
    await expect(whereToWatch.locator(".tmdb-score")).toHaveCount(0);
    await noOverflow(page);
    await page.screenshot({ path: `.cache/score-title-${width}.png` });

    // Without a release label, Where to watch goes straight to its message.
    await page.goto("/titles/tv/996601");
    await expectScore(line, "82%");
    await expect(
      whereToWatch.locator(".section-heading + p.muted"),
    ).toBeVisible();
    await noOverflow(page);

    // Fewer than 20 votes show no score, no logo, and no gap for them.
    await page.goto("/titles/movie/996602");
    await expect(whereToWatch.locator(".title-status")).toHaveText(
      "In theaters",
    );
    await expect(line).toHaveCount(0);
    await expect(page.locator(".tmdb-score")).toHaveCount(0);
    await expect(page.locator('img[src="/tmdb.svg"]')).toHaveCount(0);
    expect(await gapBelowActions(synopsis)).toBeCloseTo(gap, 0);
  }
});

test("title cards show the TMDB score in Find a title and Watch together", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "scorecards");
  const other = await person("scorecardsfriend", "Sky Friend");
  await friend(viewer, other);
  await storeTitle(
    "movie:996610",
    "Scored Favorite",
    { theatrical: [fromToday(-400)], digital: [] },
    { average: 6.95, count: 58 },
  );
  await storeTitle(
    "movie:996611",
    "Unscored Share",
    { theatrical: [fromToday(-3)], digital: [] },
    { average: 8, count: 3 },
  );
  // A rental keeps the movie in theaters on Watch together's At home
  // (docs/want-to-watch.md#movies-only-in-theaters).
  await db.query(
    `INSERT INTO title_availability(title_id,country,availability,fetched_at,refresh_after)
    VALUES($1,'US',$2,now(),now()+interval '1 day')
    ON CONFLICT(title_id,country) DO UPDATE SET availability=excluded.availability,
      fetched_at=excluded.fetched_at,refresh_after=excluded.refresh_after`,
    [
      "movie:996611",
      {
        link: null,
        providers: {
          rent: [
            {
              provider_id: 2,
              provider_name: "Apple TV Store",
              logo_path: null,
            },
          ],
        },
      },
    ],
  );
  await storeTitle(
    "movie:996612",
    "Scored Share",
    { theatrical: [fromToday(-400)], digital: [] },
    { average: 6.04, count: 40 },
  );
  await updateTitleActivity(other, "movie:996610", "recommended", true);
  for (const id of [viewer, other]) {
    await updateTitleActivity(id, "movie:996611", "want_to_watch", true);
    await updateTitleActivity(id, "movie:996612", "want_to_watch", true);
  }

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });

    // A circle suggestion tile, then catalog results from TMDB's search.
    await page.goto("/search");
    const tile = page
      .getByRole("region", { name: "Title suggestions" })
      .getByRole("link", { name: /Scored Favorite/ });
    await expectScore(tile.locator(".title-status"), "70%");
    await noOverflow(page);
    await page.getByLabel("Movie or show title").fill("release dates");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const results = page.getByRole("region", { name: "Search results" });
    const lanterns = results.getByRole("link", { name: /Lanterns at Dusk/ });
    await expectScore(lanterns.locator(".title-status"), "71%");
    await expect(lanterns.locator(".title-status .release-status")).toHaveText(
      /^In theaters · Digital /,
    );
    // An unreleased show TMDB members have not rated shows no score.
    const tidewater = results.getByRole("link", { name: /Tidewater Hour/ });
    await expect(tidewater.locator(".release-status")).toBeVisible();
    await expect(tidewater.locator(".tmdb-score")).toHaveCount(0);
    await noOverflow(page);
    await page.screenshot({ path: `.cache/score-search-${width}.png` });

    await page.goto("/watch-together?with=scorecardsfriend");
    const shared = page.getByRole("link", { name: /Scored Share/ });
    await expectScore(shared.locator(".title-status"), "60%");
    // Too few votes keep the release status without a score.
    const unscored = page.getByRole("link", { name: /Unscored Share/ });
    await expect(unscored.locator(".release-status")).toHaveText("In theaters");
    await expect(unscored.locator(".tmdb-score")).toHaveCount(0);
    await noOverflow(page);
  }
});
