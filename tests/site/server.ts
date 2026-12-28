import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants, existsSync } from "node:fs";
import { cp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { failureRecord } from "../../scripts/failure-lines";
import { hang } from "../app/process-waits";
import { testDatabaseURL } from "../app/social-fixture";

// The production build's server, as a release runs it: Next's standalone
// output with the static files and public folder beside it, in a copy, so
// packaging finds the build untouched. It answers for
// production's public origin, so the links and cookies it writes are the ones
// members get, while requests reach it on a free local port.
export const origin = "https://screenr.club";

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  server.close();
  await once(server, "close");
  return address.port;
}

export async function startSite() {
  assert.ok(
    existsSync(".next/standalone/server.js"),
    "Run npm run build before the site tests.",
  );
  const directory = ".next/site-test";
  await rm(directory, { recursive: true, force: true });
  for (const [from, to] of [
    [".next/standalone", directory],
    [".next/static", `${directory}/.next/static`],
    ["public", `${directory}/public`],
  ])
    await cp(from, to, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    });
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      TZ: "UTC",
      DATABASE_URL: testDatabaseURL,
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
      EMAIL_TRANSPORT: "file",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  let logs = "";
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (chunk) => {
      logs += chunk;
    });

  // Requests one path without following a redirect, with the headers Caddy
  // sends for a request to the public origin. Next builds its own URLs from
  // them, so a rewrite can work without them and fail in production.
  const request = (
    path: string,
    headers: Record<string, string>,
    init: RequestInit = {},
  ) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      redirect: "manual",
      headers: {
        Host: new URL(origin).host,
        "X-Forwarded-Host": new URL(origin).host,
        "X-Forwarded-Proto": "https",
        "X-Forwarded-For": "192.0.2.1",
        ...headers,
      },
      signal: AbortSignal.timeout(hang),
      ...init,
    });
  const get = (path: string, headers: Record<string, string> = {}) =>
    request(path, headers);
  const post = (
    path: string,
    data: unknown,
    headers: Record<string, string> = {},
  ) =>
    request(
      path,
      { "Content-Type": "application/json", ...headers },
      { method: "POST", body: JSON.stringify(data) },
    );

  async function stop() {
    // On SIGTERM the server waits for the connections that fetch keeps open.
    child.kill("SIGKILL");
    await closed;
    await rm(directory, { recursive: true, force: true });
  }

  const deadline = Date.now() + hang;
  for (;;) {
    if (child.exitCode !== null) assert.fail(`The site stopped:\n${logs}`);
    try {
      if ((await get("/api/health")).ok) break;
    } catch {
      // It isn't listening yet.
    }
    if (Date.now() > deadline) {
      await stop();
      assert.fail(`The site did not start:\n${logs}`);
    }
    await setTimeout(50);
  }

  return {
    get,
    post,
    stop,
    // The failure lines the server printed, which no test here expects.
    failures: () => logs.split("\n").filter((line) => failureRecord(line)),
    logs: () => logs,
  };
}
