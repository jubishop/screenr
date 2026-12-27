import { expect, type Locator, type Page } from "@playwright/test";
import { browserConfig } from "../../scripts/browser-config";
import { agentRecommends } from "./agent-recommendations";
import { expectTextContrast, expectThemedPage } from "./contrast";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import {
  failOneRead,
  openWithoutPolling,
  readAgain,
  refreshOnReturn,
} from "./refresh-helpers";
import { storeTitle, storeTrailer } from "./stored-titles";
import { doubleText, expectWhole } from "./text-size";
import {
  fallback,
  player,
  servePlayer,
  servePosters,
  youtubeLink,
  youtubeRequests,
} from "./trailer-player";

// A waiting For you card's poster plays its title's trailer over the list
// (docs/for-you.md#the-poster-plays-the-trailer--2026-12-26).
// tests/app/title-trailer.test.ts covers where its trailer comes from.

const [harbor, ferry, tide] = [
  "Harbor in Winter",
  "The Ferry Clock",
  "A Quiet Tide",
];
const path = "/search?tab=for-you";

// Recommends three titles to the member, whose TMDB IDs start at `first`, and
// returns their IDs. The first has artwork, the second doesn't, and the third
// has no trailer.
async function recommendTitles(member: string, first: number) {
  const ids = [`movie:${first}`, `tv:${first + 1}`, `movie:${first + 2}`];
  for (const [index, name] of [harbor, ferry, tide].entries())
    await storeTitle(ids[index], name, null);
  await db.query("UPDATE title SET poster_path='/harbor.jpg' WHERE id=$1", [
    ids[0],
  ]);
  await storeTrailer(ids[0]);
  await storeTrailer(ids[1], { key: "Ferry_12345", name: "Teaser" });
  await storeTrailer(ids[2], null);
  await agentRecommends(member, ...ids.map((title) => ({ title })));
  return ids;
}

test.use({ hasTouch: true });

const card = (page: Page, name: string) =>
  page.locator(".title-card").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
const play = (page: Page, name: string) =>
  page.getByRole("button", { name: `Play trailer for ${name}`, exact: true });
const dialog = (page: Page, name: string) =>
  page.getByRole("dialog", { name: `${name} trailer`, exact: true });
const box = async (locator: Locator) => (await locator.boundingBox())!;

