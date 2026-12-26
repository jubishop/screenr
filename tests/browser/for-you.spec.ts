import { expect, type Locator, type Page } from "@playwright/test";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { chooseStatus } from "./watch-status";
import { apiWrite, retryBusyRequest, retryBusyWrites } from "./busy-writes";
import { agentRecommends } from "./agent-recommendations";
import { openWithoutPolling } from "./refresh-helpers";
import { failAction } from "./action-errors";
import { friend, person } from "./member-fixture";
import {
  chooseEntryAction,
  entryMenu,
  entryMenuButton,
  entryMenuItem,
  expectEntryActions,
} from "./entry-menu";

const { updateTopTen } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);
const { saveReview } = retryBusyWrites(
  await import("../../src/server/reviews"),
);

// The For you tab (docs/interface-design.md#the-for-you-tab).
// tests/app/for-you.test.ts covers its order, count, filters, and paging.

const titles = [
  ["movie:987654", "The Lantern Room"],
  ["tv:998001", "The Harbor Signal"],
  ["movie:987671", "The Quiet Pier"],
] as const;
async function storeTitles() {
  for (const [id, name] of titles) {
    const [kind, number] = id.split(":");
    await db.query(
      `INSERT INTO title(id,kind,tmdb_id,name,overview,release_date)
      VALUES($1,$2,$3,$4,'A fictional coastal story.','2025-06-12') ON CONFLICT DO NOTHING`,
      [id, kind, number, name],
    );
  }
}
const refresh = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const tabs = (page: Page) =>
  page.getByRole("navigation", { name: "Find a title lists" });
const card = (page: Page, name: string) =>
  page.locator(".title-card").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
const status = (card: Locator) =>
  card.locator('.for-you-actions button[aria-haspopup="menu"]');
const dismissButton = (card: Locator) =>
  card.getByRole("button", { name: "Dismiss", exact: true });
// Chooses a status from a card's menu.
async function choose(card: Locator, name: string) {
  await status(card).click();
  await card.getByRole("menuitemradio", { name, exact: true }).click();
}

