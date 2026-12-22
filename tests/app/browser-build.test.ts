import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { Client } from "pg";
import type { browserConfig } from "../../scripts/browser-config";
import { hang } from "./process-waits";

const execute = promisify(execFile);
const loader = resolve("node_modules/tsx/dist/loader.mjs");
const harness = resolve("scripts/browser-server.ts");
// Each harness start usually takes under a second, but in a parallel run one
// stalled for over 10 seconds while test-database setup waited for PostgreSQL
// checkpoints (#427). The test waits for the harness's own signals instead of
// a deadline, and the hang bound only ends a run that hangs.

test("the browser command builds current checkout sources before serving and stops on build failure or warning", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "screenr-browser-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = {
    ...process.env,
    SCREENR_BROWSER_MODE: undefined,
    SCREENR_BROWSER_PORT: undefined,
    SCREENR_BROWSER_DATABASE: undefined,
  };
  // The first port of the harness's block, or undefined for the block that
  // the folder's path derives, and the harness's configuration on that block.
  let block: string | undefined;
  async function configure() {
    const { stdout } = await execute(
      process.execPath,
      [
        "--import",
        loader,
        "--input-type=module",
        "-e",
        `import {browserConfig} from ${JSON.stringify(resolve("scripts/browser-config.ts"))}; console.log(JSON.stringify(browserConfig));`,
      ],
      { cwd: root, env: { ...env, SCREENR_BROWSER_PORT: block } },
    );
    return JSON.parse(stdout) as typeof browserConfig;
  }
  let config = await configure();
  // Hold the last port the harness reserves in the derived block, so every
  // run of this test starts on a busy block (#968).
  const holder = createServer();
  t.after(() => holder.close());
  holder.listen(config.appPort, "127.0.0.1");
  await once(holder, "listening").catch((error) => {
    // Another process holds the port already, which serves as well.
    if (error.code !== "EADDRINUSE") throw error;
  });
  t.after(async () => {
    const url = new URL(config.databaseURL);
    url.pathname = "/postgres";
    const admin = new Client({ connectionString: url.href });
    try {
      await admin.connect();
      await admin.query(`DROP DATABASE IF EXISTS "${config.databaseName}"`);
    } finally {
      await admin.end();
    }
  });
  await mkdir(join(root, "node_modules/next/dist/bin"), { recursive: true });
  await mkdir(join(root, ".next"));
  await mkdir(join(root, "public"));
  const record = `fs.appendFileSync('calls.jsonl', JSON.stringify({mode, source, cwd:process.cwd(), nodeEnv:process.env.NODE_ENV,
  database: new URL(process.env.DATABASE_URL).pathname, origin:process.env.BETTER_AUTH_URL,
  catalog:process.env.SCREENR_TEST_TMDB_URL, test:process.env.SCREENR_BROWSER_TEST,
  token:process.env.TMDB_READ_TOKEN, email:process.env.EMAIL_TRANSPORT, sentry:process.env.SENTRY_DSN})+'\\n');`;
  const standalone = `
const fs = require('node:fs');
const mode = 'start';
const source = fs.readFileSync('.next/standalone/.next/static/source','utf8');
require('node:assert/strict').equal(fs.readFileSync('.next/standalone/public/source','utf8'), source);
${record}
require('node:http').createServer((req,res) => res.end(source)).listen(Number(process.env.PORT), process.env.HOSTNAME, () => console.log('Fake Next ready'));
`;
  // Next is the external process boundary. All project resource ownership,
  // fixture setup, environment preparation, and lifecycle logic stays real.
  // Each build prints, in CI's colors, the cache notice every CI build
  // prints. A "warning" build adds a warning of Next's own, and a "turbopack"
  // build Turbopack's warning summary, in the form #809's Edge Runtime
  // warnings took.
  await writeFile(
    join(root, "node_modules/next/dist/bin/next"),
    `
const fs = require('node:fs');
const mode = process.argv[2];
const source = fs.readFileSync('source.txt', 'utf8');
${record}
if (mode === 'build') {
  console.log('▲ Fake Next build');
  console.log('\\x1b[33m\\x1b[1m⚠\\x1b[22m\\x1b[39m No build cache found. Please configure build caching for faster rebuilds.');
  if (source === 'fail') process.exit(23);
  if (source === 'warning') console.log('\\x1b[33m\\x1b[1m⚠\\x1b[22m\\x1b[39m Fake Next warning');
  if (source === 'turbopack') console.warn([
    'Turbopack build encountered 1 warning:',
    './src/server/log.ts:2:1',
    "\\x1b[1m\\x1b[33mWarning\\x1b[39m: A Node.js module is loaded ('node:crypto' at line 2) which is not supported in the Edge Runtime.\\x1b[22m",
    '    Learn More: https://nextjs.org/docs/messages/node-module-in-edge-runtime',
    '',
    'Import traces:',
    '  Edge Instrumentation:',
    '    ./src/server/log.ts',
    '    ./src/instrumentation.ts',
    '',
  ].join('\\n'));
  fs.writeFileSync('.next/BUILD_ID', source);
  fs.mkdirSync('.next/static', {recursive:true});
  fs.writeFileSync('.next/static/source', source);
  fs.mkdirSync('.next/standalone', {recursive:true});
  fs.writeFileSync('.next/standalone/server.js', ${JSON.stringify(standalone)});
} else if (mode === 'dev') {
  const port = Number(process.argv[process.argv.indexOf('--port')+1]);
  require('node:http').createServer((req,res) => res.end(fs.readFileSync('.next/BUILD_ID','utf8'))).listen(port,'127.0.0.1', () => console.log('Fake Next ready'));
} else { throw new Error('Standalone output requires its generated server'); }
`,
  );
  // The mode of each fake Next call so far.
  const calls: string[] = [];
  // Runs the harness, and again on another block when a port of its block is
  // busy: no one chose this folder's block, and any process on the machine
  // can hold one of its ports. The harness itself refuses a busy block.
  async function run(source: string, mode?: string) {
    let result = await runOnBlock(source, mode);
    for (let busy = 1; result === undefined; busy += 1) {
      assert.ok(busy < 10, `${busy} port blocks in a row were busy`);
      // The next block down stays below the ephemeral port ranges.
      block = String(config.port - 4);
      config = await configure();
      result = await runOnBlock(source, mode);
    }
    const lines = (await readFile(join(root, "calls.jsonl"), "utf8"))
      .trim()
      .split("\n");
    for (const line of lines.slice(calls.length)) {
      const call = JSON.parse(line);
      calls.push(call.mode);
      assert.equal(call.cwd, config.root);
      assert.equal(
        call.nodeEnv,
        call.mode === "dev" ? "development" : "production",
      );
      assert.equal(call.database, `/${config.databaseName}`);
      assert.equal(call.origin, config.baseURL);
      assert.equal(call.catalog, config.catalogURL);
      assert.equal(call.test, "1");
      assert.equal(call.token, "");
      assert.equal(call.sentry, "");
      assert.equal(call.email, "file");
    }
    return result;
  }
  // Returns what the harness served, or its logs when the build should stop
  // it, or undefined when it refused a busy port.
  async function runOnBlock(source: string, mode?: string) {
    await writeFile(join(root, "source.txt"), source);
    await writeFile(join(root, "public/source"), source);
    const child = spawn(process.execPath, ["--import", loader, harness], {
      cwd: root,
      env: {
        ...env,
        SCREENR_BROWSER_MODE: mode,
        SCREENR_BROWSER_PORT: block,
        TMDB_READ_TOKEN: "inherited-private-sentinel",
        SENTRY_DSN: "https://inherited-key@sentry.example.test/1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let logs = "";
    child.stdout.on("data", (chunk) => {
      logs += chunk;
    });
    child.stderr.on("data", (chunk) => {
      logs += chunk;
    });
    // "close" follows the exit once every output stream has ended, so the
    // logs are complete.
    const closed = once(child, "close");
    // Settles true once the output matches every pattern, or false once the
    // harness has exited without that.
    const signaled = (...patterns: RegExp[]) =>
      new Promise<boolean>((settle, reject) => {
        const timer = setTimeout(
          () =>
            reject(new Error(`Browser fixture hung for ${hang} ms: ${logs}`)),
          hang,
        );
        const finish = (matched: boolean) => {
          clearTimeout(timer);
          settle(matched);
        };
        const check = () => {
          if (patterns.every((pattern) => pattern.test(logs))) finish(true);
        };
        child.stdout.on("data", check);
        child.stderr.on("data", check);
        closed.then(() => finish(false), reject);
        check();
      });
    // The harness announces its fixture once its proxy listens.
    const announced = /^Browser fixture: /m;
    // A build that fails or warns stops the harness.
    const stops = ["fail", "warning", "turbopack"].includes(source);
    try {
      // With the proxy and the fake Next both listening, /login answers.
      const ready = await signaled(
        announced,
        ...(stops ? [] : [/^Fake Next ready$/m]),
      );
      if (
        !ready &&
        /Browser fixture port \d+ is in use \(EADDRINUSE\)/.test(logs)
      )
        return;
      if (stops) {
        if (ready) throw new Error(`Failed build kept serving: ${logs}`);
        const [code] = await closed;
        assert.equal(code, 1, logs);
        return logs;
      }
      if (!ready)
        throw new Error(`Browser fixture stopped before it was ready: ${logs}`);
      const response = await fetch(config.baseURL + "/login", {
        signal: AbortSignal.timeout(hang),
      });
      assert.ok(response.ok, `/login answered ${response.status}: ${logs}`);
      return await response.text();
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGTERM");
      await closed;
    }
  }
  await writeFile(join(root, ".next/BUILD_ID"), "stale");
  assert.equal(await run("first"), "first");
  // The harness refused the folder's own block rather than leave it itself.
  if (holder.listening) assert.notEqual(block, undefined);
  assert.equal(await run("edited"), "edited");
  assert.equal(await run("diagnostic", "development"), "edited");
  assert.match(await run("fail"), /production build failed/i);
  // A warning fails the build, named in the error, while the build's own
  // output still prints. The allowed cache notice, which the builds above
  // printed too, isn't named.
  const warned = await run("warning");
  assert.match(warned, /^▲ Fake Next build$/m);
  assert.match(
    warned,
    /production build printed warnings.*:\n⚠ Fake Next warning$/im,
  );
  assert.match(
    await run("turbopack"),
    /production build printed warnings.*:\nTurbopack build encountered 1 warning:\n\.\/src\/server\/log\.ts:2:1 Warning: A Node\.js module is loaded \('node:crypto' at line 2\)/i,
  );
  assert.deepEqual(calls, [
    "build",
    "start",
    "build",
    "start",
    "dev",
    "build",
    "build",
    "build",
  ]);
});
