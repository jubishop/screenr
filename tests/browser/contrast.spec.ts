import { expect, type Page } from "@playwright/test";
import { test } from "./monitored-test";
import { expectTextContrast, expectThemedPage } from "./contrast";
import { friend, person } from "./member-fixture";
import { db } from "./database-fixture";
import { chooseStatus, statusButton } from "./watch-status";
import { apiWrite, retryBusyWrites } from "./busy-writes";
import { agentRecommends } from "./agent-recommendations";
import {
  chooseEntryAction,
  entryMenuButton,
  entryMenuItem,
} from "./entry-menu";

const { changeRelationship } = retryBusyWrites(
  await import("../../src/server/relationships"),
);
const { updateTitleActivity } = retryBusyWrites(
  await import("../../src/server/title-actions"),
);
const { addComment } = retryBusyWrites(
  await import("../../src/server/comments"),
);
const { setReaction } = retryBusyWrites(
  await import("../../src/server/reactions"),
);

// The device's appearance setting picks the theme: docs/interface-design.md#dark-theme-follows-the-system-setting--2026-10-12
const schemes = ["light", "dark"] as const;

for (const colorScheme of schemes)
  for (const width of [390, 1440]) {
    test(`secondary sign-in text meets normal-text contrast on both backgrounds in the ${colorScheme} theme at ${width}px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/login");
      const cardText = page.getByText("Welcome back.", { exact: false });
      const card = await expectTextContrast(cardText);
      const paper = await expectTextContrast(
        page.getByRole("link", { name: "Catalog credits", exact: true }),
      );
      expect(card.background).not.toEqual(paper.background);
      await expectTextContrast(
        page.getByText("BETTER WITH FRIENDS", { exact: true }),
      );
      await expectTextContrast(
        page.getByText("or use an email code", { exact: true }),
      );
      await expectTextContrast(
        page.getByText("No password to remember.", { exact: false }),
      );
      const heading = await expectTextContrast(
        page.getByRole("heading", { level: 1 }),
      );
      expect(heading.ratio).toBeGreaterThan(card.ratio);
      await expectThemedPage(page, `sign-in ${colorScheme}`);
      await page.screenshot({
        path: `.cache/contrast-sign-in-${colorScheme}-${width}.png`,
        fullPage: true,
      });
      // The signed-out privacy policy opens from the sign-in page.
      const privacy = page.getByRole("link", {
        name: "Privacy policy",
        exact: true,
      });
      await expectTextContrast(privacy);
      await privacy.click();
      await expect(page).toHaveURL("/privacy");
      await expect(
        page.getByRole("heading", { level: 1, name: "Privacy policy" }),
      ).toBeVisible();
      await expectThemedPage(page, `privacy ${colorScheme}`);
      await page.screenshot({
        path: `.cache/contrast-privacy-${colorScheme}-${width}.png`,
        fullPage: true,
      });
      // So do the signed-out terms of use.
      await page.goBack();
      const terms = page.getByRole("link", {
        name: "Terms of Use",
        exact: true,
      });
      await expectTextContrast(terms);
      await terms.click();
      await expect(page).toHaveURL("/terms");
      await expect(
        page.getByRole("heading", { level: 1, name: "Terms of Use" }),
      ).toBeVisible();
      await expectThemedPage(page, `terms ${colorScheme}`);
      await page.screenshot({
        path: `.cache/contrast-terms-${colorScheme}-${width}.png`,
        fullPage: true,
      });
      // And the signed-out support page.
      await page.goBack();
      const support = page.getByRole("link", {
        name: "Support",
        exact: true,
      });
      await expectTextContrast(support);
      await support.click();
      await expect(page).toHaveURL("/support");
      await expect(
        page.getByRole("heading", { level: 1, name: "Support" }),
      ).toBeVisible();
      await expectThemedPage(page, `support ${colorScheme}`);
      await page.screenshot({
        path: `.cache/contrast-support-${colorScheme}-${width}.png`,
        fullPage: true,
      });
      await page.goto("/credits");
      await expect(
        page.getByRole("heading", { name: "Catalog credits" }),
      ).toBeVisible();
      await expectThemedPage(page, `credits ${colorScheme}`);
      await page.screenshot({
        path: `.cache/contrast-credits-${colorScheme}-${width}.png`,
      });
      // The API documentation's code and field lists fit the narrow width.
      await page.goto("/docs/api");
      await expect(
        page.getByRole("heading", { level: 1, name: "Screenr API" }),
      ).toBeVisible();
      await expectThemedPage(page, `API documentation ${colorScheme}`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.screenshot({
        path: `.cache/contrast-api-docs-${colorScheme}-${width}.png`,
        fullPage: true,
      });
      // And the guide it links to.
      await page
        .getByRole("link", { name: "recommendations guide", exact: true })
        .click();
      await expect(page).toHaveURL("/docs/recommendations");
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Recommendations from your AI agent",
        }),
      ).toBeVisible();
      await expectThemedPage(page, `recommendations guide ${colorScheme}`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
    });
  }

async function expectBothThemes(page: Page, name: string) {
  for (const colorScheme of schemes) {
    await page.emulateMedia({ colorScheme });
    await expectThemedPage(page, `${name} ${colorScheme}`);
  }
  await page.screenshot({ path: `.cache/dark-${name}.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: "light" });
}

