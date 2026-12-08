import {
  expect,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { db } from "./database-fixture";
import { monitorErrors } from "./monitored-test";
import { retryBusyWrites } from "./busy-writes";
const { createInvitation } = retryBusyWrites(
  await import("../../src/server/invitations"),
);

// Use these complete UI journeys only when signup or friendship is under test.
export async function join(
  browser: Browser,
  name: string,
  options: {
    complete?: boolean;
    token?: string;
    hasTouch?: boolean;
    displayName?: string;
  } = {},
) {
  const email = `${name}.browser@example.test`;
  // The harness resets its database once per run. Joining again, as
  // `--repeat-each` would, signs in to the account made earlier and would wait
  // for setup until the test timed out.
  const { rowCount } = await db.query('SELECT 1 FROM "user" WHERE email=$1', [
    email,
  ]);
  if (rowCount)
    throw new Error(
      `${email} already joined in this browser run. Repeat a test by running its command again.`,
    );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: "America/Los_Angeles",
    hasTouch: options.hasTouch,
  });
  const page = await context.newPage();
  monitorErrors(page);
  const token = options.token ?? (await createInvitation(null, 1)).token;
  await page.goto(`/join/${token}`);
  await signInWithCode(page, email);
  await agreeToTheTerms(page);
  if (options.complete === false) {
    await expect(page.getByLabel("Username", { exact: true })).toBeVisible();
    return page;
  }
  await page.getByLabel("Display name").fill(options.displayName ?? name);
  await page.getByLabel("Username", { exact: true }).fill(name);
  const [completed] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/screenr/setup") &&
        response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Join Screenr", exact: true }).click(),
  ]);
  if (completed.status() !== 200) throw new Error(await completed.text());
  expect(completed.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Your circle", exact: true }),
  ).toBeVisible();
  return page;
}

// Agree on the terms agreement, which a new member gives before setup
// (docs/data-and-access.md#terms-agreement). Continue waits for the checkbox.
export async function agreeToTheTerms(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Screenr is for adults", exact: true }),
  ).toBeVisible();
  const proceed = page.getByRole("button", { name: "Continue", exact: true });
  await expect(proceed).toBeDisabled();
  await page
    .getByLabel("I’m 18 or older, and I agree to the Terms of Use.", {
      exact: true,
    })
    .check();
  const [agreed] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/screenr/agree-terms") &&
        response.request().method() === "POST",
    ),
    proceed.click(),
  ]);
  expect(agreed.status()).toBe(200);
}

// Sign in on the sign-in page with the code the file transport delivered.
export async function signInWithCode(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page
    .getByRole("button", { name: "Send sign-in code", exact: true })
    .click();
  await expect(page.getByLabel("Sign-in code", { exact: true })).toBeVisible();
  const filename = createHash("sha256").update(email).digest("hex");
  const { otp } = JSON.parse(
    await readFile(`.cache/mail/${filename}.json`, "utf8"),
  );
  await page.getByLabel("Sign-in code", { exact: true }).fill(otp);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function befriend(a: Page, b: Page, bName: string, aName: string) {
  await a.goto(`/people/${bName}`);
  await a
    .getByRole("button", { name: "Send friend request", exact: true })
    .click();
  await expect(
    a.getByRole("button", { name: "Cancel friend request", exact: true }),
  ).toBeVisible();
  await b.goto(`/people/${aName}`);
  await b
    .getByRole("button", { name: "Accept friend request", exact: true })
    .click();
  await expect(
    b.getByRole("link", { name: "Watch together", exact: true }),
  ).toBeVisible();
}

// Unfriend and Block sit in a profile's More actions menu and need confirming.
// Block then opens the Friends page with its notice.
export async function confirmProfileAction(
  page: Page,
  action: "Unfriend" | "Block",
) {
  await page.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  await page
    .getByRole("group", { name: new RegExp(`^${action} `) })
    .getByRole("button", { name: action, exact: true })
    .click();
  if (action === "Block")
    await expect(page.getByText(/^You blocked .+\.$/)).toBeFocused();
}

// Presses a destructive action within `scope`, then confirms it in the
// in-page confirmation that opens there.
export async function confirmAction(scope: Page | Locator, action: string) {
  await scope.getByRole("button", { name: action, exact: true }).click();
  await scope
    .getByRole("group", { name: new RegExp(`^${action} `) })
    .getByRole("button", { name: action, exact: true })
    .click();
}
