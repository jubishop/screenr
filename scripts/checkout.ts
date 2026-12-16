import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

// Every process in a checkout, including harness processes and Playwright
// workers, derives the same identity from the checkout's canonical path, even
// when the checkout is reached through a symlink. Concurrent checkouts on one
// machine therefore select separate ports and test databases.
export const checkoutRoot = realpathSync(process.cwd());
const identity = (root: string) =>
  createHash("sha256").update(root).digest("hex");
export const checkoutIdentity = identity(checkoutRoot);

// The application tests', the browser tests', and the synthetic circles'
// (scripts/synthetic-circles.ts) databases.
const kinds = ["app", "browser", "perf"] as const;
export function checkoutDatabase(
  kind: (typeof kinds)[number],
  root = checkoutRoot,
) {
  return `screenr_${kind}_${identity(root).slice(0, 12)}_test`;
}

// The application tests' database: this checkout's own database on the local
// PostgreSQL server unless TEST_DATABASE_URL names another.
export const testDatabaseURL =
  process.env.TEST_DATABASE_URL ??
  `postgresql://screenr:screenr-local-only@127.0.0.1:5439/${checkoutDatabase("app")}`;

const lock = "screenr-test-databases";
// A claimed database has a name no checkout derives, so a checkout recreated
// at its path gets a new database.
const claimPattern = "^screenr_dropping_[0-9a-f]{12}$";
// The migrations a test run applies: scripts/migrate.ts reads the db/
// directory beside this one, even when a fixture runs from another directory.
const migrationsDirectory = new URL("../db/", import.meta.url);

async function advisory(
  admin: Client,
  call: "pg_advisory_lock" | "pg_try_advisory_lock" | "pg_advisory_unlock",
  key: string,
) {
  const { rows } = await admin.query<{ result: boolean }>(
    `SELECT ${call}(hashtextextended($1, 0)) AS result`,
    [key],
  );
  return rows[0].result;
}

// Creates a test database if it is missing. A checkout's own database also
// records the checkout in its comment, is replaced once it applied a migration
// whose file in migrations is gone or changed, and preparing one drops unused
// checkout databases of removed checkouts or without a record, so they cannot
// accumulate as checkouts come and go. A database named by an override is only
// created.
export async function prepareTestDatabase(
  admin: Client,
  name: string,
  root = checkoutRoot,
  migrations = migrationsDirectory,
) {
  // Preparations take turns, so none sees another's database before its
  // checkout is recorded. In its turn a preparation only claims the databases
  // to drop, and it leaves the drops to the background.
  await advisory(admin, "pg_advisory_lock", lock);
  try {
    const created = await create(admin, name);
    if (!kinds.some((kind) => name === checkoutDatabase(kind, root))) return;
    // A migration renumbered after the database applied it, as when another
    // branch lands its number first, would run again under its new name
    // (#724), and the migration command refuses one edited since it ran
    // (#804). The checkout gets an empty database instead, unless a process
    // is connected to the old one.
    if (
      !created &&
      (await appliedOutdatedMigration(admin, name, migrations)) &&
      (await claim(admin, name))
    )
      await create(admin, name);
    await admin.query(
      `COMMENT ON DATABASE "${name}" IS ${admin.escapeLiteral(root)}`,
    );
    await claimRemovedCheckoutDatabases(admin);
  } finally {
    await advisory(admin, "pg_advisory_unlock", lock);
  }
  await startDroppingClaims(admin);
}

// Returns whether it created the database, which may exist already.
async function create(admin: Client, name: string) {
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code !== "42P04") throw error;
    return false;
  }
}

// Whether the database recorded a migration whose file is not in migrations,
// or a checksum that differs from the file's, computed as scripts/migrate.ts
// computes it. A file applied before checksums existed has no recorded
// checksum, so only its removal counts.
async function appliedOutdatedMigration(
  admin: Client,
  name: string,
  migrations: URL,
) {
  const client = new Client({
    host: admin.host,
    port: admin.port,
    user: admin.user,
    password: admin.password,
    database: name,
  });
  await client.connect();
  let applied: { name: string; checksum?: string | null }[];
  try {
    // Releases before checksums existed have no checksum column.
    applied = (await client.query("SELECT * FROM screenr_migration")).rows;
  } catch (error) {
    // No migration has run.
    if ((error as { code?: string }).code !== "42P01") throw error;
    return false;
  } finally {
    await client.end();
  }
  if (!applied.length) return false;
  const files = new Set(await readdir(migrations));
  for (const { name: file, checksum } of applied) {
    if (!files.has(file)) return true;
    const sql = await readFile(new URL(file, migrations));
    if (checksum && checksum !== createHash("sha256").update(sql).digest("hex"))
      return true;
  }
  return false;
}

