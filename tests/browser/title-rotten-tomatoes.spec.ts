import { expect, type Page } from "@playwright/test";
import { expectTextContrast } from "./contrast";
import { test } from "./monitored-test";

// A title's Rotten Tomatoes link (docs/title-catalog.md#rotten-tomatoes-link-implementation):
// plain text after the TMDB user score atop Where to watch, opening the
// page that the title's Wikidata item records in a new tab. The browser
// catalog serves both TMDB's details and Wikidata's statements
// (scripts/browser-server.ts).
const widths = [1366, 320];

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test("title pages link to the title's Rotten Tomatoes page after the TMDB score", async ({
  page,
  signIn,
}) => {
  await signIn(page, "rottenpage");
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
      const status = page.locator(".title-availability .title-status");
      const link = status.getByRole("link", { name: "Rotten Tomatoes" });
      await expect(link).toHaveAttribute("href", url);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      // Plain text, with no logo, after the score.
      await expect(status.locator(".rotten-tomatoes img")).toHaveCount(0);
      await expect(status.locator("p")).toHaveText(["73%", "Rotten Tomatoes"]);
      const [score, linkBox] = await Promise.all([
        status.locator(".tmdb-score").boundingBox(),
        link.boundingBox(),
      ]);
      // Beside the score on a wide page, and within the page on a narrow one.
      if (width > 320) {
        expect(linkBox!.x).toBeGreaterThan(score!.x + score!.width);
        expect(
          Math.abs(
            linkBox!.y + linkBox!.height / 2 - (score!.y + score!.height / 2),
          ),
        ).toBeLessThan(4);
      }
      expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(width);
      await expectTextContrast(link);
      await noOverflow(page);
    }

    // A title whose details name no Wikidata item has no link.
    await page.goto("/titles/movie/996722");
    await expect(page.locator(".title-hero h1")).toHaveText("The Lantern Room");
    await expect(page.locator(".title-availability")).toBeVisible();
    await expect(page.locator(".rotten-tomatoes")).toHaveCount(0);
  }
});
