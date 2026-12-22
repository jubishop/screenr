import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, webcrypto } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appStoreConnect,
  credentialsFrom,
  findApp,
} from "../../scripts/app-store-listing-client";
import { fakeListing } from "./app-store-listing-fixture";

async function withKey<T>(
  run: (key: {
    credentials: ReturnType<typeof credentialsFrom>;
    publicKey: webcrypto.CryptoKey;
  }) => Promise<T>,
) {
  const directory = await mkdtemp(join(tmpdir(), "screenr-asc-"));
  try {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const keyPath = join(directory, "AuthKey_KEY1234567.p8");
    await writeFile(
      keyPath,
      pair.privateKey.export({ format: "pem", type: "pkcs8" }),
    );
    const publicKey = await webcrypto.subtle.importKey(
      "jwk",
      pair.publicKey.export({ format: "jwk" }),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const credentials = credentialsFrom({
      ASC_KEY_PATH: keyPath,
      ASC_KEY_ID: "KEY1234567",
      ASC_ISSUER_ID: "issuer-uuid",
    });
    return await run({ credentials, publicKey });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("App Store Connect credentials come from the API key's environment", () => {
  assert.throws(() => credentialsFrom({ ASC_KEY_ID: "KEY1234567" }), {
    message: /ASC_KEY_PATH, ASC_ISSUER_ID/,
  });
});

test("App Store Connect requests carry a short-lived ES256 token for the API key", async () => {
  await withKey(async ({ credentials, publicKey }) => {
    const connect = fakeListing();
    const now = Date.UTC(2026, 9, 13, 20, 0, 0);
    const api = await appStoreConnect(credentials, connect.fetch, () => now);
    assert.deepEqual(await findApp(api, "com.artisanalsoftware.Screenr"), {
      id: "app-1",
      primaryLocale: "en-US",
    });
    const [request] = connect.requests;
    const token = request!.authorization.replace(/^Bearer /, "");
    const [header, claims, signature] = token.split(".");
    const decode = (segment: string) =>
      JSON.parse(Buffer.from(segment, "base64url").toString());
    assert.deepEqual(decode(header!), {
      alg: "ES256",
      kid: "KEY1234567",
      typ: "JWT",
    });
    const payload = decode(claims!);
    assert.deepEqual(payload, {
      iss: "issuer-uuid",
      iat: now / 1000,
      exp: payload.exp,
      aud: "appstoreconnect-v1",
    });
    assert.ok(
      payload.exp > payload.iat && payload.exp - payload.iat <= 20 * 60,
    );
    assert.ok(
      await webcrypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        publicKey,
        Buffer.from(signature!, "base64url"),
        Buffer.from(`${header}.${claims}`),
      ),
    );
    await assert.rejects(api.get("/v1/unknown"), {
      message:
        "App Store Connect GET /v1/unknown failed with 404: Not found: No such resource.",
    });
    await assert.rejects(findApp(api, "com.example.Other"), {
      message: "No App Store Connect app has the bundle ID com.example.Other.",
    });
    // Page links are full URLs; the token goes only to Apple's API.
    await api.get(
      "https://api.appstoreconnect.apple.com/v1/apps?filter[bundleId]=x&cursor=2",
    );
    assert.equal(connect.requests.at(-1)?.search.get("cursor"), "2");
    await assert.rejects(api.get("https://example.com/v1/apps"), {
      message: /^Refusing to send an App Store Connect token/,
    });
  });
});
