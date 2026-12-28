// Production's side of bin/reports (docs/data-and-access.md#the-reports-command):
// lists the open reports and suspended members as one JSON line, or takes one
// of the owner's review actions, as the website's /reports page does. The
// list holds what members wrote, their names, and their photos, which only
// the owner reads, so run bin/reports, never this: that command shows them on
// a private page and prints none of them.
// Usage: tsx scripts/review-reports.ts list
//        tsx scripts/review-reports.ts remove|dismiss|suspend REPORT
//        tsx scripts/review-reports.ts lift MEMBER

import type { PendingReport } from "../src/server/reports";
import type { SuspendedMember } from "../src/server/suspensions";

// What `list` prints: each profile report's kept photo comes as a data URL.
export type ReviewList = {
  reports: (Omit<PendingReport, "photo"> & { photo: string | null })[];
  suspended: SuspendedMember[];
};

// A local checkout keeps its settings in .env. The server passes its private
// environment instead, and variables already set take precedence.
try {
  process.loadEnvFile();
} catch (error) {
  if ((error as { code?: string }).code !== "ENOENT") throw error;
}
const { AppError, db } = await import("../src/server/db");
const { liftSuspension, ownerId, pendingReports, reportPhoto, reviewReport } =
  await import("../src/server/reports");
const { suspendedMembers } = await import("../src/server/suspensions");

async function reviewList(): Promise<ReviewList> {
  const reports: ReviewList["reports"] = [];
  for (const report of await pendingReports()) {
    const kept = report.photo ? await reportPhoto(report.id) : null;
    reports.push({
      ...report,
      photo:
        kept &&
        `data:${kept.photo_type};base64,${kept.photo.toString("base64")}`,
    });
  }
  return { reports, suspended: await suspendedMembers() };
}

try {
  const [action, id] = process.argv.slice(2);
  const owner = await ownerId();
  if (!owner)
    throw new AppError(
      "SCREENR_OWNER_EMAIL names no account, so no one can review reports.",
    );
  if (action === "list") {
    if (process.stdout.isTTY)
      throw new AppError(
        "The list holds what members wrote, so it goes only to bin/reports.",
      );
    console.log(JSON.stringify(await reviewList()));
  } else if (action === "lift") await liftSuspension(owner, id);
  else await reviewReport(owner, id, action);
} catch (error) {
  // An unexpected error's message could quote a member's words.
  const { name, code } = error as { name?: string; code?: string };
  console.error(
    error instanceof AppError
      ? error.message
      : `The review failed: ${[name, code].filter(Boolean).join(" ")}`,
  );
  process.exitCode = 1;
} finally {
  await db.end();
}
