import { expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { test } from "./monitored-test";
import { userId } from "./member-fixture";
import { db } from "./database-fixture";
import { browserConfig } from "../../scripts/browser-config";
import { approveGoogle, useTestGoogle } from "./google-sign-in";
import { nextAccountRefresh, renderRefreshes } from "./refresh-helpers";

// The API key on Account (docs/data-and-access.md#api-keys): generating a
// key after a new sign-in, by an emailed code or Google, copying it while it
// shows once, rotating, revoking, and the link to the API documentation.
// tests/app/api-keys.test.ts covers the server's rules.

// Where the file transport delivers an address's sign-in code.
const codeFile = (email: string) =>
  `.cache/mail/${createHash("sha256").update(email).digest("hex")}.json`;

// GET /api/v1/me with the key alone, as a member's script sends it.
const me = (key: string) =>
  fetch(`${browserConfig.baseURL}/api/v1/me`, {
    headers: { Authorization: `Bearer ${key}` },
  });

// The new key while it shows, after checking that Copy key copies it.
async function shownKey(page: Page) {
  const field = page.getByLabel("New API key", { exact: true });
  await expect(field).toHaveValue(/^screenr_[A-Za-z0-9_-]{43}$/);
  const key = await field.inputValue();
  await page.getByRole("button", { name: "Copy key", exact: true }).click();
  await expect(page.getByText("Key copied.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
  return key;
}

test("a member signs in again to generate a key, copies it once, then rotates and revokes it", async ({
  member,
}) => {
  const page = await member("keymember");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const email = "keymember.browser@example.test";
  const id = await userId(page);
  // The page's sign-in is older than the ten minutes a new key allows.
  await db.query(
    `UPDATE session SET "createdAt"=now()-interval '11 minutes' WHERE "userId"=$1`,
    [id],
  );
  await page.goto("/account");
  const card = page.getByRole("region", { name: "API key" });
  await card
    .getByRole("button", { name: "Generate API key", exact: true })
    .click();

  // The server asks for a new sign-in, so the card offers an emailed code and
  // then makes the key without another press.
  await expect(
    card.getByRole("group", {
      name: `First, confirm it’s you. We’ll email a sign-in code to ${email}.`,
    }),
  ).toBeVisible();
  await rm(codeFile(email), { force: true });
  await card
    .getByRole("button", { name: "Email me a code", exact: true })
    .click();
  const code = card.getByLabel("Sign-in code", { exact: true });
  await expect(code).toBeFocused();
  const { otp } = JSON.parse(await readFile(codeFile(email), "utf8"));
  await code.fill(otp);
  await card.getByRole("button", { name: "Confirm code", exact: true }).click();
  const first = await shownKey(page);
  expect(await (await me(first)).json()).toEqual({
    user_id: id,
    username: "keymember",
    display_name: "keymember",
  });

  // Done hides the key for good; the card shows its start and dates.
  await card.getByRole("button", { name: "Done", exact: true }).click();
  await expect(card.getByLabel("New API key")).toHaveCount(0);
  await page.reload();
  await expect(card.locator(".api-key-details")).toContainText(
    `Key${first.slice(0, 14)}…`,
  );
  await expect(card.locator("dd").nth(2)).not.toHaveText("Never");
  await expect(card.getByText(first, { exact: false })).toHaveCount(0);

  // Rotating asks first, and the new sign-in is still recent.
  await card.getByRole("button", { name: "Rotate key", exact: true }).click();
  const rotation = card.getByRole("group", {
    name: "Rotate your API key? The current key stops working right away.",
  });
  await expect(rotation.getByRole("button", { name: "Cancel" })).toBeFocused();
  await rotation
    .getByRole("button", { name: "Rotate key", exact: true })
    .click();
  const second = await shownKey(page);
  expect(second).not.toBe(first);
  expect((await me(first)).status).toBe(401);
  expect((await me(second)).status).toBe(200);
  await card.getByRole("button", { name: "Done", exact: true }).click();
  await expect(card.locator(".api-key-details")).toContainText(
    `Key${second.slice(0, 14)}…`,
  );
  await expect(card.locator("dd").nth(2)).toHaveText("Never");

  // Revoking ends the key, and the card offers a new one.
  await card.getByRole("button", { name: "Revoke key", exact: true }).click();
  await card
    .getByRole("group", {
      name: "Revoke your API key? Scripts that use it stop working right away.",
    })
    .getByRole("button", { name: "Revoke key", exact: true })
    .click();
  await expect(
    card.getByRole("button", { name: "Generate API key", exact: true }),
  ).toBeVisible();
  await expect(card.locator(".api-key-details")).toHaveCount(0);
  expect((await me(second)).status).toBe(401);
  // Each new key emailed the member.
  expect(
    (await db.query("SELECT 1 FROM email_job WHERE notice_recipient=$1", [id]))
      .rowCount,
  ).toBe(2);

  // The card links to the API's documentation.
  await card
    .getByRole("link", { name: "API documentation", exact: true })
    .click();
  await expect(page).toHaveURL("/docs/api");
  await expect(
    page.getByRole("heading", {
      level: 3,
      name: "GET /api/v1/me",
      exact: true,
    }),
  ).toBeVisible();
});

test("a member with Google connected signs in again with Google, and the key follows on return", async ({
  member,
}) => {
  const page = await member("keygoogle");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await useTestGoogle(page);
  const email = "keygoogle.browser@example.test";
  const id = await userId(page);
  await page.goto("/account");
  await page
    .getByRole("button", { name: "Connect Google", exact: true })
    .click();
  await approveGoogle(page, email);
  const methods = page.getByRole("region", { name: "Sign-in methods" });
  await expect(methods.getByText("Google connected.")).toBeVisible();
  // The page's sign-in is older than the ten minutes a new key allows.
  await db.query(
    `UPDATE session SET "createdAt"=now()-interval '11 minutes' WHERE "userId"=$1`,
    [id],
  );
  const card = page.getByRole("region", { name: "API key" });
  const generate = card.getByRole("button", {
    name: "Generate API key",
    exact: true,
  });
  const choice = card.getByRole("group", {
    name: `First, confirm it’s you with Google, or we’ll email a sign-in code to ${email}.`,
  });
  await generate.click();
  await expect(
    choice.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await expect(
    choice.getByRole("button", { name: "Email me a code", exact: true }),
  ).toBeVisible();
  const continueWithGoogle = choice.getByRole("button", {
    name: "Continue with Google",
    exact: true,
  });
  // A refresh that renders leaves focus where the member put it.
  await continueWithGoogle.focus();
  await renderRefreshes(page, 1);
  await nextAccountRefresh(page);
  await nextAccountRefresh(page);
  await expect(continueWithGoogle).toBeFocused();

  // Canceling at Google makes no key. The key's card says so, and Sign-in
  // methods reports no failed connection.
  await continueWithGoogle.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(card.locator(".error")).toHaveText(
    "Google didn’t confirm it’s you. Please try again.",
  );
  await expect(methods.locator(".error")).toHaveCount(0);
  expect(
    (await db.query("SELECT 1 FROM api_key WHERE user_id=$1", [id])).rowCount,
  ).toBe(0);

  // Google's sign-in starts a fresh session, and the returning page makes
  // the key without another press.
  await generate.click();
  await continueWithGoogle.click();
  await approveGoogle(page, email);
  const key = await shownKey(page);
  expect((await me(key)).status).toBe(200);
  await expect(methods.locator(".error")).toHaveCount(0);
  expect(
    (await db.query("SELECT 1 FROM email_job WHERE notice_recipient=$1", [id]))
      .rowCount,
  ).toBe(1);
});