test("a member meets the tab, then answers, notes, and dismisses their agent's recommendations on a phone", async ({
  page,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const viewer = await signIn(page, "foryouviewer");
  await page.goto("/search");
  const tab = tabs(page).getByRole("link", { name: "For you" });
  await expect(tab).toHaveText("For you");
  await tab.click();
  await expect(page).toHaveURL(/\/search\?tab=for-you$/);

  // Until the first recommendation, the tab says how to get one.
  await expect(
    page.getByRole("heading", { name: "Recommendations from your AI agent" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Copy prompt" }).click();
  await expect(page.getByText("Prompt copied.", { exact: true })).toBeVisible();
  const prompt = `Read ${new URL(page.url()).origin}/docs/recommendations and set up Screenr recommendations for me.`;
  await expect(page.getByText(prompt, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    prompt,
  );
  await expect(
    page.getByRole("link", { name: "Read the guide" }),
  ).toHaveAttribute("href", "/docs/recommendations");
  await page.screenshot({ path: ".cache/for-you-empty-390.png" });
  await page.getByRole("link", { name: "API key", exact: true }).click();
  await expect(page).toHaveURL(/\/account#api-key-heading$/);
  await expect(
    page
      .getByRole("region", { name: "API key" })
      .getByRole("link", { name: "Recommendations guide" }),
  ).toHaveAttribute("href", "/docs/recommendations");

  await storeTitles();
  await agentRecommends(
    viewer,
    { title: "movie:987654", reason: "Slow and eerie,\nlike Night Crossing." },
    { title: "tv:998001" },
    { title: "movie:987671", reason: "Maya gave it five stars." },
  );
  await page.goto("/search");
  await expect(tab).toHaveAccessibleName("For you, 3 new");
  // The three labels and the count fit a phone on one line, even with the
  // count in two digits and a wider font than the Mac's.
  await tab.locator(".tab-count").evaluate((count) => {
    count.textContent = "50";
  });
  for (const font of ["", "Arial"])
    for (const width of [390, 384, 375, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate((font) => {
        document.body.style.fontFamily = font;
      }, font);
      const boxes = await Promise.all(
        (await tabs(page).getByRole("link").all()).map((link) =>
          link.boundingBox(),
        ),
      );
      expect(boxes).toHaveLength(3);
      for (const box of boxes) {
        expect(box!.y, `${font} at ${width}px`).toBe(boxes[0]!.y);
        expect(box!.height, `${font} at ${width}px`).toBeLessThan(50);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width - 18);
      }
    }
  // Text twice the size wraps the tabs, so none passes the page's edge.
  await tabs(page).evaluate((nav) => {
    nav.style.fontSize = "32px";
  });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const link of await tabs(page).getByRole("link").all()) {
      const box = await link.boundingBox();
      expect(box!.x + box!.width, `at ${width}px`).toBeLessThanOrEqual(
        width - 18,
      );
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search");
  await expect(tab).toHaveAccessibleName("For you, 3 new");

  // Opening the tab clears its count, and the marks stay for this visit.
  await tab.click();
  const list = page.getByRole("region", { name: "For you", exact: true });
  await expect(list.getByRole("heading")).toHaveText(
    titles.map(([, name]) => name),
  );
  await expect(tab).toHaveText("For you");
  await expect(list.getByText("New", { exact: true })).toHaveCount(3);
  const lantern = card(page, "The Lantern Room");
  await expect(lantern.locator(".agent-reason")).toHaveText(
    "Slow and eerie,\nlike Night Crossing.",
    { useInnerText: true },
  );
  await expect(lantern.getByText(/^Added \w{3} \d+, \d{4}$/)).toBeVisible();

  // A status leaves the card in place and shows on it, and Want to watch
  // reports where it was saved.
  await choose(lantern, "Want to watch");
  await expect(status(lantern)).toHaveText("✓ Want to watch");
  expect(
    (
      await db.query(
        "SELECT title_id,surface,friend_recommending FROM want_to_watch_save WHERE user_id=$1",
        [viewer],
      )
    ).rows,
  ).toEqual([
    {
      title_id: "movie:987654",
      surface: "for_you",
      friend_recommending: false,
    },
  ]);

  // So does a note from the card's menu, which the form keeps through a
  // failed save.
  await chooseEntryAction(lantern, "Add a note");
  const note = lantern.getByLabel("Your note", { exact: true });
  await expect(note).toBeFocused();
  await note.fill("Saving it for October.");
  await page.route("**/api/screenr/recommendation-note", (route) =>
    route.fulfill({ status: 503, json: { error: "Screenr is busy." } }),
  );
  await lantern.getByRole("button", { name: "Save note" }).click();
  await expect(lantern.getByText("Screenr is busy.")).toBeVisible();
  await expect(note).toHaveValue("Saving it for October.");
  await page.unroute("**/api/screenr/recommendation-note");
  await lantern.getByRole("button", { name: "Save note" }).click();
  await expect(
    lantern.getByText("Your note: Saving it for October."),
  ).toBeVisible();
  await expect(entryMenuButton(lantern)).toBeFocused();
  await expectEntryActions(lantern, [
    "Recommend",
    "Rate or review",
    "Edit note",
    "Copy link",
  ]);
  await expect(list.getByRole("heading")).toHaveCount(3);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: ".cache/for-you-390.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: ".cache/for-you-1280.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });

  // Dismiss acts at once. While it saves, another press sends nothing, and a
  // failure leaves the card, with its error, to try again.
  const dismiss = dismissButton(lantern);
  const dismissals: unknown[] = [];
  const failed = Promise.withResolvers<void>();
  await page.route("**/api/screenr/dismiss-recommendation", async (route) => {
    dismissals.push(route.request().postDataJSON());
    if (dismissals.length > 1) return route.continue();
    await failed.promise;
    await route.fulfill({ status: 503, json: { error: "Screenr is busy." } });
  });
  await dismiss.click();
  await expect(dismiss).toHaveAttribute("aria-disabled", "true");
  await expect(lantern.getByRole("form")).toHaveCount(0);
  await page.keyboard.press("Enter");
  failed.resolve();
  await expect(lantern.getByText("Screenr is busy.")).toBeVisible();
  await expect(dismiss).toBeFocused();
  await expect(list.getByRole("heading")).toHaveCount(3);
  expect(dismissals).toHaveLength(1);
  await page.screenshot({
    path: ".cache/for-you-dismiss-390.png",
    fullPage: true,
  });

  // Focus moves on to the next card.
  await dismiss.click();
  await expect(list.getByRole("heading")).toHaveText([
    "The Harbor Signal",
    "The Quiet Pier",
  ]);
  await expect(
    list.getByRole("link", { name: /^The Harbor Signal/ }),
  ).toBeFocused();

  // Past recommendations has it, with the reason, status, and note, which
  // the member can still change.
  const toggle = page.getByRole("button", {
    name: "Past recommendations (1)",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  const past = page.getByRole("region", { name: /^Past recommendations/ });
  await expect(past.getByRole("heading", { level: 3 })).toHaveText(
    "The Lantern Room",
  );
  await expect(past).toContainText("like Night Crossing.");
  await expect(past).toContainText("✓ Want to watch");
  await expect(past.getByText(/^Dismissed \w{3} \d+, \d{4}$/)).toBeVisible();
  await expect(
    past.getByText("Your note: Saving it for October."),
  ).toBeVisible();
  await page.screenshot({
    path: ".cache/for-you-past-390.png",
    fullPage: true,
  });
  await chooseEntryAction(past, "Edit note");
  await past.getByRole("button", { name: "Remove note" }).click();
  await past.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(past.getByText("Your note:")).toHaveCount(0);
  await expect(entryMenuButton(past)).toBeFocused();
  await chooseEntryAction(past, "Add a note");
  await past.getByLabel("Your note", { exact: true }).fill("Maybe next year.");
  await past.getByRole("button", { name: "Save note" }).click();
  await expect(past.getByText("Your note: Maybe next year.")).toBeVisible();
  // What the agent reads.
  expect(
    (
      await db.query(
        "SELECT state,note FROM recommendation WHERE user_id=$1 AND title_id='movie:987654'",
        [viewer],
      )
    ).rows,
  ).toEqual([{ state: "dismissed", note: "Maybe next year." }]);

  // Another visit to the tab has no marks. A title page opened from it
  // reports the same surface.
  await tabs(page).getByRole("link", { name: "Suggestions" }).click();
  await tab.click();
  await expect(list.getByRole("heading")).toHaveCount(2);
  await expect(list.getByText("New", { exact: true })).toHaveCount(0);
  await list.getByRole("link", { name: /^The Harbor Signal/ }).click();
  await expect(page).toHaveURL(/\/titles\/tv\/998001\?from=for_you$/);
  await chooseStatus(page, "Want to watch");
  expect(
    (
      await db.query(
        "SELECT surface FROM want_to_watch_save WHERE user_id=$1 AND title_id='tv:998001'",
        [viewer],
      )
    ).rows,
  ).toEqual([{ surface: "for_you" }]);
  // Back restores a copy of the page from before the tab first opened, whose
  // marks stay cleared.
  await page.goBack();
  await expect(list.getByRole("heading")).toHaveCount(2);
  await expect(tab).toHaveText("For you");
  await expect(list.getByText("New", { exact: true })).toHaveCount(0);
});

test("recommendations that arrive while the tab is open leave no count, and no marks after Back", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "foryoulive");
  await storeTitles();
  await page.goto("/search");
  const tab = tabs(page).getByRole("link", { name: "For you" });
  await tab.click();
  await expect(
    page.getByRole("heading", { name: "Recommendations from your AI agent" }),
  ).toBeVisible();

  // The second arrives after the first clears the count, but before the read
  // that follows.
  let late = false;
  await page.route("**/api/screenr/open-recommendations", async (route) => {
    const response = await route.fetch();
    if (!late) {
      late = true;
      await agentRecommends(viewer, { title: "tv:998001" });
    }
    await route.fulfill({ response });
  });
  await agentRecommends(viewer, { title: "movie:987654" });
  await refresh(page);
  const list = page.getByRole("region", { name: "For you", exact: true });
  await expect(list.getByRole("heading")).toHaveCount(2);
  await expect(tab).toHaveText("For you");
  await expect(list.getByText("New", { exact: true })).toHaveCount(2);

  // Back restores a copy of the page from before either arrived.
  await list.getByRole("link", { name: /^The Harbor Signal/ }).click();
  await expect(page).toHaveURL(/\/titles\/tv\/998001\?from=for_you$/);
  await page.goBack();
  await expect(list.getByRole("heading")).toHaveCount(2);
  await expect(list.getByText("New", { exact: true })).toHaveCount(0);
});

test("the tab asks before a top 10 title leaves the list, keeps a note through a failed read, pages past recommendations, and dismisses the last one", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "foryoupast");
  await storeTitles();
  await agentRecommends(viewer, { title: "movie:987654" });
  await updateTopTen(viewer, "movie:987654", "add");
  await db.query(
    `INSERT INTO recommendation(user_id,title_id,source,reason,state,created_at,ended_at)
    SELECT $1,'movie:987671','agent','Reason '||n,'dismissed',now()-interval '40 days',now()-n*interval '1 day'
    FROM generate_series(1,25) n`,
    [viewer],
  );
  await page.goto("/search?tab=for-you");
  const lantern = card(page, "The Lantern Room");
  await expect(
    lantern.getByRole("link", { name: "✓ Recommended" }),
  ).toBeVisible();
  await choose(lantern, "Not interested");
  await expect(
    lantern.getByText(
      "Switch to Not interested? This removes your recommendation, and The Lantern Room leaves your top 10 at #1.",
    ),
  ).toBeVisible();
  await lantern.getByRole("button", { name: "Cancel" }).click();
  await expect(status(lantern)).toBeFocused();
  await expect(status(lantern)).toHaveText("+ Want to watch");
  // Withdrawing its Recommend asks at the menu.
  await chooseEntryAction(lantern, "Recommended");
  await expect(
    lantern.getByText(
      "Remove your recommendation? The Lantern Room also leaves your top 10 at #1.",
    ),
  ).toBeVisible();
  await lantern.getByRole("button", { name: "Cancel" }).click();
  await expect(entryMenuButton(lantern)).toBeFocused();

  // A failed read hides the tab, and the next one brings the note back.
  await chooseEntryAction(lantern, "Add a note");
  const note = lantern.getByLabel("Your note", { exact: true });
  await note.fill("Half a thought");
  await page.route("**/api/screenr/screen?**", (route) =>
    route.fulfill({ status: 503, json: { error: "Screenr is busy." } }),
  );
  await refresh(page);
  await expect(page.getByText("Screenr is busy.")).toBeVisible();
  await expect(note).toBeHidden();
  await page.unroute("**/api/screenr/screen?**");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(note).toHaveValue("Half a thought");

  await page.getByRole("button", { name: "Past recommendations (25)" }).click();
  const past = page.getByRole("region", { name: /^Past recommendations/ });
  const reasons = past.locator(".agent-reason");
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, index) => `Reason ${index + 1}`);
  await expect(reasons).toHaveText(numbered(20));
  await past.getByRole("button", { name: "Show more" }).click();
  await expect(reasons).toHaveText(numbered(25));
  await expect(past.getByRole("button", { name: "Show more" })).toHaveCount(0);
  // Focus moves to the first card that Show more added.
  await expect(past.getByRole("link").nth(20)).toBeFocused();

  // Dismiss drops a note that wasn't saved, and after the last card, focus
  // moves to Past recommendations.
  await expect(note).toHaveValue("Half a thought");
  await dismissButton(lantern).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Nothing waiting." }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Past recommendations (26)" }),
  ).toBeFocused();
  await expect(past.getByRole("heading", { level: 3 }).first()).toHaveText(
    "The Lantern Room",
  );
  await expect(past.getByText("Your note:")).toHaveCount(0);
});

