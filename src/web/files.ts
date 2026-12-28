import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { extname } from "node:path";

// The files in public/, which the server reads once, when it starts, and
// serves at their paths there.
const directory = new URL("../../public/", import.meta.url);
// A file of any other type, such as a .DS_Store, isn't served.
const types: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};
type File = { bytes: Buffer<ArrayBuffer>; type: string; version: string };
const files = new Map<string, File>();
for (const name of readdirSync(directory, { recursive: true }) as string[]) {
  const type = types[extname(name)];
  if (!type) continue;
  const bytes = readFileSync(new URL(name, directory));
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  files.set(`/${name}`, { bytes, type, version });
}

const aliases: Record<string, string> = {
  // Some clients request Apple's conventional icon paths without reading the
  // page.
  "/apple-touch-icon.png": "/apple-icon.png",
  "/apple-touch-icon-precomposed.png": "/apple-icon.png",
  // Link previews made before 2027 name the picture by this address.
  "/opengraph-image-12o0cb": "/opengraph-image.png",
};

function read(path: string) {
  const file = files.get(path);
  if (!file) throw new Error(`public${path} doesn't exist.`);
  return file;
}

/** A file's address with its version, which browsers may keep for good. */
export const fileUrl = (path: string) => `${path}?${read(path).version}`;

/** The answer to a GET of a file's address, or undefined for any other. */
export function fileHandler(pathname: string) {
  const path = aliases[pathname] ?? pathname;
  if (!files.has(path)) return;
  const { bytes, type, version } = read(path);
  return (request: Request) => {
    const headers = {
      "Cache-Control":
        new URL(request.url).search === `?${version}`
          ? "public, max-age=31536000, immutable"
          : "public, max-age=0, must-revalidate",
      ETag: `"${version}"`,
    };
    return request.headers.get("If-None-Match")?.includes(headers.ETag)
      ? new Response(null, { status: 304, headers })
      : new Response(bytes, { headers: { ...headers, "Content-Type": type } });
  };
}
