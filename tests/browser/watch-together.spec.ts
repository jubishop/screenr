import { expect } from "@playwright/test";
import { test } from "./monitored-test";
import { prepareFriendship } from "./member-fixture";
import { confirmProfileAction } from "./journey-helpers";
import { chooseStatus, statusButton } from "./watch-status";

test("watch together opens from a friend profile, filters shared titles, and refreshes choices and access", async ({
  member,
  page,
}) => {
  const owner = await member("watchowner");
  const friend = await member("watchfriend");
  const path = "/watch-together?with=watchfriend";
  const apiPath = `/api/screenr/screen?path=${encodeURIComponent(path)}`;
  await owner.goto("/people/watchfriend");
  await expect(
    owner.getByRole("link", { name: "Watch together", exact: true }),
  ).toHaveCount(0);
  expect((await owner.request.get(apiPath)).status()).toBe(404);
  expect((await page.request.get(apiPath)).status()).toBe(401);
  await prepareFriendship(owner, friend);
  await owner.goto("/people/watchowner");
  await expect(
    owner.getByRole("link", { name: "Watch together", exact: true }),
  ).toHaveCount(0);
  await owner.goto("/people/watchfriend");
  await owner
    .getByRole("link", { name: "Watch together", exact: true })
    .click();
  await expect(
    owner.getByRole("heading", { name: "No shared titles yet." }),
  ).toBeVisible();
  for (const title of ["/titles/movie/987654", "/titles/tv/998001"]) {
    for (const person of [owner, friend]) {
      await person.goto(title);
      await chooseStatus(person, "Want to watch");
    }
  }
  await owner.goto("/people/watchfriend");
  await owner
    .getByRole("link", { name: "Watch together", exact: true })
    .click();
  await expect(owner).toHaveURL(path);
  await expect(
    owner.getByRole("heading", { name: "Watch together", exact: true }),
  ).toBeVisible();
  const results = owner.getByLabel("Shared titles");
  const kind = (name: string) =>
    owner
      .getByRole("group", { name: "Title type" })
      .getByRole("button", { name, exact: true });
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Harbor Signal",
    "The Lantern Room",
  ]);
  await expect(kind("All")).toHaveAttribute("aria-pressed", "true");
  await expect(
    owner.getByRole("button", { name: /Want to watch/ }),
  ).toHaveCount(0);
  await kind("Movies").click();
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Lantern Room",
  ]);
  await owner.waitForResponse((response) =>
    response.url().includes("/api/screenr/screen?"),
  );
  await expect(kind("Movies")).toHaveAttribute("aria-pressed", "true");
  await kind("TV").click();
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Harbor Signal",
  ]);
  // A failed read hides the list but keeps the chosen title type, which the
  // next successful read applies again.
  await owner.route("**/api/screenr/screen?**", (route) =>
    route.fulfill({ status: 503, json: { error: "Refresh unavailable." } }),
  );
  await expect(owner.getByRole("main").locator(".error")).toContainText(
    "Refresh unavailable.",
  );
  await expect(results).toHaveCount(0);
  await owner.unroute("**/api/screenr/screen?**");
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Harbor Signal",
  ]);
  await expect(kind("TV")).toHaveAttribute("aria-pressed", "true");
  await owner.reload();
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Harbor Signal",
    "The Lantern Room",
  ]);
  for (const width of [1440, 390, 320]) {
    await owner.setViewportSize({ width, height: 900 });
    expect(
      await owner.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await owner.screenshot({
      path: `.cache/watch-together-${width}.png`,
      fullPage: true,
    });
  }
  await results
    .getByRole("link")
    .filter({ hasText: "The Lantern Room" })
    .click();
  await expect(owner).toHaveURL("/titles/movie/987654?from=watch_together");
  await expect(statusButton(owner)).toHaveText("✓ Want to watch");
  await owner.goBack();
  await kind("TV").click();
  await chooseStatus(friend, "Clear status");
  await expect(
    owner.getByRole("heading", { name: "No shared TV shows yet." }),
  ).toBeVisible();
  await kind("All").click();
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Lantern Room",
  ]);
  await friend.goto("/titles/movie/987654");
  await chooseStatus(friend, "Clear status");
  await expect(
    owner.getByRole("heading", { name: "No shared titles yet." }),
  ).toBeVisible();
  await chooseStatus(friend, "Want to watch");
  await expect(results.getByRole("heading", { level: 3 })).toHaveText([
    "The Lantern Room",
  ]);
  await friend.goto("/people/watchowner");
  await confirmProfileAction(friend, "Unfriend");
  await expect(
    owner.locator(".error").filter({ hasText: "Watch together not found." }),
  ).toBeVisible();
  await expect(results).toHaveCount(0);
  expect((await owner.request.get(apiPath)).status()).toBe(404);
  expect((await owner.reload())?.status()).toBe(404);
  await expect(
    owner.locator(".error").filter({ hasText: "Watch together not found." }),
  ).toBeVisible();
  await owner.goto("/people/watchfriend");
  await expect(
    owner.getByRole("link", { name: "Watch together", exact: true }),
  ).toHaveCount(0);
  await owner.context().close();
  await friend.context().close();
});
