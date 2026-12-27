import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { useDatabase, setup, db, testDatabaseURL } from "./social-fixture";
import { hang } from "./process-waits";
useDatabase();

// A real backup and restore check against the test server
// (docs/deployment.md#encrypted-backups-and-restore-check). The deploy kit's
// host-job dumps the test database and restores it into a scratch database
// with its own PostgreSQL commands and flags, and runs the backup setting's
// verifyQuery there, so a schema, query, or flag change that breaks restoring
// fails here before the weekly production check. Project Starter tests the
// job's storage retries, failures, and alerts. Here restic and the host's
// paths and connection are the boundary. Production restores as the
// non-superuser screenr role, which is the test server's superuser, so this
// cannot catch a restore that needs more privilege than that role has.

const execute = promisify(execFile);
const kit = "ops/vps-service";
// The kit's settings.json as bin/install-deploy-kit installs it, without the
// settings that only the repository's own commands read.
const installedSettings = (
  await execute(
    "python3",
    [
      "-B",
      "-c",
      "import pathlib, _vps_service; print(_vps_service.settings_text(pathlib.Path('.project-starter.json').read_text()))",
    ],
    { env: { ...process.env, PYTHONPATH: "bin" } },
  )
).stdout;
const settings = JSON.parse(installedSettings);

// The repository keeps the one snapshot that the backup uploads.
const restic = `#!/bin/sh
case $1 in
backup) for last; do :; done; cp "$FIXTURE$last" "$FIXTURE/snapshot" ;;
snapshots) printf '[{"short_id":"fixture","time":"%s"}]' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" ;;
dump) cat "$FIXTURE/snapshot" ;;
esac
`;

const directories: string[] = [];
after(() =>
  Promise.all(
    directories.map((path) => rm(path, { recursive: true, force: true })),
  ),
);

// Production runs PostgreSQL's client commands from the server's major
// release, where Debian installs them, and so does this test: from there,
// from Homebrew's formula for that release, or else from PATH.
async function clientCommands(major: string) {
  const onPath = (
    await execute("sh", ["-c", "command -v pg_dump || true"])
  ).stdout.trim();
  for (const directory of [
    `/usr/lib/postgresql/${major}/bin`,
    `${process.env.HOMEBREW_PREFIX || "/opt/homebrew"}/opt/postgresql@${major}/bin`,
    ...(onPath ? [dirname(onPath)] : []),
  ]) {
    const version = await execute(join(directory, "pg_dump"), [
      "--version",
    ]).then(
      ({ stdout }) => /\(PostgreSQL\) (\d+)/.exec(stdout)?.[1],
      () => undefined,
    );
    if (version === major) return directory;
  }
  throw new Error(
    `The backup round trip needs PostgreSQL ${major}'s pg_dump, pg_restore, psql, createdb, and dropdb, in /usr/lib/postgresql/${major}/bin, Homebrew's postgresql@${major}, or on PATH.`,
  );
}

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

test("a backup restores through the weekly restore check", async () => {
  await setup();
  const profiles = (
    await db.query("SELECT count(*)::int AS count FROM profile")
  ).rows[0].count;
  assert.ok(profiles > 0);
  const server = new URL(testDatabaseURL);
  const major = String(
    Math.floor(
      Number(
        (await db.query("SHOW server_version_num")).rows[0].server_version_num,
      ) / 10000,
    ),
  );
  assert.equal(settings.backup.postgresql.version, Number(major));
  const binaries = await clientCommands(major);
  // A directory that stands in for the host's root: the kit finds it from its
  // own installed path.
  const host = await mkdtemp(join(tmpdir(), "screenr-backup-"));
  directories.push(host);
  const installed = join(host, "usr/local/lib/screenr-deploy");
  const workspace = join(host, "var/lib/screenr-backup");
  await mkdir(installed, { recursive: true });
  await mkdir(workspace, { recursive: true });
  for (const name of await readdir(kit))
    if (name !== "__pycache__")
      await copyFile(join(kit, name), join(installed, name));
  await writeFile(join(installed, "settings.json"), installedSettings);
  const program = async (path: string, content: string) => {
    await mkdir(dirname(join(host, path)), { recursive: true });
    await writeFile(join(host, path), content);
    await chmod(join(host, path), 0o700);
  };
  await program("usr/local/bin/restic", restic);
  // Each PostgreSQL command reaches the test server and the stand-in host's
  // files, and dumps the test database for production's.
  for (const command of ["pg_dump", "pg_restore", "psql", "createdb", "dropdb"])
    await program(
      `usr/lib/postgresql/${major}/bin/${command}`,
      `#!/bin/sh
for arg; do
    shift
    case $arg in
    --file=/var/*) arg=--file=${quoted(host)}\${arg#--file=} ;;
    /var/*) arg=${quoted(host)}$arg ;;
    screenr) arg=${quoted(server.pathname.slice(1))} ;;
    esac
    set -- "$@" "$arg"
done
PGHOST=${quoted(server.hostname)} PGPORT=${quoted(server.port || "5432")} \\
    PGUSER=${quoted(decodeURIComponent(server.username))} PGPASSWORD=${quoted(decodeURIComponent(server.password))} \\
    exec ${quoted(binaries)}/${command} "$@"
`,
    );
  const run = (job: string) => {
    const result = execute(
      "python3",
      ["-I", join(installed, "host-job"), job],
      {
        env: { ...process.env, FIXTURE: host },
        // Dropping a database waits for a checkpoint, which can take many
        // seconds on a busy machine. Only a hang reaches this bound.
        timeout: hang,
      },
    );
    return { result, pid: result.child.pid };
  };
  const databases = async (name: string) =>
    (
      await db.query(
        "SELECT count(*)::int AS count FROM pg_database WHERE datname=$1",
        [name],
      )
    ).rows[0].count;

  await run("backup").result;
  assert.ok((await stat(join(host, "snapshot"))).size > 0);

  const restore = run("restore-check");
  // The restore check names its scratch database after its own process.
  const scratch = `screenr_restore_check_${restore.pid}`;
  try {
    const { stdout } = await restore.result;
    // verifyQuery reads core tables and an access function, and counts only
    // the restored profiles.
    for (const read of ["comment", "screenr_can_read", "profile"])
      assert.match(settings.backup.verifyQuery, new RegExp(`\\b${read}\\b`));
    assert.match(
      stdout,
      new RegExp(`^backup\\.verifyQuery returned ${profiles}\\.$`, "m"),
    );
    assert.match(stdout, /^Restore check passed: /m);
    // Both jobs remove their dumps, and the check drops its database.
    assert.deepEqual(await readdir(workspace), []);
    assert.equal(await databases(scratch), 0);
  } finally {
    if (await databases(scratch))
      await db.query(`DROP DATABASE "${scratch}" WITH (FORCE)`);
  }
});
