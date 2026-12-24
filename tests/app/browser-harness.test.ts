import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { hang } from "./process-waits";

const execute = promisify(execFile);
const root = process.cwd();
// Starts the server on a free loopback port that leaves room for the three
// that follow it in a fixture block, and returns the port.
async function listenAtBlockStart(server: Server) {
  for (;;) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    if (port <= 65532) return port;
    await new Promise<void>((done) => server.close(() => done()));
  }
}
// Loads a module's export as a process started in the given checkout
// directory sees it.
async function load(cwd: string, module: string, name: string, env = {}) {
  const result = await execute(
    process.execPath,
    [
      "--import",
      resolve("node_modules/tsx/dist/loader.mjs"),
      "--input-type=module",
      "-e",
      `import { ${name} as value } from ${JSON.stringify(resolve(module))}; console.log(JSON.stringify(value));`,
    ],
    {
      cwd,
      env: {
        ...process.env,
        SCREENR_BROWSER_MODE: undefined,
        SCREENR_BROWSER_PORT: undefined,
        SCREENR_BROWSER_DATABASE: undefined,
        ...env,
      },
    },
  );
  return JSON.parse(result.stdout);
}
const playwrightConfig = (cwd: string, env = {}) =>
  load(cwd, "playwright.config.ts", "default", env);

test("browser runs refuse to reuse an unrelated server", async () => {
  const config = await playwrightConfig(root, { CI: "" });
  assert.equal(config.webServer.reuseExistingServer, false);
  assert.equal(
    config.webServer.stdout,
    "pipe",
    "build diagnostics must reach the caller",
  );
});

test("checkout directories derive their own browser ports below the ephemeral port ranges", async (t) => {
  const others = await Promise.all(
    Array.from({ length: 12 }, () =>
      mkdtemp(join(tmpdir(), "screenr-browser-config-")),
    ),
  );
  t.after(() =>
    Promise.all(
      others.map((other) => rm(other, { recursive: true, force: true })),
    ),
  );
  const configs = await Promise.all(
    [root, ...others].map((cwd) =>
      load(cwd, "scripts/browser-config.ts", "browserConfig"),
    ),
  );
  // Linux assigns outbound source ports and port-0 listeners from 32768
  // through 60999 by default, and macOS from 49152 through 65535, so another
  // socket could hold a fixture port there (#490).
  for (const config of configs)
    for (const port of [
      config.port,
      config.catalogPort,
      config.googlePort,
      config.appPort,
    ])
      assert.ok(port >= 1024 && port < 32768, `${config.root} derived ${port}`);
  // Two directories can derive the same ports, which the harness rejects as
  // in use, but the ports follow the directory.
  assert.ok(new Set(configs.map((config) => config.port)).size > 1);
  const playwright = await playwrightConfig(others[0]);
  assert.equal(playwright.use.baseURL, configs[1].baseURL);
  assert.equal(playwright.webServer.url, `${configs[1].baseURL}/login`);
});

test("browser configuration honors a port override", async () => {
  const config = await playwrightConfig(root, {
    SCREENR_BROWSER_PORT: "32100",
  });
  assert.equal(config.use.baseURL, "http://127.0.0.1:32100");
  assert.equal(config.webServer.url, "http://127.0.0.1:32100/login");
});

test("the advertised browser URL reaches its IPv4 listener without IPv6 fallback", async (t) => {
  const { createServer, get } = await import("node:http");
  const server = createServer((_request, response) => response.end("ready"));
  const port = await listenAtBlockStart(server);
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const config = await playwrightConfig(root, {
    SCREENR_BROWSER_PORT: String(port),
  });
  const body = await new Promise<string>((resolve, reject) => {
    const request = get(
      config.webServer.url,
      {
        family: 6,
        // Model localhost resolving to IPv6 first. The harness listens only
        // on IPv4, so its advertised address must not depend on DNS fallback.
        lookup: (_hostname, _options, callback) => callback(null, "::1", 6),
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve(body));
        response.on("error", reject);
      },
    );
    // Load can hold the test's own server up, so only a hang ends the wait.
    request.setTimeout(hang, () => request.destroy(new Error("No response")));
    request.on("error", reject);
  });
  assert.equal(body, "ready");
});

