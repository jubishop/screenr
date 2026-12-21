import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import "./social-fixture";
import { hang } from "./process-waits";

const execute = promisify(execFile);

test("migration rejects an invalid SQL filename before applying domain changes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "screenr-migration-"));
  try {
    await mkdir(join(directory, "scripts"));
    await mkdir(join(directory, "db"));
    await cp("scripts/migrate.ts", join(directory, "scripts/migrate.ts"));
    await cp("src", join(directory, "src"), { recursive: true });
    await symlink(
      resolve("node_modules"),
      join(directory, "node_modules"),
      "dir",
    );
    await writeFile(join(directory, "package.json"), '{"type":"module"}');
    // A valid pending migration must not run before the filename check.
    await writeFile(join(directory, "db/999-review-probe.sql"), "SELECT 1/0;");
    await writeFile(join(directory, "db/invalid.sql"), "SELECT 1;");
    // Each migration run inherits the test database and auth settings from the
    // shared fixture.
    const result = await execute(
      process.execPath,
      ["--import", "tsx", "scripts/migrate.ts"],
      {
        cwd: directory,
        timeout: hang,
      },
    ).then(
      () => assert.fail("Invalid migration filenames must reject the release."),
      (error: Error & { stderr: string }) => error,
    );
    assert.match(result.stderr, /invalid.sql/);
    assert.doesNotMatch(result.stderr, /division by zero/);
    await rm(join(directory, "db/invalid.sql"));
    await rm(join(directory, "db/999-review-probe.sql"));
    const recovered = await execute(
      process.execPath,
      ["--import", "tsx", "scripts/migrate.ts"],
      {
        cwd: directory,
        timeout: hang,
      },
    );
    assert.match(recovered.stdout, /Database migrations applied/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
