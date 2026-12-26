import {
  expect,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import type { CreditedPerson } from "../../src/shared";
import { expectTextContrast, expectThemedPage } from "./contrast";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { storeTitle } from "./stored-titles";
import { doubleText } from "./text-size";

// The cast and crew row on title pages
// (docs/cast-and-crew.md#cast-and-crew-row-implementation): people's round
// photos, names, and roles in one row that scrolls sideways, after the trailer
// and before Start a conversation.
const widths = [1366, 390, 320];

const person = (
  id: number,
  name: string,
  role: string | null,
  photoPath: string | null = `/person-${id}.jpg`,
): CreditedPerson => ({ id, name, role, photoPath });
const moviePeople = [
  person(701, "Dee Director", "Director, Mr. Skip"),
  person(702, "Cam Codirector", "Director"),
  person(703, "Ana Marlowe", "Captain Ines Calder"),
  person(704, "Élodie Nophoto", "Mara", null),
  person(705, "Theo Norole", null),
  person(706, "Sol Voices", "Gull / Buoy / Fog Horn / Lighthouse (voice)"),
  ...Array.from({ length: 4 }, (_, index) =>
    person(707 + index, `Actor ${index + 1}`, `Part ${index + 1}`),
  ),
  // Long surnames, which widen their columns, past the row's first edge.
  person(711, "Ana Schwarzenberg", "The Harbormaster"),
  person(712, "Bartholomewina Featherstonehaughington", "The Pilot"),
  person(713, "Actor 5", "Part 5"),
];
const showPeople = [
  person(721, "Kit Creator", "Creator"),
  person(722, "Lou Creator", "Creator"),
  person(723, "Star Lead", "Detective Rowan"),
];
// What a link reads as: the person's name, then their role when they have one.
const reads = ({ name, role }: CreditedPerson) =>
  role ? `${name} ${role}` : name;

// A title with current details and the people they credit, and with a current
// trailer when it has one, so its page reads none of them from the catalog.
async function storePeople(
  id: string,
  name: string,
  people: CreditedPerson[],
  trailer = false,
) {
  await storeTitle(id, name, null);
  await db.query("UPDATE title SET credits=$2 WHERE id=$1", [
    id,
    JSON.stringify(people),
  ]);
  await db.query(
    `INSERT INTO title_trailer(title_id,trailer,expires_at)
    VALUES($1,$2,now()+interval '1 day')
    ON CONFLICT(title_id) DO UPDATE SET trailer=excluded.trailer,expires_at=excluded.expires_at`,
    [id, trailer ? { key: "Abcdef_1234", name: "Official trailer" } : null],
  );
}

// Answers each photo with a picture instead of asking TMDB for it, and
// records what the page asked for.
async function servePhotos(page: Page) {
  const asked: URL[] = [];
  await page.route("**/_next/image?**", (route) => {
    asked.push(new URL(route.request().url()));
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="421" height="632"><rect width="421" height="632" fill="#7a5c43"/><circle cx="210" cy="230" r="130" fill="#e0b895"/></svg>',
    });
  });
  return asked;
}

const row = (page: Page) =>
  page.getByRole("list", { name: "Cast and crew", exact: true });
const box = async (locator: Locator) => (await locator.boundingBox())!;
const scrolled = (list: Locator) =>
  list.evaluate((element) => element.scrollLeft);

async function expectNoPageScroll(page: Page, width: number) {
  expect(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.scrollX,
    ]),
  ).toEqual([width, 0]);
}
// How much of a person's width the row shows, from 0 to 1.
const shown = (link: Locator) =>
  link.evaluate((element) => {
    const { left, right, width } = element.getBoundingClientRect();
    const list = element.closest("ul")!.getBoundingClientRect();
    return (
      Math.max(0, Math.min(right, list.right) - Math.max(left, list.left)) /
      width
    );
  });
// How many lines the last word of an element's text takes, more than one when
// it breaks.
const lastWordLines = (locator: Locator) =>
  locator.evaluate((element) => {
    const text = element.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, text.data.lastIndexOf(" ") + 1);
    range.setEnd(text, text.data.length);
    return new Set([...range.getClientRects()].map(({ top }) => top)).size;
  });