test("profile setup keeps readable text and theme colors in both themes", async ({
  page,
  signIn,
}) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, `themesetup${width}`, { complete: false });
    await expectBothThemes(page, `setup-${width}`);
    await page.context().clearCookies();
  }
});

test("the terms agreement keeps readable text and theme colors in both themes", async ({
  page,
  signIn,
}) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, `themeterms${width}`, { agreed: false });
    await expectTextContrast(
      page.getByText("Screenr is for people 18 or older", { exact: false }),
    );
    await expectBothThemes(page, `terms-agreement-${width}`);
    await page.context().clearCookies();
  }
});

for (const width of [390, 1366])
  test(`member pages keep readable text and theme colors in both themes at ${width}px`, async ({
    page,
    signIn,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const name = (role: string) => `theme${role}${width}`;
    const viewer = await signIn(page, name("viewer"), {
      displayName: "Theo Viewer",
    });
    const maya = await person(name("maya"), "Maya Chen");
    const sam = await person(name("sam"), "Sam Okafor");
    const priya = await person(name("priya"), "Priya Pending");
    const sid = await person(name("sid"), "Sid Sent");
    const bea = await person(name("bea"), "Bea Blocked");
    await friend(viewer, maya);
    await friend(maya, sam);
    await changeRelationship(priya, viewer, "request");
    await changeRelationship(viewer, sid, "request");
    await changeRelationship(viewer, bea, "block");
    for (const [title, field] of [
      ["movie:987654", "recommended"],
      ["movie:939101", "want_to_watch"],
    ])
      await apiWrite(page, "activity", { title, field, value: true });
    await updateTitleActivity(maya, "movie:939101", "want_to_watch", true);
    await apiWrite(page, "pick", {
      title: "movie:987654",
      target: maya,
      change: "save",
    });
    const entry = await updateTitleActivity(
      maya,
      "movie:987654",
      "recommended",
      true,
    );
    const comment = await addComment(maya, entry, "Worth a weekend", false);
    await addComment(viewer, entry, "The ending surprised me", true, comment);
    await setReaction(viewer, entry, null, "like");

    await page.goto("/");
    await expect(page.locator("[data-item-id]")).toHaveCount(4);
    const discussion = page.locator(`[data-item-id="${entry}"]`);
    await discussion.getByRole("button", { name: "View 1 reply" }).click();
    await expect(
      discussion.getByRole("button", { name: /^Contains spoilers/ }),
    ).toBeVisible();
    const reply = discussion.getByRole("button", {
      name: "Comment",
      exact: true,
    });
    await reply.focus();
    await page.keyboard.press("Enter");
    await expect(discussion.getByLabel("Add your reply")).toBeFocused();
    await expectBothThemes(page, `feed-${width}`);
    await entryMenuButton(discussion).click();
    await expect(entryMenuItem(discussion, "Recommended")).toBeVisible();
    await expectBothThemes(page, `feed-menu-${width}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expect(
      page
        .getByRole("dialog", { name: "Notifications" })
        .getByRole("button", { name: "Accept", exact: true }),
    ).toBeVisible();
    await expectBothThemes(page, `notifications-${width}`);
    await page.keyboard.press("Escape");

    await page.goto("/titles/movie/987654");
    await expect(page.getByText("Recommended by")).toBeVisible();
    await expectBothThemes(page, `title-${width}`);
    await page.getByRole("button", { name: "✓ With Maya Chen" }).click();
    await expect(
      page.getByRole("dialog", { name: "Watch together" }),
    ).toBeVisible();
    await expectBothThemes(page, `picks-${width}`);
    await page.goto("/titles/movie/939101");
    await expect(page.locator(".availability-group img").first()).toBeVisible();
    await expectBothThemes(page, `availability-${width}`);
    await page.goto("/search?q=streaming%20choices");
    await expect(page.locator(".search-result").first()).toBeVisible();
    await expectBothThemes(page, `search-${width}`);
    await page.goto("/search?tab=friends-recommend");
    await expect(page.getByText("Recommended by Maya Chen")).toBeVisible();
    await expectBothThemes(page, `friends-recommend-${width}`);
    await page.goto("/search?tab=for-you");
    await expect(page.locator(".for-you-setup")).toBeVisible();
    await expectBothThemes(page, `for-you-setup-${width}`);
    // A recommendation from the viewer's agent, counted on its tile until the
    // viewer opens it, with its note form.
    await agentRecommends(viewer, {
      title: "movie:987654",
      reason: "Like Night Crossing.",
    });
    await page.goto("/search");
    await expect(page.getByRole("link", { name: "For you (1)" })).toBeVisible();
    await expectBothThemes(page, `suggestions-${width}`);
    await page.goto("/search?tab=for-you");
    await chooseEntryAction(page.locator(".title-card"), "Add a note");
    await page.getByLabel("Your note", { exact: true }).fill("For October.");
    await expectBothThemes(page, `for-you-${width}`);
    await page.goto("/people");
    await expect(page.getByText("Bea Blocked")).toBeVisible();
    await expectBothThemes(page, `friends-${width}`);
    await page.goto("/invites");
    await page
      .getByRole("button", { name: "Create invitation", exact: true })
      .click();
    await expect(page.locator(".invitation-created")).toBeVisible();
    await expectBothThemes(page, `invites-${width}`);
    // The viewer's API key shows its start and dates.
    await db.query(
      `INSERT INTO api_key(user_id,hash,start,last_used_at)
      VALUES($1,$2,'screenr_Theme1',now())`,
      [viewer, String(width).padStart(64, "0")],
    );
    await page.goto("/account");
    await expect(page.locator(".api-key-details")).toBeVisible();
    await page
      .getByRole("button", { name: "Edit services", exact: true })
      .click();
    await page.locator(".service-option input").first().check();
    await expectBothThemes(page, `account-${width}`);
    await page.goto(`/watch-together?with=${name("maya")}`);
    await expect(page.getByText("Night Crossing")).toBeVisible();
    await expect(page.getByText("Added by you")).toBeVisible();
    await expectBothThemes(page, `watch-together-${width}`);
    await page.goto("/titles/movie/939101");
    await chooseStatus(page, "Watching");
    await statusButton(page).click();
    await expect(page.getByLabel("Last finished")).toBeVisible();
    await expectBothThemes(page, `status-menu-${width}`);
    await page.goto(`/people/${name("maya")}`);
    // The Activity notifications bell, pressed or not, and its confirmation.
    await page
      .getByRole("button", { name: "Activity notifications", exact: true })
      .click();
    await expect(page.locator(".activity-notice")).toBeVisible();
    await expectBothThemes(page, `profile-activity-${width}`);
    await page
      .getByRole("button", { name: "More actions for Maya Chen", exact: true })
      .click();
    await expectBothThemes(page, `profile-menu-${width}`);
    // The report form opens beneath the profile's actions.
    await page.getByRole("menuitem", { name: "Report" }).click();
    const report = page.getByRole("form", {
      name: "Report Maya Chen’s profile",
    });
    await report.getByRole("radio", { name: "Spam" }).check();
    await expectBothThemes(page, `report-form-${width}`);
    await report.getByRole("button", { name: "Cancel", exact: true }).click();
    await page
      .getByRole("button", { name: "More actions for Maya Chen", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Block" }).click();
    const confirmation = page.getByRole("group", {
      name: /^Block Maya Chen\?/,
    });
    await expect(confirmation).toBeVisible();
    await expectBothThemes(page, `profile-confirm-${width}`);
    await confirmation
      .getByRole("button", { name: "Block", exact: true })
      .click();
    await expect(page.getByText("You blocked Maya Chen.")).toBeVisible();
    await expectBothThemes(page, `blocked-notice-${width}`);
  });