test("a waiting and a past card's menu recommend, review, and link to the title without opening its page", async ({
  page,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const viewer = await signIn(page, "foryoumenu");
  const theo = await person("foryoumenutheo", "Theo Lane");
  await friend(viewer, theo);
  await storeTitles();
  await agentRecommends(
    viewer,
    { title: "movie:987654", reason: "Slow and eerie." },
    { title: "tv:998001" },
  );
  await db.query(
    `INSERT INTO recommendation(user_id,title_id,source,state,created_at,ended_at)
    VALUES($1,'movie:987671','agent','dismissed',now()-interval '1 day',now())`,
    [viewer],
  );
  // The member's own reviews of the second waiting title and the past one.
  const mentioning = (text: string) => ({
    text,
    mentions: [
      {
        type: "member" as const,
        start: text.indexOf("Theo Lane"),
        length: "Theo Lane".length,
        userId: theo,
      },
    ],
  });
  const harborReview = mentioning("Theo Lane was right about this one.");
  const pierReview = mentioning("Better than Theo Lane says.");
  await saveReview(
    viewer,
    "tv:998001",
    4,
    harborReview.text,
    true,
    harborReview.mentions,
  );
  await saveReview(
    viewer,
    "movie:987671",
    null,
    pierReview.text,
    false,
    pierReview.mentions,
  );
  await page.goto("/search?tab=for-you");
  await page.getByRole("button", { name: "Past recommendations (1)" }).click();
  const [lantern, harbor, pier] = titles.map(([, name]) => card(page, name));
  await expect(entryMenuButton(lantern)).toHaveAccessibleName(
    "More actions for The Lantern Room",
  );
  await expect(entryMenuButton(pier)).toHaveAccessibleName(
    "More actions for The Quiet Pier",
  );

  // A press on the button opens the menu alone, which works by keyboard, and
  // Escape closes it.
  const button = entryMenuButton(lantern);
  await button.click();
  await expect(entryMenuItem(lantern, "Recommend")).toBeFocused();
  await expect(entryMenuItem(lantern, "Recommend")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await page.screenshot({ path: ".cache/for-you-menu-390.png" });
  await page.keyboard.press("End");
  await expect(entryMenuItem(lantern, "Copy link")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(entryMenu(lantern)).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(page).toHaveURL(/\/search\?tab=for-you$/);
  await expectEntryActions(pier, [
    "Recommend",
    "Edit your review",
    "Add a note",
    "Copy link",
  ]);
  // A past card has nothing else to press.
  await expect(pier.getByRole("button")).toHaveCount(1);
  // The chevron sits level with the middle of the poster and text, clear of
  // the menu button above it.
  const offCenter = await pier
    .locator(".search-result")
    .evaluate((link: HTMLElement) => {
      const { top, bottom } = link.getBoundingClientRect();
      const { paddingTop, paddingBottom } = getComputedStyle(link);
      const chevron = link
        .querySelector(":scope > .icon")!
        .getBoundingClientRect();
      return (
        (chevron.top + chevron.bottom) / 2 -
        (top + parseFloat(paddingTop) + bottom - parseFloat(paddingBottom)) / 2
      );
    });
  expect(Math.abs(offCenter)).toBeLessThan(1);

  // The status and Dismiss share one row on every phone, whatever the status
  // and in a wider font than the Mac's, and still do once the title is
  // recommended.
  const expectOneRow = async (label: string) => {
    for (const font of ["", "Arial"])
      for (const width of [390, 375, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate((font) => {
          document.body.style.fontFamily = font;
        }, font);
        const [chosen, dismiss] = await Promise.all(
          [status(lantern), dismissButton(lantern)].map(
            async (button) => (await button.boundingBox())!,
          ),
        );
        const name = `${label} in ${font || "the theme's font"} at ${width}px`;
        expect(dismiss.x, name).toBeGreaterThan(chosen.x + chosen.width);
        expect(dismiss.y, name).toBeLessThan(chosen.y + chosen.height);
      }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.body.style.fontFamily = "";
    });
  };
  await expectOneRow("no status");
  for (const name of ["Want to watch", "Not interested", "Stopped watching"]) {
    await choose(lantern, name);
    await expect(status(lantern)).toHaveText(`✓ ${name}`);
    await expectOneRow(name);
  }

  // A failed Recommend says so on its card, and one that saves leaves the
  // card in place, with the choice checked.
  await failAction(page, "activity", "Screenr is busy.");
  await chooseEntryAction(lantern, "Recommend");
  await expect(lantern.getByText("Screenr is busy.")).toBeVisible();
  await expect(harbor.locator(".error")).toHaveCount(0);
  await page.unroute("**/api/screenr/activity");
  for (const recommended of [lantern, pier]) {
    await chooseEntryAction(recommended, "Recommend");
    await expect(recommended.locator(".error")).toHaveCount(0);
    await entryMenuButton(recommended).click();
    await expect(entryMenuItem(recommended, "Recommended")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.keyboard.press("Escape");
  }
  await expect(
    lantern.getByRole("link", { name: "✓ Recommended" }),
  ).toBeVisible();
  await expectOneRow("recommended");
  expect(
    (
      await db.query(
        "SELECT title_id FROM feed_item WHERE owner_id=$1 AND item_type='recommended' AND active ORDER BY title_id",
        [viewer],
      )
    ).rows,
  ).toEqual([{ title_id: "movie:987654" }, { title_id: "movie:987671" }]);

  // Each saved review opens in its form as it was saved, and closing the form
  // returns to the menu's button.
  const form = page.getByRole("form", { name: "Your review" });
  const text = form.getByRole("textbox", { name: "Your review (optional)" });
  for (const [reviewed, review, stars] of [
    [harbor, harborReview.text, 4],
    [pier, pierReview.text, 0],
  ] as const) {
    await chooseEntryAction(reviewed, "Edit your review");
    await expect(reviewed.getByRole("form")).toHaveCount(1);
    await expect(text).toHaveValue(review);
    await expect(form.getByRole("radio", { checked: true })).toHaveCount(
      stars ? 1 : 0,
    );
    if (stars)
      await expect(
        form.getByRole("radio", { name: `${stars} stars` }),
      ).toBeChecked();
    await expect(
      form.getByRole("checkbox", { name: "Contains spoilers" }),
    ).toBeChecked({ checked: stars > 0 });
    // The form's three buttons share a phone's line.
    const footer = form.locator(".composer-actions");
    await footer.evaluate((node) => node.scrollIntoView({ block: "center" }));
    const tops = await footer
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => [
          Math.round(
            button.getBoundingClientRect().top +
              button.getBoundingClientRect().height / 2,
          ),
          button.getBoundingClientRect().height,
        ]),
      );
    expect(new Set(tops.map(([middle]) => middle)).size).toBe(1);
    for (const [, height] of tops) expect(height).toBeLessThan(60);
    await page.screenshot({ path: `.cache/for-you-review-${stars}-390.png` });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0);
    await expect(entryMenuButton(reviewed)).toBeFocused();
  }
  // An edit keeps the mention, and a first review leaves its card in place.
  await chooseEntryAction(pier, "Edit your review");
  await text.evaluate((node: HTMLTextAreaElement) =>
    node.setSelectionRange(node.value.length, node.value.length),
  );
  await text.pressSequentially(" Still.");
  await form.getByRole("button", { name: "Save review" }).click();
  await expect(form).toHaveCount(0);
  await expect(entryMenuButton(pier)).toBeFocused();
  expect(
    (
      await db.query(
        `SELECT own.body,mn.member_id,mn.start FROM review own JOIN mention mn ON mn.entry_id=own.id
        WHERE own.owner_id=$1 AND own.title_id='movie:987671'`,
        [viewer],
      )
    ).rows,
  ).toEqual([
    {
      body: `${pierReview.text} Still.`,
      member_id: theo,
      start: pierReview.mentions[0].start,
    },
  ]);
  await chooseEntryAction(lantern, "Rate or review");
  await expect(text).toHaveValue("");
  await form.getByRole("radio", { name: "5 stars" }).check({ force: true });
  await form.getByRole("button", { name: "Save review" }).click();
  await expect(form).toHaveCount(0);
  await expectEntryActions(lantern, [
    "✓Recommended",
    "Edit your review",
    "Add a note",
    "Copy link",
  ]);

  // The link names the title and not that an agent recommended it.
  for (const [linked, path] of [
    [harbor, "/titles/tv/998001"],
    [pier, "/titles/movie/987671"],
  ] as const) {
    await chooseEntryAction(linked, "Copy link");
    await expect(
      linked.getByText("Link copied.", { exact: true }),
    ).toBeVisible();
    await expect(entryMenuButton(linked)).toBeFocused();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      new URL(path, page.url()).href,
    );
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: ".cache/for-you-cards-390.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: ".cache/for-you-cards-1280.png",
    fullPage: true,
  });
  await expect(page).toHaveURL(/\/search\?tab=for-you$/);
});

