import { expect, type Page } from "@playwright/test";

// Sign-in with the browser harness's test Google provider
// (google-provider.ts).

// The harness owns the provider boundary. Never fall through to real Google
// when running with test credentials.
export async function useTestGoogle(page: Page) {
  await page.route("https://accounts.google.com/**", (route) => route.abort());
}

// Approves the provider's sign-in as `email`.
export async function approveGoogle(page: Page, email: string) {
  await expect(
    page.getByRole("heading", { name: "Test identity provider" }),
  ).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}