// Scrolls the row and waits for that scroll to end, snapping included. On a
// busy machine, one still under way cancels part of the next, which can leave
// it so short that the row snaps back.
async function settle(list: Locator, scroll: () => Promise<unknown>) {
  const scrolling = await list.evaluateHandle((element) => ({
    ended: new Promise<void>((resolve) =>
      element.addEventListener("scrollend", () => resolve(), { once: true }),
    ),
  }));
  await scroll();
  await scrolling.evaluate(({ ended }) => ended);
}
// Moves the row back to its start.
const rewind = (list: Locator) =>
  settle(list, () => list.evaluate((element) => element.scrollTo({ left: 0 })));
// Swipes a finger 120px to the left at a steady speed. Chrome's one-call
// gesture, Input.synthesizeScrollGesture, scrolls on a Mac, but on Linux, as in
// CI, its touches reach the page without ever scrolling it. The times are set,
// since Chrome reads the speed at the lift from them, and those of a busy
// machine can make it fling the row back to its start.
async function swipeLeft(touch: CDPSession, x: number, y: number) {
  const start = Date.now() / 1000;
  const send = (type: "touchStart" | "touchMove" | "touchEnd", step: number) =>
    touch.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: x - step * 10, y }],
      timestamp: start + step * 0.016,
    });
  await send("touchStart", 0);
  for (let step = 1; step <= 12; step++) await send("touchMove", step);
  await send("touchEnd", 13);
}

test("title pages list the directors or creators and then the cast, after the trailer and before Start a conversation", async ({
  page,
  signIn,
}) => {
  const asked = await servePhotos(page);
  const fromTmdb: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname.endsWith("tmdb.org"))
      fromTmdb.push(request.url());
  });
  await signIn(page, "creditspage");
  await storePeople("movie:996740", "Harbor of Many", moviePeople, true);
  await storePeople("tv:996741", "Harbor Nightly", showPeople);
  await storePeople("movie:996742", "Harbor of None", []);

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/titles/movie/996740");
    const links = row(page).getByRole("link");
    await expect(links).toHaveCount(moviePeople.length);
    for (const [index, listed] of moviePeople.entries()) {
      const link = links.nth(index);
      await expect(link).toHaveAccessibleName(reads(listed));
      await expect(link).toHaveAttribute(
        "href",
        `https://www.themoviedb.org/person/${listed.id}`,
      );
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await expect(link.getByRole("img")).toHaveCount(0);
    }
    // A photo is round, and an initial stands in for a missing one.
    const photos = row(page).locator(".credit-photo");
    await expect(photos.nth(3)).toHaveText("É");
    await expect(photos.nth(3).locator("img")).toHaveCount(0);
    for (const index of [0, 3]) {
      const { width: wide, height } = await box(photos.nth(index));
      expect(Math.abs(wide - height)).toBeLessThan(0.5);
      await expect(photos.nth(index)).toHaveCSS("border-radius", "50%");
    }

    const trailer = await box(page.getByRole("region", { name: "Trailer" }));
    const heading = await box(
      page.getByRole("heading", { name: "Cast and crew", level: 2 }),
    );
    const list = await box(row(page));
    const conversation = await box(
      page.getByRole("button", { name: "Start a conversation" }),
    );
    expect(heading.y).toBeGreaterThan(trailer.y + trailer.height);
    expect(list.y).toBeGreaterThanOrEqual(heading.y + heading.height);
    expect(conversation.y).toBeGreaterThan(list.y + list.height);
    await expectNoPageScroll(page, width);

    // The edge of the next person shows that the row scrolls.
    const cut = await row(page).evaluate((element) => {
      const edge = element.getBoundingClientRect().right;
      return [...element.children].filter((item) => {
        const { left, right } = item.getBoundingClientRect();
        return left < edge - 8 && right > edge + 8;
      }).length;
    });
    expect(cut).toBe(1);

    // Without a trailer, the row follows Where to watch.
    await page.goto("/titles/tv/996741");
    await expect(row(page).getByRole("link")).toHaveCount(showPeople.length);
    for (const [index, listed] of showPeople.entries())
      await expect(row(page).getByRole("link").nth(index)).toHaveAccessibleName(
        reads(listed),
      );
    await expect(
      page.locator(".title-availability + .title-credits"),
    ).toHaveCount(1);
    await expectNoPageScroll(page, width);
  }

  // Nobody to show leaves no section, and no gap where it would be.
  await page.goto("/titles/movie/996742");
  await expect(
    page.locator(".title-availability + .title-conversation"),
  ).toHaveCount(1);
  await expect(page.getByText("Cast and crew")).toHaveCount(0);

  // Screenr serves the photos, so the browser asks TMDB for none.
  expect(asked.length).toBeGreaterThan(0);
  for (const url of asked)
    expect(url.searchParams.get("url")).toMatch(
      /^https:\/\/image\.tmdb\.org\/t\/p\/h632\/person-7\d\d\.jpg$/,
    );
  expect(fromTmdb).toEqual([]);
});