// The member's agent, which sends each batch with the member's key and so
// notifies the member, as agentRecommends doesn't.
async function agent(page: Page) {
  const { key } = await apiWrite(page, "api-key", {});
  return async (...batch: string[]) => {
    const added = await retryBusyRequest(() =>
      page.request.post("/api/v1/me/recommendations", {
        headers: { Authorization: `Bearer ${key}` },
        data: { recommendations: batch.map((title) => ({ title })) },
      }),
    );
    expect(added.status(), await added.text()).toBe(200);
  };
}

test("a batch from the member's agent adds one bell entry, which opens the tab", async ({
  page,
  signIn,
}) => {
  await signIn(page, "foryoubell");
  await storeTitles();
  const send = await agent(page);
  await send("movie:987654", "tv:998001");

  await page.goto("/");
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell.locator(".notification-badge")).toHaveText("1");
  await bell.click();
  const panel = page.getByRole("dialog");
  await expect(panel.locator(".notification-item")).toHaveCount(1);
  await page.screenshot({ path: ".cache/for-you-bell.png" });
  await panel
    .getByRole("button", { name: /Your agent recommended 2 titles\./ })
    .click();
  await expect(page).toHaveURL(/\/search\?tab=for-you$/);
  await expect(card(page, "The Lantern Room")).toBeVisible();
  await expect(card(page, "The Harbor Signal")).toBeVisible();
  await expect(bell.locator(".notification-badge")).toHaveCount(0);
});

