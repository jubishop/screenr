import { expect, type Locator } from "@playwright/test";
import { expectTextContrast } from "./contrast";
import { test } from "./monitored-test";

async function expectDataCredits(section: Locator) {
  await expect(
    section.getByText("Streaming availability comes from JustWatch"),
  ).toHaveText(
    "Streaming availability comes from JustWatch, and movie and TV details and images from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.",
  );
  await expect(
    section.getByRole("link", { name: "JustWatch", exact: true }),
  ).toHaveAttribute("href", "https://www.justwatch.com/");
  await expect(
    section.getByRole("link", { name: "TMDB", exact: true }),
  ).toHaveAttribute("href", "https://www.themoviedb.org/");
}

test("Account's About section credits the data sources and links the public pages on a phone, as does Catalog credits", async ({
  member,
}) => {
  const page = await member("aboutviewer");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account");
  const about = page.getByRole("region", { name: "About", exact: true });
  await expectDataCredits(about);
  await expectTextContrast(about.getByText("Streaming availability comes"));
  for (const [name, path] of [
    ["Privacy policy", "/privacy"],
    ["Terms of Use", "/terms"],
    ["Support", "/support"],
    ["Catalog credits", "/credits"],
  ]) {
    const link = about.getByRole("link", { name, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", path);
    await expectTextContrast(link);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await about.screenshot({ path: ".cache/account-about-390.png" });

  await about
    .getByRole("link", { name: "Catalog credits", exact: true })
    .click();
  await expect(page).toHaveURL("/credits");
  await expectDataCredits(page.getByRole("main"));
  await page.screenshot({ path: ".cache/credits-390.png" });
  await page.context().close();
});
