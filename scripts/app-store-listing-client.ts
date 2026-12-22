import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { applePrivateKey, signAppleJWT } from "../src/server/apple-jwt";

// The App Store Connect API client of the App Store listing upload in
// scripts/app-store-listing.ts. The ios-app bundle's release commands,
// bin/testflight and bin/appstore, have their own.

const origin = "https://api.appstoreconnect.apple.com";
// Apple refuses tokens that expire more than 20 minutes after they are issued.
const tokenLifetime = 15 * 60;

export type Environment = Record<string, string | undefined>;
export type Credentials = { keyPath: string; keyId: string; issuerId: string };

// The API key's .p8 file, key ID, and issuer ID, which the release commands
// also use.
export function credentialsFrom(env: Environment): Credentials {
  const names = ["ASC_KEY_PATH", "ASC_KEY_ID", "ASC_ISSUER_ID"];
  const missing = names.filter((name) => !env[name]);
  if (missing.length)
    throw new Error(
      `Set ${missing.join(", ")} to the App Store Connect API key's .p8 file, key ID, and issuer ID.`,
    );
  return {
    keyPath: resolve(env.ASC_KEY_PATH!),
    keyId: env.ASC_KEY_ID!,
    issuerId: env.ASC_ISSUER_ID!,
  };
}

type Link = { data?: { type: string; id: string } | null };
export type Resource<Attributes> = {
  type?: string;
  id: string;
  attributes: Attributes;
  relationships?: Record<string, Link>;
};
export type One<Attributes> = {
  data: Resource<Attributes>;
  included?: Resource<Record<string, unknown>>[];
};
export type Many<Attributes> = {
  data: Resource<Attributes>[];
  included?: Resource<Record<string, unknown>>[];
  links?: { next?: string };
};

// Apple's error documents list a title and detail for each problem.
function problem(text: string) {
  try {
    const { errors } = JSON.parse(text) as {
      errors?: { title?: string; detail?: string }[];
    };
    if (errors?.length)
      return errors
        .map(({ title, detail }) => [title, detail].filter(Boolean).join(": "))
        .join("; ");
  } catch {
    // Not JSON; report the text itself.
  }
  return text.slice(0, 500) || "no details";
}

// A refused request, with the status Apple answered.
export class AppStoreConnectError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// A part of a file that App Store Connect asks to have sent, such as a
// screenshot's, to one of Apple's asset upload URLs.
export type UploadOperation = {
  method: string;
  url: string;
  offset: number;
  length: number;
  requestHeaders?: { name: string; value: string }[];
};

// Each request signs a new token, so a long wait never outlives one. A path
// may also be a full API URL, such as a list's link to its next page. An
// upload sends its part of a file where Apple said, without the token.
export async function appStoreConnect(
  credentials: Credentials,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  const key = applePrivateKey(await readFile(credentials.keyPath, "utf8"));
  async function request<T>(method: string, path: string, body?: unknown) {
    const url = new URL(path, origin);
    if (url.origin !== origin)
      throw new Error(`Refusing to send an App Store Connect token to ${url}.`);
    const issuedAt = Math.floor(now() / 1000);
    const token = signAppleJWT(
      key,
      credentials.keyId,
      {
        iss: credentials.issuerId,
        iat: issuedAt,
        exp: issuedAt + tokenLifetime,
        aud: "appstoreconnect-v1",
      },
      { typ: "JWT" },
    );
    const response = await fetcher(url.href, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok)
      throw new AppStoreConnectError(
        `App Store Connect ${method} ${url.pathname} failed with ${response.status}: ${problem(text)}`,
        response.status,
      );
    return (text ? JSON.parse(text) : undefined) as T;
  }
  async function upload(operation: UploadOperation, file: Uint8Array) {
    const url = new URL(operation.url);
    if (url.protocol !== "https:")
      throw new Error(
        `Refusing to upload to ${url.origin}, which is not HTTPS.`,
      );
    const response = await fetcher(url.href, {
      method: operation.method,
      headers: Object.fromEntries(
        (operation.requestHeaders ?? []).map(({ name, value }) => [
          name,
          value,
        ]),
      ),
      // A copy of the part, in its own buffer, as fetch takes.
      body: new Uint8Array(
        file.subarray(operation.offset, operation.offset + operation.length),
      ),
    });
    if (!response.ok)
      throw new AppStoreConnectError(
        `App Store Connect's upload to ${url.host} failed with ${response.status}: ${problem(await response.text())}`,
        response.status,
      );
  }
  return {
    get: <T>(path: string) => request<T>("GET", path),
    post: <T>(path: string, body: unknown) => request<T>("POST", path, body),
    patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
    delete: <T>(path: string, body?: unknown) =>
      request<T>("DELETE", path, body),
    upload,
  };
}

// Every resource of a list, following Apple's links to the next page.
export async function every<Attributes>(
  api: AppStoreConnect,
  path: string,
): Promise<Resource<Attributes>[]> {
  const found: Resource<Attributes>[] = [];
  let next: string | undefined = path;
  while (next) {
    const page: Many<Attributes> = await api.get(next);
    found.push(...page.data);
    next = page.links?.next;
  }
  return found;
}

export type AppStoreConnect = Awaited<ReturnType<typeof appStoreConnect>>;
export type App = { id: string; primaryLocale: string };

export const query = (path: string, parameters: Record<string, string>) =>
  `${path}?${new URLSearchParams(parameters)}`;

export async function findApp(
  api: AppStoreConnect,
  bundleId: string,
): Promise<App> {
  const [app] = (
    await api.get<Many<{ primaryLocale: string }>>(
      query("/v1/apps", {
        "filter[bundleId]": bundleId,
        "fields[apps]": "bundleId,primaryLocale",
      }),
    )
  ).data;
  if (!app)
    throw new Error(`No App Store Connect app has the bundle ID ${bundleId}.`);
  return { id: app.id, primaryLocale: app.attributes.primaryLocale };
}