test("opening the tab reads its bell entry at once, and so does a batch that arrives under the open bell", async ({
  page,
  signIn,
}) => {
  await signIn(page, "foryouread");
  await storeTitles();
  const send = await agent(page);
  await send("movie:987654", "tv:998001");
  // Without polls, only what the visit itself reads can change the page.
  await openWithoutPolling(page, "/search");
  const bell = page.getByRole("button", { name: "Notifications" });
  const badge = bell.locator(".notification-badge");
  await expect(badge).toHaveText("1");
  await tabs(page).getByRole("link", { name: "For you" }).click();
  await expect(card(page, "The Lantern Room")).toBeVisible();
  await expect(badge).toHaveCount(0);

  await bell.click();
  const panel = page.getByRole("dialog");
  const items = panel.locator(".notification-item");
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Your agent recommended 2 titles.");
  await expect(panel.locator(".notification-item.unread")).toHaveCount(0);

  // The panel and the tab beneath it read together, before the tab shows the
  // new title and so before its entry is read.
  await send("movie:987671");
  await refresh(page);
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(
    "Your agent recommended The Quiet Pier.",
  );
  await expect(panel.locator(".notification-item.unread")).toHaveCount(0);
  await expect(badge).toHaveCount(0);
});

// Hides the page, as another tab over it or a locked phone does, or shows it.
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    const state = hidden ? "hidden" : "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