test("the cast and crew row scrolls sideways by touch, trackpad, and keyboard without moving the page", async ({
  page,
  signIn,
}) => {
  await servePhotos(page);
  await signIn(page, "creditsscroll");
  await storePeople("movie:996743", "Harbor in Motion", moviePeople);
  const list = row(page);
  const links = list.getByRole("link");
  const touch = await page.context().newCDPSession(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/titles/movie/996743");
    await expect(links).toHaveCount(moviePeople.length);
    await list.scrollIntoViewIfNeeded();
    expect(await scrolled(list)).toBe(0);

    const area = await box(list);
    const [x, y] = [width / 2, area.y + 40];
    await page.mouse.move(x, y);
    await settle(list, () => page.mouse.wheel(150, 0));
    expect(await scrolled(list)).toBeGreaterThan(50);
    await expectNoPageScroll(page, width);

    await rewind(list);
    await settle(list, () => swipeLeft(touch, x, y));
    expect(await scrolled(list)).toBeGreaterThan(50);
    await expectNoPageScroll(page, width);

    // Tab brings each person into view, the last one whole, and the arrow
    // keys scroll the row. A browser leaves a link that is already partly in
    // view where it is.
    await rewind(list);
    await links.first().focus();
    await settle(list, () => page.keyboard.press("ArrowRight"));
    expect(await scrolled(list)).toBeGreaterThan(0);
    for (let index = 1; index < moviePeople.length; index++) {
      await page.keyboard.press("Tab");
      await expect(links.nth(index)).toBeFocused();
      await expect.poll(() => shown(links.nth(index))).toBeGreaterThan(0.25);
    }
    await expect.poll(() => shown(links.last())).toBe(1);
    await expectNoPageScroll(page, width);
  }
});

test("names and roles show whole at 200% text size, in readable colors", async ({
  page,
  signIn,
}) => {
  await servePhotos(page);
  await signIn(page, "creditslarge");
  await storePeople("movie:996744", "Harbor Large", moviePeople);
  const list = row(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/titles/movie/996744");
    await expect(list.getByRole("link")).toHaveCount(moviePeople.length);
    await expectTextContrast(list.locator(".credit-name").first());
    await expectTextContrast(list.locator(".credit-role").first());
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectThemedPage(page, `title-credits-${width} ${colorScheme}`);
      await page.locator(".title-credits").screenshot({
        path: `.cache/title-credits-${width}-${colorScheme}.png`,
      });
    }
    await page.emulateMedia({ colorScheme: "light" });

    // A long surname widens its column instead of breaking.
    const longName = list.getByText("Ana Schwarzenberg", { exact: true });
    expect(await lastWordLines(longName)).toBe(1);

    const section = page.locator(".title-credits");
    const before = await box(list.locator(".credit-photo").first());
    await doubleText(section);
    expect(await lastWordLines(longName)).toBe(1);
    const after = await box(list.locator(".credit-photo").first());
    expect(after.width).toBeCloseTo(before.width * 2, 0);
    // Each person is whole within the row's height, and none is as wide as
    // the page.
    for (const item of await list.getByRole("listitem").all()) {
      const cut = await item.evaluate((root) =>
        [
          root,
          ...root.querySelectorAll<HTMLElement>(".credit-name,.credit-role"),
        ]
          .filter(
            (element) =>
              element.scrollWidth > element.clientWidth + 1 ||
              element.scrollHeight > element.clientHeight + 1,
          )
          .map((element) => element.outerHTML),
      );
      expect(cut).toEqual([]);
      expect((await box(item)).width).toBeLessThan(width);
    }
    expect(
      await list.evaluate(
        (element) => element.scrollHeight <= element.clientHeight,
      ),
    ).toBe(true);
    await expectNoPageScroll(page, width);
    await section.screenshot({
      path: `.cache/title-credits-200-${width}.png`,
    });
  }
});
