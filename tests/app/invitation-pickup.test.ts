import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import * as pickup from "../../src/app/api/invitation-pickup/route";
import * as pickupDone from "../../src/app/api/invitation-pickup/done/route";

// Invitation links install the app on iPhone
// (docs/ios-app.md#invitation-links-install-the-app-on-iphone--2026-11-07):
// /join saves the invitation in Safari and sends an iPhone to the App Store,
// as tests/site/site.test.ts covers, and the app's web authentication session,
// which shares Safari's cookies, picks the invitation up after the install.

const origin = "http://localhost:3000";
process.env.BETTER_AUTH_URL = origin;

function pickUp(cookie?: string) {
  return pickup.GET(
    new NextRequest(`${origin}/api/invitation-pickup`, {
      headers: cookie ? { Cookie: cookie } : {},
    }),
  );
}

test("the pickup hands the saved invitation to the app's callback once", async () => {
  const token = "a".repeat(43);
  const response = await pickUp(`screenr-invite=${token}`);
  assert.equal(response.status, 307);
  assert.equal(
    response.headers.get("Location"),
    `${origin}/api/invitation-pickup/done?token=${token}`,
  );
  const cleared = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("screenr-invite="));
  assert.ok(cleared, "The pickup clears the invitation cookie.");
  assert.match(cleared, /^screenr-invite=;/);
  assert.match(cleared, /; Max-Age=0/);
  assert.match(cleared, /; Path=\//);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
});

test("the pickup answers the callback without a token when Safari saved none", async () => {
  const none = await pickUp();
  assert.equal(
    none.headers.get("Location"),
    `${origin}/api/invitation-pickup/done`,
  );
  assert.deepEqual(none.headers.getSetCookie(), []);
  assert.equal(none.headers.get("Cache-Control"), "private, no-store");

  // A malformed value is no invitation, and it goes too.
  const malformed = await pickUp("screenr-invite=not-a-token; other=1");
  assert.equal(
    malformed.headers.get("Location"),
    `${origin}/api/invitation-pickup/done`,
  );
  assert.match(malformed.headers.getSetCookie()[0], /^screenr-invite=;/);
});

test("a browser that follows the pickup's callback lands on the home page", async () => {
  const response = pickupDone.GET();
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("Location"), `${origin}/`);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
});
