import { expect, type Locator, type Page } from "@playwright/test";
import type { Filmography, FilmographyTitle } from "../../src/shared";
import { expectTextContrast, expectThemedPage } from "./contrast";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { storeTitle } from "./stored-titles";
import { doubleText, expectWhole } from "./text-size";

// A person's page (docs/cast-and-crew.md#person-page-implementation): their
// photo, name, department, and bio, the Known for row, and every title under
// the All, Movies, and TV filter.
const widths = [1366, 390, 320];

const listed = (
  id: string,
  name: string,
  release_date: string,
  role: string | null,
  tmdb_score: number | null = null,
): FilmographyTitle => ({
  id,
  kind: id.startsWith("tv:") ? "tv" : "movie",
  name,
  poster_path: `/poster-${id.split(":")[1]}.jpg`,
  release_date,
  role,
  tmdb_score,
});
const biography = `Mark Harbor (born June 5, 1971) is a fictional actor who grew up beside the lighthouse at Calder Point, where his mother kept the lamp and his father mended nets.

He first acted at nineteen, in a play about a shipwreck that ran for a single winter, and has since led films, shows, and one long-running radio serial about a harbormaster who never sleeps.`;
const titles = [
  listed("tv:996801", "Harbor: the animated series", "2026-11-01", "as John"),
  listed("movie:996802", "By Any Tide", "2026-03-01", "as Greg Scarpa", 68),
  listed(
    "movie:996803",
    "The Lighthouse Keeper",
    "2021-06-01",
    "Director, as Mr. Skip",
    57,
  ),
  listed("tv:996804", "Night Ferry", "2019-01-01", "Creator", 81),
  ...[5, 6, 7, 8, 9].map((index) =>
    listed(`movie:99680${index}`, `Early Film ${index}`, "2001-01-01", null),
  ),
  listed("movie:996810", "Untitled Harbor Project", "", "as The Pilot"),
];
// The row's order is by votes, apart from the list's.
const knownFor = [
  { ...titles[2], name: "The Lighthouse Keeper: Age of Extinction" },
  titles[1],
  titles[3],
  ...titles.slice(4, 9),
].map(({ id, name, poster_path }) => ({ id, name, poster_path }));

// A person whose data is current, so their page asks TMDB for nothing.
async function storePerson(id: number, more: Partial<Filmography> = {}) {
  const filmography: Filmography = {
    person: {
      id,
      name: "Mark Harbor",
      department: "Acting",
      biography,
      photoPath: `/person-${id}.jpg`,
    },
    knownFor,
    titles,
    ...more,
  };
  await db.query(
    `INSERT INTO filmography(person_id,filmography) VALUES($1,$2)
    ON CONFLICT(person_id) DO UPDATE SET filmography=excluded.filmography,
      fetched_at=now(),retry_after=NULL`,
    [id, JSON.stringify(filmography)],
  );
  return filmography;
}

// Answers each photo and poster with a picture instead of asking TMDB for it.
const servePictures = (page: Page) =>
  page.route("**/_next/image?**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#3f5a6b"/><circle cx="171" cy="190" r="100" fill="#e0b895"/></svg>',
    }),
  );

const row = (page: Page) =>
  page.getByRole("list", { name: "Known for", exact: true });
const cards = (page: Page) => page.locator(".search-result");
const more = (page: Page) =>
  page.getByRole("button", { name: "More of the bio", exact: true });
const kind = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "Title type" })
    .getByRole("button", { name, exact: true });
const box = async (locator: Locator) => (await locator.boundingBox())!;