// Renames a database to a claim, which a background process drops, and
// returns whether it did. A database that a process is connected to stays,
// and a later preparation retries.
async function claim(admin: Client, name: string) {
  const renamed = `screenr_dropping_${randomBytes(6).toString("hex")}`;
  try {
    await admin.query(`ALTER DATABASE "${name}" RENAME TO "${renamed}"`);
    return true;
  } catch (error) {
    // A process is connected, or a test already dropped its own database.
    const code = (error as { code?: string }).code;
    if (code !== "55006" && code !== "3D000") throw error;
    return false;
  }
}

// Each drop waits for a PostgreSQL checkpoint, which took up to 18 seconds in
// a parallel run, so a detached process drops the claims, including any whose
// drop stopped before it finished, and no test start waits for one.
async function startDroppingClaims(admin: Client) {
  const { rowCount } = await admin.query(
    `SELECT 1 FROM pg_database WHERE datname ~ '${claimPattern}' LIMIT 1`,
  );
  if (!rowCount) return;
  spawn(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      fileURLToPath(new URL("drop-test-databases.ts", import.meta.url)),
    ],
    {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        PGHOST: admin.host,
        PGPORT: String(admin.port),
        PGUSER: admin.user,
        PGPASSWORD: admin.password,
        PGDATABASE: admin.database,
      },
    },
  ).unref();
}

async function claimRemovedCheckoutDatabases(admin: Client) {
  // A browser run holds its database's advisory lock, which
  // scripts/browser-server.ts takes, from before it creates the database until
  // it stops, including while no connection is open, such as during the build.
  const { rows } = await admin.query<{
    name: string;
    checkout: string | null;
    used: boolean;
  }>(
    `SELECT datname AS name, shobj_description(oid, 'pg_database') AS checkout,
      EXISTS (SELECT 1 FROM pg_stat_activity WHERE datid = pg_database.oid)
      OR EXISTS (
        SELECT 1 FROM pg_locks, hashtextextended('screenr-browser:database:' || datname, 0) AS key
        WHERE locktype = 'advisory' AND granted AND objsubid = 1
          AND classid::bigint = ((key >> 32) & 4294967295)
          AND objid::bigint = (key & 4294967295)
      ) AS used
    FROM pg_database WHERE datname ~ '^screenr_(${kinds.join("|")})_[0-9a-f]{12}_test$'`,
  );
  for (const { name, checkout, used } of rows) {
    // Test databases are disposable; a checkout's next run recreates its own.
    // A recorded database is stale once its checkout is gone. An unrecorded
    // one was left by an interrupted preparation or made by a browser run
    // before checkouts were recorded, so it is stale once nothing uses it.
    const live = checkout && (!isAbsolute(checkout) || existsSync(checkout));
    // Renaming a connected database would also wait several seconds.
    if (!used && !live) await claim(admin, name);
  }
}

// Run by scripts/drop-test-databases.ts. A drop holds a claim's lock until it
// finishes, so concurrent drops skip each other's claims, and the lock of a
// claim whose drop stopped first is free for a later one.
export async function dropClaimedDatabases(admin: Client) {
  const { rows } = await admin.query<{ name: string }>(
    `SELECT datname AS name FROM pg_database WHERE datname ~ '${claimPattern}'`,
  );
  const claimLock = (name: string) => `${lock}:${name}`;
  const held: string[] = [];
  for (const { name } of rows)
    if (await advisory(admin, "pg_try_advisory_lock", claimLock(name)))
      held.push(name);
  for (const name of held) {
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    } catch (error) {
      // A process connected to the claim; a later preparation retries.
      if ((error as { code?: string }).code !== "55006") throw error;
    } finally {
      await advisory(admin, "pg_advisory_unlock", claimLock(name));
    }
  }
}
