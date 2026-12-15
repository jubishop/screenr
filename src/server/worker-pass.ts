import { eraseUnfinishedSignups } from "./account-deletion";
import { pruneCatalog } from "./catalog-retention";
import { db } from "./db";
import { deliverOne } from "./email";
import { checkGoogleClient } from "./google-client";
import { pruneNotifications } from "./notifications";
import { pruneUsage } from "./usage";
import { runCleanup } from "./worker-loop";

// The email loop's pass, kept out of email.ts, which account deletion
// imports, so the cleanup can erase accounts without an import cycle.

// The periodic cleanup's steps, by the name a failure logs (see runCleanup):
// it deletes expired jobs and sessions, old usage telemetry, old read or
// hidden notifications, and unused catalog data, and at most once an hour
// erases signups that never finished setup and checks Google's web client.
const cleanup = {
  "email jobs": () =>
    db.query("DELETE FROM email_job WHERE expires_at < now()"),
  usage: pruneUsage,
  // Better Auth deletes an expired session only when someone presents it.
  // The push devices it registered, and their pending pushes, cascade.
  sessions: () => db.query(`DELETE FROM session WHERE "expiresAt" < now()`),
  "unfinished signups": eraseUnfinishedSignups,
  notifications: pruneNotifications,
  catalog: pruneCatalog,
  "google client": checkGoogleClient,
};

// One pass of screenr-worker's email loop: send at most one due email. The
// first pass and every 60th also run the periodic cleanup.
export async function runWorkerPass(pass: number) {
  await deliverOne();
  if (pass % 60 === 0) await runCleanup(cleanup);
}