test("a person in a title's row opens their page, with their bio, Known for row, and every title in order", async ({
  page,
  signIn,
}) => {
  await servePictures(page);
  await signIn(page, "filmography");
  await storePerson(996800);
  await storeTitle("movie:996802", "By Any Tide", null);
  await db.query("UPDATE title SET credits=$1 WHERE id='movie:996802'", [
    JSON.stringify([
      { id: 996800, name: "Mark Harbor", role: "Greg Scarpa", photoPath: null },
    ]),
  ]);

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/titles/movie/996802");
    await page.getByRole("link", { name: "Mark Harbor Greg Scarpa" }).click();
    await expect(page).toHaveURL(/\/filmography\/996800$/);
    const name = page.getByRole("heading", { name: "Mark Harbor", level: 1 });
    await expect(name).toBeFocused();
    await expect(page).toHaveTitle("Mark Harbor · Screenr");

    // Known for keeps its own order, and each poster opens its title.
    const posters = row(page).getByRole("link");
    await expect(posters).toHaveCount(knownFor.length);
    for (const [index, title] of knownFor.entries()) {
      await expect(posters.nth(index)).toContainText(title.name);
      await expect(posters.nth(index)).toHaveAttribute(
        "href",
        `/titles/${title.id.replace(":", "/")}`,
      );
    }
    // Every title, with its kind and year, role, and score. None says which
    // list it came from.
    await expect(cards(page)).toHaveCount(titles.length);
    for (const [index, title] of titles.entries()) {
      const card = cards(page).nth(index);
      await expect(card.getByRole("heading", { level: 3 })).toHaveText(
        title.name,
      );
      const year = title.release_date.slice(0, 4);
      const details = `${title.kind === "tv" ? "TV show" : "Movie"}${year ? ` · ${year}` : ""}`;
      await expect(card.locator("p")).toHaveText([
        details,
        ...(title.role ? [title.role] : []),
        ...(title.tmdb_score ? [`${title.tmdb_score}%`] : []),
      ]);
      await expect(card).toHaveAttribute(
        "href",
        `/titles/${title.id.replace(":", "/")}`,
      );
    }

    // Photo beside name and department, then the bio, the row, and the list.
    const photo = await box(page.locator(".credit-photo"));
    const heading = await box(name);
    const department = await box(page.getByText("Acting", { exact: true }));
    const bio = await box(page.getByText("Mark Harbor (born"));
    const posterRow = await box(row(page));
    const all = await box(page.getByRole("heading", { name: "All titles" }));
    const filter = await box(page.getByRole("group", { name: "Title type" }));
    expect(Math.abs(photo.width - photo.height)).toBeLessThan(0.5);
    expect(heading.x).toBeGreaterThan(photo.x + photo.width);
    expect(department.y).toBeGreaterThanOrEqual(heading.y + heading.height);
    expect(department.y).toBeLessThan(photo.y + photo.height);
    expect(bio.y).toBeGreaterThan(photo.y + photo.height);
    expect(posterRow.y).toBeGreaterThan(bio.y + bio.height);
    expect(all.y).toBeGreaterThan(posterRow.y + posterRow.height);
    expect(filter.y).toBeGreaterThan(all.y);
    expect((await box(cards(page).first())).y).toBeGreaterThan(filter.y);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width < 1366) {
      // On a phone, a poster cut at the edge shows that the row scrolls.
      const cut = await row(page).evaluate((element) => {
        const edge = element.getBoundingClientRect().right;
        return [...element.children].filter((item) => {
          const { left, right } = item.getBoundingClientRect();
          return left < edge - 8 && right > edge + 8;
        }).length;
      });
      expect(cut).toBe(1);
    }
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectThemedPage(page, `filmography-${width} ${colorScheme}`);
      await page.screenshot({
        path: `.cache/filmography-${width}-${colorScheme}.png`,
        fullPage: true,
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }

  await cards(page).nth(1).click();
  await expect(page).toHaveURL(/\/titles\/movie\/996802$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "By Any Tide",
  );
});

