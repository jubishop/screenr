import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { NextRequest } from "next/server";
import config from "../../next.config";
import { proxy } from "../../src/proxy";
import { hang } from "./process-waits";

const execute = promisify(execFile);

// Every value a response carries for a header, without Node's merging.
function values(rawHeaders: string[], name: string) {
  const found: string[] = [];
  for (let index = 0; index < rawHeaders.length; index += 2)
    if (rawHeaders[index].toLowerCase() === name.toLowerCase())
      found.push(rawHeaders[index + 1]);
  return found;
}

test(
  "CI runs the Caddy release pinned to match production",
  {
    skip:
      process.env.GITHUB_ACTIONS !== "true" &&
      "only CI installs the pinned release",
  },
  async () => {
    const pin = /^FROM caddy:(\d+\.\d+\.\d+)@sha256:[0-9a-f]{64}$/m.exec(
      await readFile("ops/ci-caddy/Dockerfile", "utf8"),
    );
    assert.ok(pin, "Pin the Caddy image by release tag and digest");
    const { stdout } = await execute("caddy", ["version"]);
    assert.equal(stdout.split(" ")[0], `v${pin[1]}`);
  },
);

test("production proxy serves screenr.club and preserves old shared links", async (t) => {
  await execute("caddy", ["version"]);
  const directory = await mkdtemp(join(tmpdir(), "screenr-proxy-"));
  // After hooks run in the order they were added, and Caddy writes in its
  // folder until it exits, so one hook stops it before removing the folder.
  let stopCaddy = async () => {};
  t.after(async () => {
    await stopCaddy();
    await rm(directory, { recursive: true, force: true });
  });
  // Only the external application and TLS certificate are fixtures. Run the
  // actual Caddy routes, security headers, and forwarded-address configuration.
  // The fixture sends the app's own headers: next.config.ts's, and those
  // src/proxy.ts adds.
  const routes = await config.headers!();
  const app = [
    ...routes
      .find(({ source }) => source === "/:path*")!
      .headers.map(({ key, value }) => [key, value]),
  ];
  const added = (path: string) => {
    const { headers } = proxy(new NextRequest(`https://screenr.club${path}`));
    return ["Content-Security-Policy", "X-Robots-Tag"].flatMap((name) => {
      const value = headers.get(name);
      return value === null ? [] : [[name, value]];
    });
  };
  // Each request's policy has its own nonce, so the checks read this one.
  const sent = new Map(
    ["/", "/api/health"].map((path) => [path, [...app, ...added(path)]]),
  );
  const upstream = createServer((req, res) => {
    for (const [name, value] of sent.get(req.url!) ?? app)
      res.setHeader(name, value);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ path: req.url, headers: req.headers }));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(() => new Promise<void>((done) => upstream.close(() => done())));
  const upstreamAddress = upstream.address();
  assert.ok(upstreamAddress && typeof upstreamAddress !== "string");

  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((done) => reservation.close(() => done()));

  const certificate = join(directory, "certificate.pem");
  const key = join(directory, "certificate.key");
  await execute("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=screenr.club",
    "-addext",
    "subjectAltName=DNS:screenr.club,DNS:screenr.jubishop.com",
    "-keyout",
    key,
    "-out",
    certificate,
  ]);
  const configuration = (await readFile("ops/Caddyfile", "utf8"))
    .replace(/^([a-z.-]+) \{/gm, `https://$1:${port} {`)
    .replace(/\/etc\/caddy\/certs\/[a-z-]+\.pem/g, certificate)
    .replace(/\/etc\/caddy\/certs\/[a-z-]+\.key/g, key)
    .replace("127.0.0.1:3060", `127.0.0.1:${upstreamAddress.port}`);
  const configPath = join(directory, "Caddyfile");
  await writeFile(
    configPath,
    `{
    admin off
    auto_https disable_redirects
    default_bind 127.0.0.1
  }
${configuration}`,
  );
  const caddy = spawn(
    "caddy",
    ["run", "--config", configPath, "--adapter", "caddyfile"],
    {
      env: {
        ...process.env,
        XDG_DATA_HOME: directory,
        XDG_CONFIG_HOME: directory,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const closed = once(caddy, "close");
  let logs = "";
  caddy.stderr.on("data", (chunk) => {
    logs += chunk;
  });
  stopCaddy = async () => {
    caddy.kill("SIGTERM");
    await closed;
  };
  const ca = await readFile(certificate);
  async function get(host: string, path: string) {
    return new Promise<{
      status: number | undefined;
      headers: import("node:http").IncomingHttpHeaders;
      rawHeaders: string[];
      body: string;
    }>((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          servername: host,
          ca,
          path,
          headers: {
            Host: host,
            "CF-Connecting-IP": "192.0.2.10",
            "X-Forwarded-For": "198.51.100.20",
            "X-Real-IP": "198.51.100.20",
          },
        },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            body += chunk;
          });
          response.on("end", () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              rawHeaders: response.rawHeaders,
              body,
            }),
          );
        },
      );
      req.setTimeout(hang, () =>
        req.destroy(new Error("Proxy request timed out")),
      );
      req.on("error", reject);
      req.end();
    });
  }
  // Load can hold Caddy's start for many seconds, so only a hang or its exit
  // ends the wait for it to answer.
  const deadline = Date.now() + hang;
  for (;;) {
    if (caddy.exitCode !== null) assert.fail(logs);
    try {
      await get("screenr.jubishop.com", "/api/health");
      break;
    } catch {
      assert.ok(Date.now() < deadline, `Caddy did not start: ${logs}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  await t.test(
    "new host reaches the app with each of the app's headers once and client IP headers",
    async () => {
      const response = await get("screenr.club", "/api/health");
      assert.equal(response.status, 200);
      const headers = sent.get("/api/health")!;
      assert.ok(headers.some(([name]) => name === "X-Robots-Tag"));
      for (const [name, value] of headers)
        assert.deepEqual(values(response.rawHeaders, name), [value], name);
      const body = JSON.parse(response.body);
      assert.equal(body.path, "/api/health");
      assert.equal(body.headers.host, "screenr.club");
      assert.equal(body.headers["x-forwarded-for"], "192.0.2.10");
      assert.equal(body.headers["x-real-ip"], "192.0.2.10");
      // Caddy leaves the landing page to search engines, as the app does.
      const landing = await get("screenr.club", "/");
      assert.deepEqual(values(landing.rawHeaders, "X-Robots-Tag"), []);
    },
  );
  await t.test(
    "old invitation and title URLs redirect without losing path or query",
    async () => {
      for (const path of [
        `/join/${"a".repeat(43)}?source=friend%20chat`,
        "/titles/tv/108978?tab=conversation&from=friend",
        "//example.invalid/path?next=https%3A%2F%2Fexample.invalid",
      ]) {
        const response = await get("screenr.jubishop.com", path);
        assert.equal(response.status, 308);
        assert.equal(response.headers.location, `https://screenr.club${path}`);
        for (const [name, value] of [
          ["Referrer-Policy", "no-referrer"],
          ["Cache-Control", "no-store"],
          ["X-Robots-Tag", "noindex, nofollow, noarchive"],
        ])
          assert.deepEqual(values(response.rawHeaders, name), [value], name);
      }
    },
  );
});
