import { expect, type Page } from "@playwright/test";
import { expectTextContrast } from "./contrast";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { storeTitle } from "./stored-titles";
import { doubleText, expectWhole } from "./text-size";

// A title's Rotten Tomatoes link (docs/title-catalog.md#rotten-tomatoes-link-implementation):
// plain text after the TMDB user score, on a line directly above the synopsis,
// opening the page that the title's Wikidata item records in a new tab. The
// browser catalog serves both TMDB's details and Wikidata's statements
// (scripts/browser-server.ts).
const widths = [1366, 390, 320];

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test("title pages link to the title's Rotten Tomatoes page after the TMDB score, directly above the synopsis", async ({
  page,
  signIn,
}) => {
  await signIn(page, "rottenpage");
  // A linked title without a score or a synopsis.
  await storeTitle("tv:996723", "Unrated Signal", null);
  await db.query(
    `UPDATE title SET overview='',wikidata_id='Q996723',rotten_tomatoes_id='tv/unrated_signal',
      rotten_tomatoes_refresh_after=now()+interval '1 day' WHERE id='tv:996723'`,
  );
  const status = page.locator(".title-hero .title-status");
  const link = status.getByRole("link", { name: "Rotten Tomatoes" });
  const aboveSynopsis = page.locator(".title-status + .synopsis");
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, name, url] of [
      [
        "/titles/movie/996720",
        "Lantern Room Revisited",
        "https://www.rottentomatoes.com/m/the_lantern_room",
      ],
      [
        "/titles/tv/996721",
        "Harbor Signal Nights",
        "https://www.rottentomatoes.com/tv/harbor_signal",
      ],
    ]) {
      await page.goto(path);
      await expect(page.locator(".title-hero h1")).toHaveText(name);
      await expect(link).toHaveAttribute("href", url);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      // Plain text, with no logo, after the score.
      await expect(status.locator(".rotten-tomatoes img")).toHaveCount(0);
      await expect(status.locator("p")).toHaveText(["73%", "Rotten Tomatoes"]);
      await expect(aboveSynopsis).toBeVisible();
      await expect(
        page.locator(".title-availability :is(.tmdb-score, .rotten-tomatoes)"),
      ).toHaveCount(0);
      // Beside the score, at every width.
      const [score, linkBox] = await Promise.all([
        status.locator(".tmdb-score").boundingBox(),
        link.boundingBox(),
      ]);
      expect(linkBox!.x).toBeGreaterThan(score!.x + score!.width);
      expect(
        Math.abs(
          linkBox!.y + linkBox!.height / 2 - (score!.y + score!.height / 2),
        ),
      ).toBeLessThan(4);
      expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(width);
      await expectTextContrast(link);
      await noOverflow(page);
    }

    // Without a score, the link stands alone, even above a missing synopsis.
    await page.goto("/titles/tv/996723");
    await expect(status.locator("p")).toHaveText(["Rotten Tomatoes"]);
    await expect(aboveSynopsis).toHaveText("No synopsis available.");
    await noOverflow(page);

    // A title whose details name no Wikidata item has no link.
    await page.goto("/titles/movie/996722");
    await expect(page.locator(".title-hero h1")).toHaveText("The Lantern Room");
    await expect(page.locator(".title-availability")).toBeVisible();
    await expect(page.locator(".rotten-tomatoes")).toHaveCount(0);
  }
});

test("at 200% text size the Rotten Tomatoes link goes beneath the score where they don't both fit", async ({
  page,
  signIn,
}) => {
  await signIn(page, "rottenlarge");
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/titles/movie/996720");
  const status = page.locator(".title-hero .title-status");
  await expect(status.locator("p")).toHaveText(["73%", "Rotten Tomatoes"]);
  await doubleText(page.locator(".title-hero"));
  const [score, link] = [
    status.locator(".tmdb-score"),
    status.locator(".rotten-tomatoes"),
  ];
  for (const width of [390, 320]) {
    // Tall enough that the phone's bottom bar leaves the header uncovered.
    await page.setViewportSize({ width, height: 1500 });
    await expectWhole(page, status, width);
    const [scoreBox, linkBox] = await Promise.all([
      score.boundingBox(),
      link.boundingBox(),
    ]);
    expect(linkBox!.x).toBe(scoreBox!.x);
    expect(linkBox!.y).toBeGreaterThanOrEqual(scoreBox!.y + scoreBox!.height);
    await page.locator(".title-hero").screenshot({
      path: `.cache/rotten-tomatoes-200-${width}.png`,
    });
  }
});
