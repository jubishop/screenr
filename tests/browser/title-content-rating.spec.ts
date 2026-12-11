import { expect, type Locator, type Page } from "@playwright/test";
import { expectTextContrast } from "./contrast";
import { test } from "./monitored-test";
import { fromToday } from "./release-titles";
import { storeTitle } from "./stored-titles";

// A title's US content rating (docs/title-catalog.md#content-rating-implementation):
// an outlined badge at the end of the title page's kind-and-year line.
const widths = [1366, 320];

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

// The badge is the rating in a thin outline of the line's own color, at the
// line's size, kept whole on the line's last row and within the page.
async function expectBadge(line: Locator, rating: string, width: number) {
  const badge = line.locator(".content-rating");
  await expect(badge).toHaveText(rating);
  const [style, own] = await Promise.all([
    line.evaluate((element) => {
      const { color, fontSize } = getComputedStyle(element);
      return { color, fontSize };
    }),
    badge.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        color: style.color,
        fontSize: style.fontSize,
        borders: ["Top", "Right", "Bottom", "Left"].map((side) => [
          style.getPropertyValue(`border-${side.toLowerCase()}-width`),
          style.getPropertyValue(`border-${side.toLowerCase()}-style`),
          style.getPropertyValue(`border-${side.toLowerCase()}-color`),
        ]),
        rows: element.getClientRects().length,
      };
    }),
  ]);
  expect(own.color).toBe(style.color);
  expect(own.fontSize).toBe(style.fontSize);
  for (const border of own.borders)
    expect(border).toEqual(["1px", "solid", style.color]);
  expect(own.rows).toBe(1);
  const [lineBox, badgeBox] = await Promise.all([
    line.boundingBox(),
    badge.boundingBox(),
  ]);
  expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(width);
  expect(
    Math.abs(lineBox!.y + lineBox!.height - (badgeBox!.y + badgeBox!.height)),
  ).toBeLessThan(6);
  await expectTextContrast(badge);
}

test("title pages end the kind-and-year line with the US content rating, outlined", async ({
  page,
  signIn,
}) => {
  await signIn(page, "ratingpage");
  await storeTitle("movie:996700", "Rated Feature", null, undefined, "PG-13");
  await storeTitle("tv:996701", "Rated Series", null, undefined, "TV-MA");
  await storeTitle("movie:996702", "Unrated Feature", null);
  // storeTitle dates every title 200 days ago.
  const year = fromToday(-200).slice(0, 4);

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, text, rating] of [
      ["/titles/movie/996700", `MOVIE · ${year} · PG-13`, "PG-13"],
      ["/titles/tv/996701", `TV SHOW · ${year} · TV-MA`, "TV-MA"],
    ]) {
      await page.goto(path);
      const line = page.locator(".title-hero .eyebrow");
      await expect(line).toHaveText(text);
      await expectBadge(line, rating, width);
      await noOverflow(page);
    }

    // A title without a usable US rating shows the line as before.
    await page.goto("/titles/movie/996702");
    await expect(page.locator(".title-hero .eyebrow")).toHaveText(
      `MOVIE · ${year}`,
    );
    await expect(page.locator(".content-rating")).toHaveCount(0);
  }
});