test("browser configuration rejects unsafe database and port settings", async () => {
  for (const [env, message] of [
    [
      {
        TEST_DATABASE_URL:
          "postgresql://localhost/screenr_test?host=example.com",
      },
      /loopback PostgreSQL test database/,
    ],
    [{ SCREENR_BROWSER_MODE: "typo" }, /SCREENR_BROWSER_MODE/],
    [{ SCREENR_BROWSER_PORT: "65533" }, /SCREENR_BROWSER_PORT/],
    [{ SCREENR_BROWSER_PORT: "1234.5" }, /SCREENR_BROWSER_PORT/],
    [{ SCREENR_BROWSER_PORT: "0" }, /SCREENR_BROWSER_PORT/],
    [
      { TEST_DATABASE_URL: "postgresql://localhost/screenr" },
      /loopback PostgreSQL test database/,
    ],
    [
      { TEST_DATABASE_URL: "postgresql://example.com/screenr_test" },
      /loopback PostgreSQL test database/,
    ],
    [{ SCREENR_BROWSER_DATABASE: "screenr" }, /separate database/],
    [
      { SCREENR_BROWSER_DATABASE: `screenr_browser_${"a".repeat(50)}_test` },
      /separate database/,
    ],
    [
      {
        TEST_DATABASE_URL: "postgresql://localhost/screenr_browser_same_test",
        SCREENR_BROWSER_DATABASE: "screenr_browser_same_test",
      },
      /separate database/,
    ],
  ] as const) {
    await assert.rejects(playwrightConfig(root, env), message);
  }
});

test("an occupied fixture port fails before contacting PostgreSQL", async (t) => {
  const occupied = createServer();
  const port = await listenAtBlockStart(occupied);
  t.after(() => new Promise<void>((done) => occupied.close(() => done())));
  // The refusal names this process as the holder when lsof is installed.
  const lsof = await execute("lsof", ["-v"], { timeout: hang }).then(
    () => true,
    (error) => {
      if (error.code !== "ENOENT") throw error;
      return false;
    },
  );
  // Each of the four ports must be checked before a database can be reset.
  for (const offset of [0, 1, 2, 3]) {
    await assert.rejects(
      execute(
        process.execPath,
        ["--import", "tsx", "scripts/browser-server.ts"],
        {
          env: {
            ...process.env,
            TEST_DATABASE_URL: "postgresql://127.0.0.1:1/unreachable_test",
            SCREENR_BROWSER_PORT: String(port - offset),
          },
          timeout: hang,
        },
      ),
      (error: Error) => {
        const refused =
          /Browser fixture port (\d+) is in use \(EADDRINUSE\)(.*)\. Stop its owner/.exec(
            error.message,
          );
        assert.ok(refused, error.message);
        // Another process can hold an earlier port of a later offset's block.
        if (offset === 0) assert.equal(refused[1], String(port));
        if (refused[1] === String(port)) {
          if (lsof)
            assert.match(
              refused[2],
              new RegExp(`^, held by .+ \\(PID ${process.pid}\\)$`),
            );
          else assert.equal(refused[2], "");
        }
        assert.doesNotMatch(error.message, /ECONNREFUSED/);
        return true;
      },
    );
  }
});

test("an occupied fixture port's refusal says nothing of its holder when lsof can't look", async (t) => {
  const occupied = createServer();
  const port = await listenAtBlockStart(occupied);
  t.after(() => new Promise<void>((done) => occupied.close(() => done())));
  const path = await mkdtemp(join(tmpdir(), "screenr-browser-lsof-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const refusal = (holder: string) => (error: Error) => {
    assert.ok(
      error.message.includes(
        `Browser fixture port ${port} is in use (EADDRINUSE)${holder}. Stop its owner`,
      ),
      error.message,
    );
    return true;
  };
  const start = () =>
    execute(
      process.execPath,
      ["--import", "tsx", "scripts/browser-server.ts"],
      {
        env: {
          ...process.env,
          PATH: path,
          TEST_DATABASE_URL: "postgresql://127.0.0.1:1/unreachable_test",
          SCREENR_BROWSER_PORT: String(port),
        },
        timeout: hang,
      },
    );
  await assert.rejects(start(), refusal(""), "without lsof");
  // lsof exits 1 both when it finds no socket and when it can't look, as in
  // a sandbox that hides processes, but prints an error only for the second.
  const lsof = join(path, "lsof");
  await writeFile(lsof, "#!/bin/sh\necho 'lsof: denied' >&2\nexit 1\n", {
    mode: 0o755,
  });
  await assert.rejects(start(), refusal(""), "with an lsof that fails");
  await writeFile(lsof, "#!/bin/sh\nexit 1\n");
  await assert.rejects(
    start(),
    refusal(", though lsof shows no process that holds it"),
    "with an lsof that finds no socket",
  );
});

test("a fixture port that fails for another reason names its error", async () => {
  // No port fails this way on demand, so the harness starts with a listen
  // that reports what a sandbox that forbids listening does.
  const denied = `import { Server } from "node:net";
    Server.prototype.listen = function () {
      process.nextTick(() => this.emit("error", Object.assign(
        new Error("listen EPERM: operation not permitted"), { code: "EPERM" })));
      return this;
    };`;
  await assert.rejects(
    execute(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        `data:text/javascript,${encodeURIComponent(denied)}`,
        "scripts/browser-server.ts",
      ],
      {
        env: {
          ...process.env,
          TEST_DATABASE_URL: "postgresql://127.0.0.1:1/unreachable_test",
        },
        timeout: hang,
      },
    ),
    (error: Error) => {
      assert.match(
        error.message,
        /Browser fixture port \d+ could not be reserved: listen EPERM/,
      );
      assert.doesNotMatch(error.message, /is in use/);
      return true;
    },
  );
});