test("the bio opens in place and the filter narrows the list, and both outlast a failed read", async ({
  page,
  signIn,
}) => {
  await servePictures(page);
  await signIn(page, "filmographyfilter");
  await storePerson(996820);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/filmography/996820");
  const bio = page.getByText("Mark Harbor (born");
  await expect(more(page)).toBeVisible();
  const short = (await box(bio)).height;
  await more(page).focus();
  await page.keyboard.press("Enter");
  await expect(more(page)).toHaveCount(0);
  await expect(bio).toBeFocused();
  expect((await box(bio)).height).toBeGreaterThan(short * 2);

  await expect(kind(page, "All")).toHaveAttribute("aria-pressed", "true");
  const shows = titles.filter((title) => title.kind === "tv");
  await kind(page, "TV").click();
  await expect(cards(page).getByRole("heading")).toHaveText(
    shows.map((title) => title.name),
  );
  await kind(page, "Movies").click();
  await expect(cards(page)).toHaveCount(titles.length - shows.length);
  // The row stays as it is.
  await expect(row(page).getByRole("link")).toHaveCount(knownFor.length);

  await page.route("**/api/screenr/screen?**", (route) => route.abort());
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await page.unroute("**/api/screenr/screen?**");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(cards(page)).toHaveCount(titles.length - shows.length);
  await expect(kind(page, "Movies")).toHaveAttribute("aria-pressed", "true");
  await expect(more(page)).toHaveCount(0);
});

test("a person TMDB says little about shows only what it has, and one without titles says so", async ({
  page,
  signIn,
}) => {
  await servePictures(page);
  await signIn(page, "filmographyfew");
  const unknown = {
    name: "Élodie Nophoto",
    department: null,
    biography: null,
    photoPath: null,
  };
  await storePerson(996830, {
    person: { id: 996830, ...unknown },
    knownFor: [],
    titles: [titles[1]],
  });
  await storePerson(996831, {
    person: { id: 996831, ...unknown },
    knownFor: [],
    titles: [],
  });
  await page.goto("/filmography/996830");
  await expect(page.locator(".credit-photo")).toHaveText("É");
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator(".filmography-heading p")).toHaveCount(0);
  await expect(page.locator(".synopsis")).toHaveCount(0);
  await expect(page.getByText("Known for")).toHaveCount(0);
  await kind(page, "TV").click();
  await expect(
    page.getByText(
      "No TV shows on this list. Try All to see the other titles.",
    ),
  ).toBeVisible();

  await page.goto("/filmography/996831");
  await expect(
    page.getByText(
      "There are no movies or shows to list that Élodie Nophoto acted in, directed, or created.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "Title type" })).toHaveCount(0);

  const missing = await page.goto("/filmography/nobody");
  expect(missing?.status()).toBe(404);
  await expect(page.getByText("Person not found.")).toBeVisible();
});

test("a person's page shows whole at 200% text size, in readable colors", async ({
  page,
  signIn,
}) => {
  await servePictures(page);
  await signIn(page, "filmographylarge");
  const stored = await storePerson(996840, {
    person: {
      id: 996840,
      name: "Ana Schwarzenberg",
      department: "Directing",
      biography,
      photoPath: null,
    },
    // A word wider than a phone at this size, which breaks instead of pushing
    // the card past the page's edge.
    titles: [
      ...titles,
      listed("movie:996841", "Supercalifragilistic Shores", "2000-01-01", null),
    ],
  });
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/filmography/996840");
    await expect(kind(page, "All")).toBeEnabled();
    await expectTextContrast(page.locator(".known-for-name").first());
    await expectTextContrast(page.getByText("Directing", { exact: true }));
    const area = page.locator(".filmography");
    await doubleText(area);
    // The name wraps between its words, beneath the photo when it must, and
    // only a word wider than the page breaks.
    const heading = page.getByRole("heading", { level: 1 });
    const { x, width: wide } = await box(heading);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + wide).toBeLessThanOrEqual(width);
    expect(
      await heading.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    // Each poster and name is whole within the row, and no wider than the
    // page.
    for (const item of await row(page).getByRole("listitem").all()) {
      expect(
        await item.evaluate(
          (element) =>
            element.scrollWidth <= element.clientWidth + 1 &&
            element.scrollHeight <= element.clientHeight + 1,
        ),
      ).toBe(true);
      expect((await box(item)).width).toBeLessThan(width);
    }
    expect(
      await row(page).evaluate(
        (element) => element.scrollHeight <= element.clientHeight,
      ),
    ).toBe(true);
    await expect(cards(page)).toHaveCount(stored.titles.length);
    for (const card of await cards(page).all())
      await expectWhole(page, card, width);
    await expect(more(page)).toBeVisible();
    await page.screenshot({
      path: `.cache/filmography-200-${width}.png`,
      fullPage: true,
    });
  }
});
