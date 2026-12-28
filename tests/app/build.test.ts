import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { hang } from "./process-waits";

// Next is the external process boundary, so a stand-in prints what a real
// build does, in CI's colors: the cache notice of every CI build, then what
// the case adds. The Turbopack summary has the form that #809's Edge Runtime
// warnings took.
const next = `
console.log('▲ Fake Next build');
console.log('\\x1b[33m\\x1b[1m⚠\\x1b[22m\\x1b[39m No build cache found. Please configure build caching for faster rebuilds.');
if (process.argv[2] !== 'build') throw new Error('Expected a build');
if (process.env.FAKE_BUILD === 'fail') process.exit(23);
if (process.env.FAKE_BUILD === 'warning') console.log('\\x1b[33m\\x1b[1m⚠\\x1b[22m\\x1b[39m Fake Next warning');
if (process.env.FAKE_BUILD === 'turbopack') console.warn([
  'Turbopack build encountered 1 warning:',
  './src/server/log.ts:2:1',
  "\\x1b[1m\\x1b[33mWarning\\x1b[39m: A Node.js module is loaded ('node:crypto' at line 2) which is not supported in the Edge Runtime.\\x1b[22m",
  '    Learn More: https://nextjs.org/docs/messages/node-module-in-edge-runtime',
  '',
].join('\\n'));
`;

test("the production build fails when Next fails or prints an unlisted warning", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "screenr-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "node_modules/next/dist/bin"), { recursive: true });
  await writeFile(join(root, "node_modules/next/dist/bin/next"), next);
  async function build(kind: string) {
    const child = spawn(
      process.execPath,
      [
        "--import",
        resolve("node_modules/tsx/dist/loader.mjs"),
        resolve("scripts/build.ts"),
      ],
      {
        cwd: root,
        env: { ...process.env, FAKE_BUILD: kind },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: hang,
      },
    );
    const output = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => (output.stdout += chunk));
    child.stderr.on("data", (chunk) => (output.stderr += chunk));
    const [code] = await once(child, "close");
    // The build's own output always prints.
    assert.match(output.stdout, /^▲ Fake Next build$/m);
    return { code, errors: output.stderr };
  }
  // The allowed cache notice alone passes.
  assert.deepEqual(await build("clean"), { code: 0, errors: "" });
  assert.deepEqual(await build("fail"), {
    code: 1,
    errors: "The production build failed.\n",
  });
  const warned = await build("warning");
  assert.equal(warned.code, 1);
  assert.match(
    warned.errors,
    /^The production build printed warnings, which fail it:\n⚠ Fake Next warning\n$/,
  );
  const turbopack = await build("turbopack");
  assert.equal(turbopack.code, 1);
  assert.match(
    turbopack.errors,
    /printed warnings, which fail it:\nTurbopack build encountered 1 warning:\n\.\/src\/server\/log\.ts:2:1 Warning: A Node\.js module is loaded \('node:crypto' at line 2\)/,
  );
});
