import { expect } from "@playwright/test";
import { db } from "./database-fixture";
import { test } from "./monitored-test";
import { agreeToTheTerms } from "./journey-helpers";
import { userId } from "./member-fixture";
import { termsVersion } from "../../src/shared";
import { retryBusyWrites } from "./busy-writes";

const { createInvitation } = retryBusyWrites(
  await import("../../src/server/invitations"),
);

// The public terms of use, and the one agreement every member gives before
// using Screenr (docs/data-and-access.md#terms-agreement). The complete signup
// journeys in authentication.spec.ts and journey-helpers.ts include it.

test("the terms of use are public and linked from sign-in, an invitation, and the sidebar", async ({
  page,
  member,
}) => {
  await page.goto("/terms");
  await expect(
    page.getByRole("heading", { level: 1, name: "Terms of Use" }),
  ).toBeVisible();
  // The effective date is the terms' version, written out, such as
  // "December 3, 2026".
  await expect(page.locator(`time[datetime="${termsVersion}"]`)).toHaveText(
    /^[A-Z][a-z]+ [1-9][0-9]?, 20[0-9]{2}$/,
  );
  await expect(
    page.getByRole("heading", { name: "Adults only", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Zero tolerance for objectionable content and abuse",
      exact: true,
    }),
  ).toBeVisible();

  await page.goto("/login");
  await page.getByRole("link", { name: "Terms of Use", exact: true }).click();
  await expect(page).toHaveURL("/terms");

  // An invitation says who Screenr is for before anyone signs in.
  const { token } = await createInvitation(null, 1);
  await page.goto(`/join/${token}`);
  await expect(
    page.getByText("Screenr is for people 18 or older.", { exact: false }),
  ).toBeVisible();

  const desktop = await member("termssidebar");
  await desktop.setViewportSize({ width: 1280, height: 900 });
  await desktop
    .locator(".sidebar-links")
    .getByRole("link", { name: "Terms of Use", exact: true })
    .click();
  await expect(desktop).toHaveURL("/terms");
  await desktop.context().close();
});

test("an existing member agrees once before anything else, and returns to the page they asked for", async ({
  page,
  signIn,
}) => {
  const viewer = await signIn(page, "termsexisting", { agreed: false });
  await page.goto("/people/termsexisting");
  await expect(page).toHaveURL(
    `/setup?next=${encodeURIComponent("/people/termsexisting")}`,
  );
  await expect(
    page.getByRole("link", { name: "Terms of Use", exact: true }),
  ).toHaveAttribute("href", "/terms");
  await expect(
    page.getByRole("link", { name: "Privacy policy", exact: true }),
  ).toHaveAttribute("href", "/privacy");
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeEnabled();
  // Nothing else opens until they agree.
  expect(
    (await page.request.get("/api/screenr/screen?path=%2F")).status(),
  ).toBe(403);
  await agreeToTheTerms(page);
  await expect(page).toHaveURL("/people/termsexisting");
  await expect(
    page.getByRole("heading", { name: "termsexisting", exact: true }),
  ).toBeVisible();
  const { rows } = await db.query(
    "SELECT version::text FROM terms_agreement WHERE user_id=$1",
    [viewer],
  );
  expect(rows).toEqual([{ version: termsVersion }]);

  // Once agreed, the agreement never shows again.
  await page.goto("/setup");
  await expect(page).toHaveURL("/");
});

test("a member whose agreement lapses meets it at the next refresh, and can sign out from it", async ({
  member,
}) => {
  const page = await member("termslapsed");
  const viewer = await userId(page);
  // New terms replace the version the member agreed to.
  await db.query(
    "UPDATE terms_agreement SET version='2026-01-01' WHERE user_id=$1",
    [viewer],
  );
  await expect(page).toHaveURL("/setup");
  await expect(
    page.getByRole("heading", { name: "Screenr is for adults", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.context().close();
});

test("the invitation page reminds members to invite only adults", async ({
  member,
}) => {
  const page = await member("termsinviter");
  await page.goto("/invites");
  const create = page.getByRole("button", {
    name: "Create invitation",
    exact: true,
  });
  const line = page.getByText("Only invite people 18 or older.", {
    exact: true,
  });
  // The line sits right below Create, on phones and desktops.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(create).toBeVisible();
    await expect(line).toBeVisible();
    const button = (await create.boundingBox())!;
    const text = (await line.boundingBox())!;
    expect(text.y).toBeGreaterThanOrEqual(button.y + button.height);
    expect(text.y - (button.y + button.height)).toBeLessThanOrEqual(48);
  }
  await page.context().close();
});