test("only a visible tab counts as opened, and only for the titles it showed", async ({
  page,
  signIn,
}) => {
  await signIn(page, "foryouhidden");
  await storeTitles();
  const send = await agent(page);
  await send("movie:987654");
  const reports: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/screenr/open-recommendations"))
      reports.push(request.postDataJSON());
  });

  // Opened in a background tab, it reports nothing until the member sees it.
  await page.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
  });
  await page.goto("/search?tab=for-you");
  await expect(card(page, "The Lantern Room")).toBeVisible();
  const badge = page
    .getByRole("button", { name: "Notifications" })
    .locator(".notification-badge");
  await expect(badge).toHaveText("1");
  // The bell is disabled until the page is interactive.
  await expect(
    page.getByRole("button", { name: "Notifications" }),
  ).toBeEnabled();
  expect(reports).toEqual([]);

  // A batch that arrived meanwhile isn't on the page as it shows, so the
  // first report leaves it out, and the next follows the read that brings it.
  await send("tv:998001");
  const { rows } = await db.query<{ id: string }>(
    `SELECT r.id::text FROM recommendation r JOIN profile p USING (user_id)
    WHERE p.username='foryouhidden' ORDER BY r.id`,
  );
  await setHidden(page, false);
  await expect(card(page, "The Harbor Signal")).toBeVisible();
  await expect(badge).toHaveCount(0);
  expect(reports).toEqual(rows.map(({ id }) => ({ through: id })));

  // An arrival waits too when the page hid during the read that brings it.
  const sent = Promise.withResolvers<void>();
  await page.route(
    "**/api/screenr/screen?**",
    async (route) => {
      await sent.promise;
      await setHidden(page, true);
      await route.fallback();
    },
    { times: 1 },
  );
  await page.waitForRequest("**/api/screenr/screen?**");
  await send("movie:987671");
  sent.resolve();
  await expect(card(page, "The Quiet Pier")).toBeVisible();
  await expect(badge).toHaveText("1");
  expect(reports).toHaveLength(2);
  await setHidden(page, false);
  await expect(badge).toHaveCount(0);
  expect(reports).toHaveLength(3);
});
