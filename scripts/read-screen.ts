// Prints what a signed-in member sees on each member path given, such as
// /titles/movie/603, as one JSON line per path: the screen read's payload, as
// the web receives it, or the read's refusal. It reads as the demo circle's
// reviewer through the screen loader, so it signs in no one, needs no terms
// agreement, records no usage, and changes no member's data, though a title
// read may refresh the title's stored catalog details, as any read does. The
// reviewer sees only the demo circle and catalog data, never a real member's.
// Agents check production with it after a deployment
// (docs/deployment.md#signed-in-screens).
// Usage: tsx scripts/read-screen.ts PATH...

import { parseArgs } from "node:util";
import type { Person } from "../src/shared";

// A local checkout keeps its settings in .env. The server passes its private
// environment instead, and variables already set take precedence.
try {
  process.loadEnvFile();
} catch (error) {
  if ((error as { code?: string }).code !== "ENOENT") throw error;
}
const { AppError, db } = await import("../src/server/db");
const { reviewerEmail } = await import("../src/server/auth");
const { loadScreen, screenResponse } = await import("../src/server/screens");

try {
  const { positionals: paths } = parseArgs({ allowPositionals: true });
  if (!paths.length) throw new Error("Usage: read-screen.ts PATH...");
  // The reviewer's profile, read directly: the reviewer hasn't agreed to the
  // terms, by design (demo-circle.ts), so member() would refuse them.
  const { rows } = await db.query<Person>(
    `SELECT p.user_id,p.username,p.display_name,screenr_photo(p.user_id) AS photo
    FROM "user" u JOIN profile p ON p.user_id=u.id
    WHERE u.email=$1 AND p.demo`,
    [reviewerEmail],
  );
  const user = rows[0];
  if (!user)
    throw new Error(
      "The demo circle has no reviewer. Seed it with scripts/seed-review.ts first.",
    );
  const userId = user.user_id;
  for (const path of paths) {
    try {
      const screen = screenResponse(await loadScreen(userId, path), user);
      console.log(JSON.stringify({ path, screen }));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      console.log(
        JSON.stringify({ path, status: error.status, error: error.message }),
      );
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.end();
}
