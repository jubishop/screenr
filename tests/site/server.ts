import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { failureRecord } from "../../scripts/failure-lines";
import { hang } from "../app/process-waits";
import { testDatabaseURL } from "../app/social-fixture";

// The web service's program, as a release runs it. It answers for production's
// public origin, so the links and cookies it writes are the ones members get,
// while requests reach it on a free local port.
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
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      TZ: "UTC",
      DATABASE_URL: testDatabaseURL,
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
      EMAIL_TRANSPORT: "file",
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
  // sends for a request to the public origin.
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
    child.kill("SIGTERM");
    const [code] = await closed;
    assert.equal(code, 0, `The site did not stop cleanly:\n${logs}`);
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
  };
}
