import { expect, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { browserConfig } from "../../scripts/browser-config";
import { expectTextContrast, expectThemedPage } from "./contrast";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import {
  failOneRead,
  openWithoutPolling,
  readAgain,
  renderRefreshes,
} from "./refresh-helpers";
import { storeTitle, storeTrailer } from "./stored-titles";
import { doubleText } from "./text-size";
import { statusButton } from "./watch-status";

test("title watch availability shows US categories, empty results, failures, and older data on mobile and desktop", async ({
  member,
}) => {
  const page = await member("availabilityviewer");
  await page.route("https://image.tmdb.org/t/p/w92/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#667765"/></svg>',
    }),
  );
  const availability = page.getByRole("region", { name: "Where to watch" });
  for (const kind of ["movie", "tv"]) {
    await page.goto(`/titles/${kind}/987660`);
    await expect(availability).toBeVisible();
    await expect(
      availability.getByText("United States", { exact: true }),
    ).toBeVisible();
    await expect(availability.getByRole("heading", { level: 3 })).toHaveText([
      "Subs",
      "Free",
    ]);
    const subs = availability.getByRole("group", { name: "Subs", exact: true });
    const free = availability.getByRole("group", { name: "Free", exact: true });
    await expect(subs.getByRole("listitem")).toHaveText([
      "AMC+",
      "An exceptionally long service name with aVeryLongUnbrokenPartForNarrowScreens",
      "Apple TV",
      "Harbor Stream",
      "Netflix",
      "Qello Concerts by Stingray",
    ]);
    await expect(free.getByRole("listitem")).toHaveText([
      "Apple TV",
      "Coast TV",
      "Lantern Free",
      "YouTube",
    ]);
    await expect(subs.getByText("Apple TV", { exact: true })).toHaveCount(1);
    await expect(availability.getByText("Harbor Store")).toHaveCount(0);
    await expect(
      availability.getByText(/via Amazon|via Apple|via Roku|with ads/),
    ).toHaveCount(0);
    await expect(
      subs
        .getByRole("listitem")
        .filter({ hasText: "Harbor Stream" })
        .locator("img"),
    ).toHaveAttribute(
      "src",
      "https://image.tmdb.org/t/p/w92/test-provider.png",
    );
    await expect(
      subs
        .getByRole("listitem")
        .filter({ hasText: "An exceptionally long" })
        .locator("img"),
    ).toHaveCount(0);
    await expect(availability.getByText("Canada only")).toHaveCount(0);
    // Current options show only a show's season line below the services.
    await expect(
      availability.locator(".availability-group ~ :not(.availability-group)"),
    ).toHaveText(kind === "tv" ? ["Availability may vary by season."] : []);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      await availability.scrollIntoViewIfNeeded();
      const bounds = await availability.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      if (kind === "movie") {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: `.cache/watch-availability-${width}.png`,
          fullPage: true,
        });
      }
    }
  }
  await page.goto("/titles/movie/987661");
  await expect(
    availability.getByText(
      "No subscription or free options are listed for the US.",
    ),
  ).toBeVisible();
  await expect(availability.getByText("Canada only")).toHaveCount(0);
  await expect(availability.getByText("Last checked")).toHaveCount(0);
  await page.goto("/titles/movie/987662");
  await expect(
    availability.getByText(
      "Viewing options could not be loaded. Please check again later.",
    ),
  ).toBeVisible();
  await expect(
    availability.getByText(
      "No subscription or free options are listed for the US.",
    ),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "The Lantern Room", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start a conversation" }),
  ).toBeVisible();
  const pool = new Pool({ connectionString: browserConfig.databaseURL });
  try {
    await page.request.post(`${browserConfig.catalogURL}/availability-failure`);
    await pool.query(
      "UPDATE title_availability SET fetched_at='2020-01-02T12:00:00Z', refresh_after=now()-interval '1 second' WHERE title_id='movie:987660'",
    );
    await page.goto("/titles/movie/987660");
    await expect(
      availability.getByText("Could not refresh viewing options."),
    ).toBeVisible();
    await expect(
      availability.getByText("Harbor Stream", { exact: true }),
    ).toBeVisible();
    await expect(
      availability.locator(".availability-group ~ :not(.availability-group)"),
    ).toHaveText([/^Last checked Jan 2, 2020, .+\.$/]);
    await expect(availability.locator("time")).toHaveAttribute(
      "datetime",
      "2020-01-02T12:00:00.000Z",
    );
    await pool.query(
      "UPDATE title_availability SET availability=$1, fetched_at=now(), refresh_after=now()+interval '1 day' WHERE title_id='movie:987660'",
      [
        {
          link: null,
          providers: {
            rent: [
              { provider_id: 8, provider_name: "Netflix", logo_path: null },
            ],
            buy: [
              { provider_id: 350, provider_name: "Apple TV", logo_path: null },
            ],
          },
        },
      ],
    );
    await page.reload();
    await expect(
      availability.getByText(
        "No subscription or free options are listed for the US.",
      ),
    ).toBeVisible();
    await expect(availability.getByRole("group")).toHaveCount(0);
    await pool.query(
      "UPDATE title_availability SET availability=$1 WHERE title_id='movie:987660'",
      [
        {
          link: null,
          providers: {
            ads: [
              {
                provider_id: 2243,
                provider_name: "Apple TV Amazon Channel",
                logo_path: null,
              },
            ],
          },
        },
      ],
    );
    await page.reload();
    await expect(availability.getByRole("heading", { level: 3 })).toHaveText([
      "Free",
    ]);
    await expect(availability.getByRole("listitem")).toHaveText(["Apple TV"]);
    // Exercise the real HTTP failure on an older successful empty result too.
    await pool.query(
      "UPDATE title_availability SET availability=$1, fetched_at='2020-01-02T12:00:00Z', refresh_after=now()-interval '1 second' WHERE title_id='movie:987660'",
      [
        {
          link: null,
          providers: {
            rent: [
              { provider_id: 8, provider_name: "Netflix", logo_path: null },
            ],
            buy: [
              { provider_id: 350, provider_name: "Apple TV", logo_path: null },
            ],
          },
        },
      ],
    );
    await page.reload();
    await expect(
      availability.getByText("Could not refresh viewing options."),
    ).toBeVisible();
    await expect(
      availability.getByText(
        "No subscription or free options were listed when last checked.",
      ),
    ).toBeVisible();
    await expect(availability.getByText(/^Last checked /)).toBeVisible();
    await expect(
      availability.getByText("Harbor Stream", { exact: true }),
    ).toHaveCount(0);
  } finally {
    await page.request.delete(
      `${browserConfig.catalogURL}/availability-failure`,
    );
    await pool.end();
  }
  await page.goto("/");
  await expect(availability).toHaveCount(0);
  await page.context().close();
});

