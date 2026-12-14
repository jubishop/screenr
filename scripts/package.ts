import { existsSync, rmSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readlink,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, isAbsolute, relative, resolve } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { testDatabaseURL } from "./checkout";
import { releasePaths } from "./release-paths";

if (process.platform !== "linux" || process.arch !== "x64")
  throw new Error("Build the VPS release on Linux x64, outside the VPS.");
// Stage the release outside the checkout. Node finds a package by walking up
// from the importing file, so a release below the checkout's node_modules
// would load any runtime package missing from its own install from the
// checkout's development packages, and the smoke test would pass a release
// that fails on the server.
const output = await realpath(
  await mkdtemp(join(tmpdir(), "screenr-release-")),
);
process.on("exit", () => rmSync(output, { recursive: true, force: true }));
for (let parent = dirname(output); ; parent = dirname(parent)) {
  if (existsSync(join(parent, "node_modules")))
    throw new Error(
      `The release smoke test could load packages from ${join(parent, "node_modules")}. Set TMPDIR to a directory outside any checkout.`,
    );
  if (parent === dirname(parent)) break;
}
for (const path of releasePaths) {
  await cp(path, join(output, path), { recursive: true });
}
// Maintenance scripts need complete runtime packages. Install them before
// overlaying Next's traced output, which also contains generated external-module
// aliases under nested node_modules directories.
execFileSync("npm", ["ci", "--omit=dev", "--ignore-scripts"], {
  cwd: output,
  stdio: "inherit",
});
await cp(".next/standalone", output, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (source) =>
    !source
      .split("/")
      .some(
        (part) => [".cache", ".git"].includes(part) || part.startsWith(".env"),
      ),
});
await cp(".next/static", join(output, ".next/static"), { recursive: true });
async function check(directory: string): Promise<void> {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (
      !path.split("/").includes("node_modules") &&
      (item.name.startsWith(".env") || [".git", ".cache"].includes(item.name))
    )
      throw new Error(`Private path in release: ${path}`);
    if (item.isSymbolicLink()) {
      const target = await readlink(path);
      if (
        isAbsolute(target) ||
        relative(resolve(output), resolve(dirname(path), target)).startsWith(
          "..",
        )
      )
        throw new Error(`Escaping release link: ${path}`);
    } else if (item.isDirectory()) await check(path);
  }
}
await check(output);

if (!new URL(testDatabaseURL).pathname.endsWith("_test"))
  throw new Error("Release verification requires a dedicated test database.");
const releaseEnvironment: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  NODE_ENV: "production",
  NODE_OPTIONS: "--max-old-space-size=256",
  HOSTNAME: "127.0.0.1",
  PORT: "3057",
  TZ: "UTC",
  DATABASE_URL: testDatabaseURL,
  BETTER_AUTH_URL: "http://localhost:3057",
  BETTER_AUTH_SECRET: "release-smoke-test-only-never-used-in-production",
  EMAIL_TRANSPORT: "file",
  NEXT_TELEMETRY_DISABLED: "1",
};
// Like activation, migrate with the packaged command before starting. The
// sign-in route needs the auth tables, even in a fresh disposable database.
execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
  cwd: output,
  env: releaseEnvironment,
  stdio: "inherit",
});
const server = spawn(process.execPath, ["server.js"], {
  cwd: output,
  env: releaseEnvironment,
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "",
  finished = false,
  metadataBaseWarned = false;
for (const stream of [server.stdout, server.stderr])
  stream.on("data", (data) => {
    logs = (logs + data).slice(-8000);
    // Next prints this once per process when a page's social image URL has
    // no metadataBase, and resolves it against localhost instead (#819).
    if (String(data).includes("metadataBase property in metadata export"))
      metadataBaseWarned = true;
  });
const closed = new Promise<void>((resolve) =>
  server.on("exit", () => {
    finished = true;
    resolve();
  }),
);
try {
  let healthy = false;
  for (let attempt = 0; attempt < 60 && !finished; attempt++) {
    try {
      const response = await fetch("http://127.0.0.1:3057/api/health", {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok && (await response.json()).ok) {
        healthy = true;
        break;
      }
    } catch {
      /* Wait for startup within the bounded window. */
    }
    await delay(250);
  }
  if (!healthy || finished)
    throw new Error(`Packaged server health check failed.\n${logs}`);
  const login = await fetch("http://127.0.0.1:3057/login");
  if (!login.ok || !(await login.text()).includes("Send sign-in code"))
    throw new Error(`Packaged login page failed.\n${logs}`);
  // The login page renders without the auth handler. A signed-out session
  // request proves the sign-in route and its traced dependencies load.
  const session = await fetch("http://127.0.0.1:3057/api/auth/get-session");
  const sessionBody = await session.text();
  if (session.status !== 200 || sessionBody.trim() !== "null")
    throw new Error(
      `Packaged sign-in route failed: HTTP ${session.status} ${sessionBody.slice(0, 200)}\n${logs}`,
    );
  // Deployment's public checks require this plain link after activation
  // (#655), so a page without it would fail every deployment.
  const privacy = await fetch("http://127.0.0.1:3057/privacy");
  if (
    !privacy.ok ||
    !(await privacy.text()).includes('href="mailto:screenr@jubishop.com"')
  )
    throw new Error(
      `Packaged privacy page failed: /privacy answered HTTP ${privacy.status} without the plain href="mailto:screenr@jubishop.com" link that bin/deploy-ci requires.\n${logs}`,
    );
} finally {
  server.kill("SIGTERM");
  await Promise.race([closed, delay(5000, undefined, { ref: false })]);
  if (!finished) {
    server.kill("SIGKILL");
    await closed;
  }
}
// Checked after the server stops, so what it printed while rendering the
// pages above has arrived.
if (metadataBaseWarned)
  throw new Error(
    `Packaged server warned that metadataBase is not set, so its social image URLs would use localhost. Set metadataBase in src/app/layout.tsx.\n${logs}`,
  );
console.log(
  "Packaged production server, sign-in, privacy page, and database passed.",
);
const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
await writeFile(join(output, "REVISION"), revision + "\n");
// CI uploads the archive from the checkout's .cache. Keep only this one, so
// repeated packaging cannot fill the disk.
await mkdir(".cache", { recursive: true });
for (const name of await readdir(".cache"))
  if (/^screenr-[0-9a-f]+\.tar\.gz$/.test(name)) await rm(join(".cache", name));
const archive = `.cache/screenr-${revision}.tar.gz`;
execFileSync("tar", ["-czf", archive, "-C", output, "."], { stdio: "inherit" });
console.log(`Release: ${archive}`);