test("pressing a waiting card's poster plays its trailer over the list, and closing it returns to the card", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "foryoutrailers");
  const [, ferryId, tideId] = await recommendTitles(viewer, 996761);
  const youtube = youtubeRequests(page);
  const embeds = await servePlayer(page);
  await servePosters(page);

  let opened = 0;
  for (const [width, height, by] of [
    [1280, 720, "mouse"],
    [390, 844, "touch"],
    [320, 640, "keyboard"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(path);
    // Without artwork, the title's initial is the button.
    const poster = play(page, ferry);
    await expect(poster).toBeEnabled();
    await expect(poster).toHaveText("T");
    await expect(play(page, harbor).locator("img")).toBeVisible();
    // The badge sits whole in the lower corner of a poster that is as large,
    // and in the same place, as one without a trailer.
    const plain = await box(card(page, tide).locator(".poster"));
    for (const name of [harbor, ferry]) {
      const button = await box(play(page, name));
      expect([button.x, button.width, button.height]).toEqual([
        plain.x,
        plain.width,
        plain.height,
      ]);
      const badge = await box(play(page, name).locator(".play-badge"));
      expect(badge.x).toBeGreaterThan(button.x + button.width / 3);
      expect(badge.x + badge.width).toBeLessThan(button.x + button.width);
      expect(badge.y).toBeGreaterThan(button.y + button.height / 2);
      expect(badge.y + badge.height).toBeLessThan(button.y + button.height);
    }
    expect(youtube).toHaveLength(opened);
    const shoot = async (state: string) => {
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expectThemedPage(page, `For you trailer ${state} ${colorScheme}`);
        await page.screenshot({
          path: `.cache/for-you-trailer-${state}-${colorScheme}-${width}.png`,
        });
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    await shoot("closed");

    await poster.scrollIntoViewIfNeeded();
    const place = await page.evaluate(() => window.scrollY);
    if (by === "mouse") await poster.click();
    else if (by === "touch") await poster.tap();
    else {
      await poster.focus();
      await page.keyboard.press("Enter");
    }
    const open = dialog(page, ferry);
    const close = open.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeFocused();
    await expect(player(page)).toHaveAttribute(
      "title",
      "The Ferry Clock trailer: Teaser",
    );
    await expect(player(page)).toHaveAttribute(
      "allow",
      "autoplay; encrypted-media; fullscreen; picture-in-picture",
    );
    await expect(youtubeLink(page)).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=Ferry_12345",
    );
    opened++;
    await expect
      .poll(() => embeds)
      .toEqual(Array(opened).fill(`${browserConfig.baseURL}/`));
    expect(youtube).toEqual(
      Array(opened).fill(
        "https://www.youtube.com/embed/Ferry_12345?autoplay=1&playsinline=1",
      ),
    );
    await expectTextContrast(youtubeLink(page));
    await expectTextContrast(fallback(page));
    // The player spans a phone. A wide window's height limits it, less what
    // Close and the text beneath it take. YouTube's least height is 200px.
    const whole = await box(open);
    const frame = await box(player(page));
    if (width === 1280) expect(whole.height).toBeGreaterThan(height * 0.9);
    else expect(frame.width).toBe(width);
    expect(frame.height).toBeCloseTo(Math.max(200, (frame.width * 9) / 16), 0);
    expect(whole.y).toBeGreaterThanOrEqual(0);
    await expectWhole(page, open, width);
    await shoot("open");
    if (width !== 1280) {
      await doubleText(open);
      await expectWhole(page, open, width);
      await page.screenshot({
        path: `.cache/for-you-trailer-open-200-${width}.png`,
      });
    }

    if (by === "mouse") await close.click();
    else if (by === "touch") await close.tap();
    else await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await expect(player(page)).toHaveCount(0);
    await expect(poster).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(place);
  }

  // The rest of the card still opens the title page, and so does the whole
  // of one without a trailer, whose poster has no badge.
  const plain = card(page, tide).locator(".poster");
  await expect(card(page, tide).locator(".play-badge")).toHaveCount(0);
  for (const [part, id] of [
    [card(page, ferry).getByRole("heading", { name: ferry }), ferryId],
    [card(page, ferry).locator(".search-result > .icon"), ferryId],
    [plain, tideId],
  ] as const) {
    await part.click();
    await expect(page).toHaveURL(
      new RegExp(`/titles/${id.replace(":", "/")}\\?from=for_you$`),
    );
    await page.goBack();
    await expect(plain).toBeVisible();
  }
  expect(youtube).toHaveLength(opened);
});

test("the list's refreshes neither close nor reload an open trailer, even one that fails or takes its card", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "foryouplaying");
  const [harborId] = await recommendTitles(viewer, 996771);
  // Nothing is new, so the tab doesn't report itself opened and read again.
  await db.query(
    "INSERT INTO recommendations_opened(user_id,opened_at) VALUES($1,now())",
    [viewer],
  );
  const embeds = await servePlayer(page);
  await servePosters(page);
  await openWithoutPolling(page, path);
  await play(page, harbor).click();
  await expect(dialog(page, harbor)).toBeVisible();
  await expect.poll(() => embeds.length).toBe(1);

  // Another day's details bring another trailer.
  await storeTrailer(harborId, { key: "Harbor_1234", name: "Another" });
  await refreshOnReturn(page);
  await failOneRead(page);
  await expect(dialog(page, harbor)).toBeVisible();
  await readAgain(page);
  // The agent withdraws it.
  await db.query(
    "UPDATE recommendation SET state='withdrawn',ended_at=now() WHERE user_id=$1 AND title_id=$2",
    [viewer, harborId],
  );
  await refreshOnReturn(page);
  await expect(card(page, harbor)).toHaveCount(0);
  await expect(dialog(page, harbor)).toBeVisible();
  await expect(player(page)).toHaveAttribute("src", /\/Abcdef_1234\?/);
  expect(embeds).toHaveLength(1);

  // With its card gone, focus moves on to the nearest.
  await dialog(page, harbor).getByRole("button", { name: "Close" }).click();
  await expect(player(page)).toHaveCount(0);
  await expect(
    card(page, ferry).getByRole("link", { name: /^The Ferry Clock/ }),
  ).toBeFocused();
});