// A title page's poster plays its trailer
// (docs/interface-design.md#poster-plays-the-trailer--2026-12-26).
const poster = (page: Page) => page.locator(".title-hero .poster");
const play = (page: Page) =>
  page.getByRole("button", { name: "Play trailer", exact: true });
const close = (page: Page) =>
  page.getByRole("button", { name: "Close trailer", exact: true });
const player = (page: Page) => page.locator("iframe");
const youtubeLink = (page: Page) =>
  page.getByRole("link", { name: "Watch on YouTube", exact: true });
const fallback = (page: Page) =>
  page.getByText("If the trailer cannot play here, watch it on YouTube.");
const box = async (locator: Locator) => (await locator.boundingBox())!;
const pageWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth);

// Answers YouTube's player with a page of the test's own, and records the
// referrer each load of it sends.
async function servePlayer(page: Page) {
  const referrers: string[] = [];
  await page.route("https://www.youtube.com/embed/**", async (route) => {
    referrers.push((await route.request().allHeaders()).referer);
    await route.fulfill({
      contentType: "text/html",
      body: "Trailer player fixture",
    });
  });
  return referrers;
}

test("title trailers load YouTube only after the poster is pressed, send an origin referrer, stay open through refreshes, and omit unavailable players", async ({
  member,
}) => {
  const page = await member("trailerviewer");
  const youtube: string[] = [];
  page.on("request", (request) => {
    const host = new URL(request.url()).hostname;
    if (/(^|\.)(youtube|youtube-nocookie|ytimg|googlevideo)\.com$/.test(host))
      youtube.push(request.url());
  });
  const embeds = await servePlayer(page);
  // Each background refresh renders the whole title page.
  await renderRefreshes(page);
  const backgroundRefresh = () =>
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/screenr/screen?") &&
        response.status() === 200,
    );
  const response = await page.goto("/titles/movie/987654");
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  // Without artwork, the title's initial is the button.
  await expect(play(page)).toBeEnabled();
  await expect(play(page)).toHaveText("T");
  await expect(play(page).locator("img")).toHaveCount(0);
  await expect(play(page).locator(".play-badge")).toBeVisible();
  await expect(page.getByRole("region", { name: "Trailer" })).toHaveCount(0);
  await expect(player(page)).toHaveCount(0);
  await expect(youtubeLink(page)).toHaveCount(0);
  await expect(fallback(page)).toHaveCount(0);
  await backgroundRefresh();
  expect(youtube).toEqual([]);
  await play(page).focus();
  await page.keyboard.press("Enter");
  await expect(player(page)).toBeFocused();
  await expect(player(page)).toHaveAttribute(
    "title",
    "The Lantern Room trailer: Official trailer",
  );
  await expect(player(page)).toHaveAttribute(
    "src",
    "https://www.youtube.com/embed/Abcdef_1234?autoplay=1&playsinline=1",
  );
  await expect(player(page)).toHaveAttribute(
    "allow",
    "autoplay; encrypted-media; fullscreen; picture-in-picture",
  );
  // The page's Permissions-Policy must leave these features to the player.
  const delegated = [
    "autoplay",
    "encrypted-media",
    "fullscreen",
    "picture-in-picture",
  ];
  expect(
    await player(page).evaluate(
      (
        frame: HTMLIFrameElement & {
          featurePolicy?: { allowsFeature(feature: string): boolean };
        },
        features,
      ) =>
        features.filter((feature) =>
          frame.featurePolicy?.allowsFeature(feature),
        ),
      delegated,
    ),
  ).toEqual(delegated);
  await expect(play(page)).toHaveCount(0);
  await expect(close(page)).toBeVisible();
  await expect(youtubeLink(page)).toHaveAttribute(
    "href",
    "https://www.youtube.com/watch?v=Abcdef_1234",
  );
  await expect(fallback(page)).toBeVisible();
  await expect.poll(() => embeds).toEqual([`${browserConfig.baseURL}/`]);
  expect(youtube).toEqual([
    "https://www.youtube.com/embed/Abcdef_1234?autoplay=1&playsinline=1",
  ]);
  await backgroundRefresh();
  // Background refresh must keep the player open without reloading playback.
  await expect(player(page)).toBeVisible();
  expect(embeds).toHaveLength(1);
  // A failed trailer, an unsupported one, and none each leave a plain poster.
  for (const path of ["/movie/987663", "/movie/987656", "/tv/987657"]) {
    await page.goto(`/titles${path}`);
    await expect(
      page.getByRole("heading", { name: "The Lantern Room", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start a conversation" }),
    ).toBeEnabled();
    await expect(poster(page)).toHaveText("T");
    await expect(page.locator("button.poster, .play-badge")).toHaveCount(0);
    await expect(play(page)).toHaveCount(0);
    await expect(player(page)).toHaveCount(0);
    await expect(youtubeLink(page)).toHaveCount(0);
  }
  await page.context().close();
});

test("pressing a title page's poster by mouse, touch, or keyboard opens the trailer above the tiles, and pressing it again closes it", async ({
  member,
}) => {
  const page = await member("posterplayer", { hasTouch: true });
  const embeds = await servePlayer(page);
  // Artwork that is light at the left and dark at the right.
  await page.route("**/_next/image?**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#fff"/><rect x="270" width="72" height="513" fill="#000"/></svg>',
    }),
  );
  await storeTitle("movie:996750", "Harbor on Film", null);
  await storeTrailer("movie:996750");
  await db.query("UPDATE title SET poster_path='/harbor.jpg' WHERE id=$1", [
    "movie:996750",
  ]);
  const press = {
    mouse: (button: Locator) => button.click(),
    touch: (button: Locator) => button.tap(),
    keyboard: async (button: Locator) => {
      await button.focus();
      await page.keyboard.press("Enter");
    },
  };
  const tiles = page.locator(".title-hero .action-tiles");
  let opened = 0;
  for (const [width, by] of [
    [1366, "mouse"],
    [390, "touch"],
    [320, "keyboard"],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/titles/movie/996750");
    await expect(play(page)).toBeEnabled();
    await expect(play(page).locator("img")).toBeVisible();
    const button = await box(play(page));
    const tilesBefore = await box(tiles);
    // The badge sits whole in the poster's lower corner.
    const badge = await box(play(page).locator(".play-badge"));
    expect(badge.x).toBeGreaterThan(button.x + button.width / 2);
    expect(badge.x + badge.width).toBeLessThan(button.x + button.width);
    expect(badge.y).toBeGreaterThan(button.y + button.height / 2);
    expect(badge.y + badge.height).toBeLessThan(button.y + button.height);
    const icon = await play(page).locator("svg").innerHTML();
    const shoot = async (state: string) => {
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expectThemedPage(page, `trailer ${state} ${colorScheme}`);
        await page.screenshot({
          path: `.cache/title-trailer-${state}-${colorScheme}-${width}.png`,
        });
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    await shoot("closed");

    await press[by](play(page));
    await expect(player(page)).toBeFocused();
    await expect.poll(() => embeds.length).toBe(++opened);
    // The poster stays where it was, with stop in place of play.
    expect((await box(close(page))).width).toBe(button.width);
    expect(await close(page).locator("svg").innerHTML()).not.toBe(icon);
    // The player spans a phone's page beneath the poster and status. On a wide
    // page, it spans the column beside the poster.
    const placed = async () => {
      const frame = await box(player(page));
      const art = await box(poster(page));
      const heading = await box(page.locator(".title-heading"));
      const status = await box(statusButton(page));
      const link = await box(youtubeLink(page));
      const hero = await box(page.locator(".title-hero"));
      expect(frame.y).toBeGreaterThanOrEqual(status.y + status.height);
      if (width === 1366) {
        expect(frame.x).toBe(heading.x);
        expect(frame.y).toBeLessThan(art.y + art.height);
      } else {
        expect(frame.x).toBe(art.x);
        expect(frame.y).toBeGreaterThanOrEqual(art.y + art.height);
      }
      expect(
        Math.abs(frame.x + frame.width - (hero.x + hero.width)),
      ).toBeLessThan(1);
      expect(frame.height).toBeGreaterThanOrEqual(200);
      expect(link.y).toBeGreaterThanOrEqual(frame.y + frame.height);
      expect((await box(tiles)).y).toBeGreaterThan(link.y + link.height);
      expect(await pageWidth(page)).toBe(width);
    };
    await placed();
    await expectTextContrast(youtubeLink(page));
    await expectTextContrast(fallback(page));
    await shoot("open");

    await press[by](close(page));
    await expect(player(page)).toHaveCount(0);
    await expect(youtubeLink(page)).toHaveCount(0);
    await expect(fallback(page)).toHaveCount(0);
    await expect(play(page)).toBeFocused();
    expect((await box(tiles)).y).toBe(tilesBefore.y);

    // Pressing it once more plays again. Larger text widens nothing past the
    // page.
    await press[by](play(page));
    await expect.poll(() => embeds.length).toBe(++opened);
    await doubleText(page.locator(".title-hero"));
    await placed();
    await page.locator(".title-hero").screenshot({
      path: `.cache/title-trailer-open-200-${width}.png`,
    });
  }
  await page.context().close();
});

test("the open watch status menu closes when the viewer moves into the trailer by mouse, touch, or keyboard", async ({
  member,
}) => {
  const page = await member("trailermenu", { hasTouch: true });
  await servePlayer(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/titles/movie/987654");
  await play(page).click();
  await expect(player(page)).toBeFocused();
  const menu = page.getByRole("menu", { name: "Watch status", exact: true });
  // The menu covers the player's right side.
  const position = { x: 40, y: 100 };
  for (const move of [
    () => player(page).click({ position }),
    () => player(page).tap({ position }),
    () => page.keyboard.press("Tab"),
  ]) {
    await statusButton(page).click();
    await expect(menu.getByRole("menuitemradio").first()).toBeFocused();
    await move();
    await expect(player(page)).toBeFocused();
    await expect(menu).toHaveCount(0);
  }
  await page.context().close();
});

test("a failed read, which hides the title, closes its trailer for good", async ({
  member,
}) => {
  const page = await member("trailerfailure");
  const embeds = await servePlayer(page);
  await openWithoutPolling(page, "/titles/movie/987654");
  await play(page).click();
  await expect(player(page)).toBeFocused();
  await failOneRead(page);
  await expect(poster(page)).toHaveCount(0);
  await expect(player(page)).toHaveCount(0);
  await readAgain(page);
  await expect(play(page)).toBeVisible();
  await expect(player(page)).toHaveCount(0);
  expect(embeds).toHaveLength(1);
  await page.context().close();
});