test("standard and diagnostic browser commands select their mode despite inherited settings", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "screenr-browser-command-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({
      name: "browser-command-fixture",
      private: true,
      scripts: manifest.scripts,
    }),
  );
  await mkdir(join(directory, "node_modules/.bin"), { recursive: true });
  // Replace only the external Playwright executable; npm runs the real scripts.
  await writeFile(
    join(directory, "node_modules/.bin/playwright"),
    '#!/usr/bin/env node\nconsole.log("selected-mode=" + process.env.SCREENR_BROWSER_MODE);\n',
    { mode: 0o755 },
  );
  for (const [command, expected, inherited] of [
    ["test:browser", "production", "development"],
    ["test:browser:dev", "development", "production"],
  ]) {
    const { stdout } = await execute("npm", ["run", command], {
      cwd: directory,
      env: { ...process.env, SCREENR_BROWSER_MODE: inherited },
      timeout: hang,
    });
    assert.ok(stdout.includes(`selected-mode=${expected}`), stdout);
  }
});

test("the browser command rejects focused tests", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "screenr-browser-focus-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const path of [
    "package.json",
    "playwright.config.ts",
    "scripts/browser-config.ts",
    "scripts/checkout.ts",
    "scripts/failure-lines.ts",
    "tests/browser/failure-line-reporter.ts",
    "tests/browser/expected-failure-lines.ts",
  ]) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await copyFile(path, join(directory, path));
  }
  await symlink(resolve("node_modules"), join(directory, "node_modules"));
  const spec = join(directory, "tests/browser/focus.spec.ts");
  await mkdir(dirname(spec), { recursive: true });
  // Listing loads the real command and configuration without a build.
  const list = () =>
    execute("npm", ["run", "test:browser", "--", "--list"], {
      cwd: directory,
      env: {
        ...process.env,
        SCREENR_BROWSER_PORT: undefined,
        SCREENR_BROWSER_DATABASE: undefined,
      },
      timeout: hang,
    });
  const header = 'import { test } from "@playwright/test";\n';
  await writeFile(spec, `${header}test("ordinary", async () => {});\n`);
  assert.match((await list()).stdout, /Total: 1 test in 1 file/);
  for (const [focused, title] of [
    ['test.only("focused", async () => {});', "focused"],
    [
      'test.describe.only("focused group", () => {\n  test("inside", async () => {});\n});',
      "focused group",
    ],
  ]) {
    await writeFile(
      spec,
      `${header}test("ordinary", async () => {});\n${focused}\n`,
    );
    await assert.rejects(
      list(),
      (error: Error & { stdout?: string; stderr?: string }) => {
        const output = `${error.stdout}${error.stderr}`;
        assert.match(
          output,
          /focused with '\.only' is not allowed due to the 'forbidOnly' option in '[^']*playwright\.config\.ts'/,
        );
        assert.ok(output.includes(`"focus.spec.ts ${title}"`), output);
        return true;
      },
    );
  }
});

