import { expect, type Locator, type Page } from "@playwright/test";
import { agentRecommends } from "./agent-recommendations";
import { retryBusyWrites } from "./busy-writes";
import { db } from "./database-fixture";
import { chooseEntryAction } from "./entry-menu";
import { friend, person } from "./member-fixture";
import { test } from "./monitored-test";
import { storeTitle } from "./stored-titles";
import { doubleText } from "./text-size";

const { updateTitleActivity } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);

// What a For you or Friends recommend card holds below its link starts where
// the title's name does, whether that is beside the poster or, where larger
// text needs the room, beneath it (src/components/title-card.tsx).

// The long word has room beside the poster at 390px and not at 320px, at the
// usual text size.
const titles = [
  ["movie:995101", "The Lantern Room"],
  ["movie:995102", "Supercalifragilistic Shores"],
  ["movie:995103", "The Quiet Pier"],
] as const;
const long = titles[1][1];

const cards = (page: Page) => page.locator(".title-card");

// Where each card's text sits, and which of the parts below its link start
// anywhere else, once the page has settled.
async function expectAligned(page: Page, beneath: string[], label: string) {
  await expect
    .poll(
      () =>
        cards(page).evaluateAll((all) =>
          all.map((card) => {
            const name = card.querySelector("h2, h3")!;
            const { left, top } = name.getBoundingClientRect();
            const poster = card
              .querySelector(".poster")!
              .getBoundingClientRect();
            const parts = [
              ...card.querySelectorAll<HTMLElement>(".title-card-extra > *"),
            ].filter(
              (part) =>
                part.getClientRects().length && !part.matches(".review-form"),
            );
            return {
              name: name.textContent,
              text: top >= poster.bottom ? "beneath" : "beside",
              astray: parts
                .map((part) => part.getBoundingClientRect().left - left)
                .filter((distance) => Math.abs(distance) >= 0.5),
            };
          }),
        ),
      { message: label, timeout: 10_000 },
    )
    .toEqual(
      (await cards(page).getByRole("heading").allTextContents()).map(
        (name) => ({
          name,
          text: beneath.includes(name) ? "beneath" : "beside",
          astray: [],
        }),
      ),
    );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    label,
  ).toBe(page.viewportSize()!.width);
}

// An open review form spans its whole card.
async function expectSpanned(card: Locator, label: string) {
  await expect
    .poll(
      () =>
        card.evaluate((card) => {
          const whole = card.getBoundingClientRect();
          const form = card
            .querySelector(".review-form")!
            .getBoundingClientRect();
          return [form.left - whole.left, form.right - whole.right];
        }),
      { message: label, timeout: 10_000 },
    )
    .toEqual([0, 0]);
}

test("what a recommended title's card holds below its link lines up with its name at every text size", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "cardtext");
  const maya = await person("cardtextmaya", "Maya Chen");
  await friend(viewer, maya);
  for (const [id, name] of titles) {
    await storeTitle(id, name, null, { average: 7.3, count: 900 });
    await updateTitleActivity(maya, id, "recommended", true);
  }
  const reason = "Slow and eerie, with a lighthouse you won't forget.";
  await agentRecommends(
    viewer,
    { title: titles[0][0], reason },
    { title: titles[1][0], reason },
  );
  await db.query(
    `INSERT INTO recommendation(user_id,title_id,source,state,reason,note,created_at,ended_at)
    VALUES($1,$2,'agent','dismissed',$3,'Maybe next year.',now()-interval '1 day',now())`,
    [viewer, titles[2][0], reason],
  );
  const names = titles.map(([, name]) => name);

  for (const tab of ["for-you", "friends-recommend"]) {
    for (const width of [1280, 390, 320]) {
      const at = `${tab} at ${width}px`;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/search?tab=${tab}`);
      const phone = width < 1280;
      const reviewed = cards(page).first();
      if (tab === "for-you") {
        await page
          .getByRole("button", { name: "Past recommendations (1)" })
          .click();
        await expect(cards(page)).toHaveCount(titles.length);
        await chooseEntryAction(reviewed, "Rate or review");
      }
      await expect(cards(page)).toHaveCount(titles.length);

      await expectAligned(page, width === 320 ? [long] : [], at);
      if (tab === "for-you" && phone) await expectSpanned(reviewed, at);

      await doubleText(page.locator("main"));
      await expectAligned(page, phone ? names : [], `${at}, 200% text`);
      if (tab === "for-you" && phone)
        await expectSpanned(reviewed, `${at}, 200% text`);
      await page.screenshot({
        path: `.cache/title-card-200-${tab}-${width}.png`,
        fullPage: true,
      });
    }
  }
});
