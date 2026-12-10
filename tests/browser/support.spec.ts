import { expect } from "@playwright/test";
import { test } from "./monitored-test";

test("the support page is public and linked from sign-in and the sidebar", async ({
  page,
  member,
}) => {
  await page.goto("/support");
  await expect(
    page.getByRole("heading", { level: 1, name: "Support" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: "screenr@jubishop.com", exact: true })
      .first(),
  ).toHaveAttribute("href", "mailto:screenr@jubishop.com");
  for (const heading of [
    "Reporting content or profiles",
    "Blocking someone",
    "Deleting your account",
    "Suspended accounts",
  ]) {
    await expect(
      page.getByRole("heading", { level: 2, name: heading, exact: true }),
    ).toBeVisible();
  }

  await page.goto("/login");
  await page.getByRole("link", { name: "Support", exact: true }).click();
  await expect(page).toHaveURL("/support");

  const desktop = await member("supportsidebar");
  await desktop.setViewportSize({ width: 1280, height: 900 });
  await desktop
    .locator(".sidebar-links")
    .getByRole("link", { name: "Support", exact: true })
    .click();
  await expect(desktop).toHaveURL("/support");
  await desktop.context().close();
});