test("browser tests load server modules through the busy write retry", async () => {
  // A setup write through a server function fails when another write holds
  // the shared lock past its two-second bound, as on a loaded CI runner
  // (#725). Specs load server modules after the database fixture configures
  // them, with a dynamic import; only the fixture's own pool is left bare.
  const directory = resolve("tests/browser");
  const files = (await readdir(directory, { recursive: true }))
    .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
    .sort();
  let retried = 0;
  const bare: string[] = [];
  for (const file of files)
    for (const [, wrapped, module] of (
      await readFile(join(directory, file), "utf8")
    ).matchAll(
      /(retryBusyWrites\(\s*await\s+)?(?<!typeof\s+)\bimport\(\s*["']([^"']*\/src\/server\/[^"']*)["']/g,
    ))
      if (wrapped) retried += 1;
      else if (
        `${file} ${module}` !== "database-fixture.ts ../../src/server/db"
      )
        bare.push(`${file}: ${module}`);
  assert.ok(retried > 0);
  assert.deepEqual(bare, []);
});

// The URL argument of each call in `source` that may write to the API
// without the busy retry: one that names the API, or a request context's
// whose URL isn't a literal, since it could. A call inside retryBusyRequest
// passes.
function bareWrites(source: string) {
  const bare: string[] = [];
  for (const [, retried, request, target] of source.matchAll(
    /(retryBusyRequest\(\s*(?:async\s*)?\(\)\s*=>\s*[\w$.]*)?(\brequest\s*)?\.\s*(?:post|put|patch|delete|fetch)\(\s*([^,)]*)/g,
  ))
    if (
      !retried &&
      (target.includes("/api/screenr/") || (request && !/^["'`]/.test(target)))
    )
      bare.push(target.trim());
  return bare;
}

test("browser tests send API writes through the busy write retry", async () => {
  // A spec's API write takes the shared lock too, and once failed a spec's
  // setup as busy on a loaded CI runner (#868). Specs send them through
  // sendWrite or apiWrite in busy-writes.ts.
  const directory = resolve("tests/browser");
  const files = (await readdir(directory, { recursive: true }))
    .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
    .sort();
  const bare: string[] = [];
  for (const file of files)
    for (const target of bareWrites(
      await readFile(join(directory, file), "utf8"),
    ))
      bare.push(`${file}: ${target}`);
  assert.deepEqual(bare, []);
  assert.deepEqual(
    bareWrites(
      [
        'await page.request.post("/api/screenr/comment", { data });',
        "owner.request.put(\n  `/api/screenr/${action}`,\n  { data },\n);",
        'request.patch("/api/screenr/profile");',
        'api.delete("/api/screenr/comment");',
        'page.request.fetch("/api/screenr/comment", { method: "POST" });',
        "page.request.post(path, { data });",
        "retryBusyRequest(() =>\n  page.request.post(`/api/screenr/${action}`, { data }),\n);",
        'page.request.post("/api/auth/sign-out", { data: {} });',
        "page.request.delete(`${browserConfig.catalogURL}/failure`);",
        'path.searchParams.delete("since");',
        "await route.fetch();",
      ].join("\n"),
    ),
    [
      '"/api/screenr/comment"',
      "`/api/screenr/${action}`",
      '"/api/screenr/profile"',
      '"/api/screenr/comment"',
      '"/api/screenr/comment"',
      "path",
    ],
  );
});

test("browser tests each name their members apart", async () => {
  // Every spec in a run shares one database, where a second member with the
  // same name fails its test. CI's shards each have their own, so they miss
  // names that two shards share. Built names, such as `row${width}`, and
  // names passed through a spec's own helper aren't checked.
  const directory = resolve("tests/browser");
  const files = (await readdir(directory, { recursive: true }))
    .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
    .sort();
  const named = new Map<string, string>();
  const repeated: string[] = [];
  for (const file of files)
    for (const [, name] of (
      await readFile(join(directory, file), "utf8")
    ).matchAll(
      /\b(?:(?:signIn|join)\(\s*\w+,|(?:member|person)\()\s*["']([^"']+)["']/g,
    )) {
      const first = named.get(name);
      if (first) repeated.push(`${name}: ${first}, ${file}`);
      else named.set(name, file);
    }
  assert.ok(named.size > 0);
  assert.deepEqual(repeated, []);
});

// Modules that supply a spec's runtime `test` binding, including a whole
// Playwright import that could reach `test` through a namespace or default.
function testSources(source: string) {
  const modules: string[] = [];
  for (const [, clause, module] of source.matchAll(
    /^import\s+(?!type\s)([^;]*?)\s+from\s+["']([^"']+)["']/gm,
  )) {
    const named = (clause.match(/\{([^}]*)\}/)?.[1] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part && !part.startsWith("type "))
      .map((part) => part.split(/\s+as\s+/)[0]);
    const whole = clause
      .replace(/\{[^}]*\}/, "")
      .replace(/,/g, "")
      .trim();
    if (named.includes("test") || (whole && module === "@playwright/test"))
      modules.push(module);
  }
  return modules;
}

test("every browser spec takes test from the monitored fixture", async () => {
  // Playwright's test, the script guard, and the database or member fixtures
  // would skip the per-test page and hydration error check.
  const directory = resolve("tests/browser");
  const monitored = join(directory, "monitored-test");
  const specs = (await readdir(directory, { recursive: true }))
    .filter((path) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(path))
    .sort();
  assert.ok(specs.length > 0);
  const unmonitored: string[] = [];
  for (const spec of specs) {
    const file = join(directory, spec);
    const sources = testSources(await readFile(file, "utf8"));
    if (
      sources.length !== 1 ||
      resolve(dirname(file), sources[0]) !== monitored
    )
      unmonitored.push(`${spec}: ${sources.join(", ") || "no test import"}`);
  }
  assert.deepEqual(unmonitored, []);
  assert.deepEqual(
    testSources(
      [
        'import { expect, type Page } from "@playwright/test";',
        'import { test as base } from "./member-fixture";',
        'import type { test } from "./database-fixture";',
        'import * as playwright from "@playwright/test";',
        'import {\n  monitorErrors,\n  test,\n} from "./monitored-test";',
      ].join("\n"),
    ),
    ["./member-fixture", "@playwright/test", "./monitored-test"],
  );
});
