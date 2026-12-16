// The scripts production runs from the unpacked release with
// `node --import tsx`: ops/activate.sh, ops/screenr-worker.service, and the
// one-off scripts that the runbooks in docs/ and bin/app-store-listing run
// through run-release-script.sh. tests/app/release-package.test.ts checks
// that this lists each one.
export const maintenanceScripts: readonly string[] = [
  "scripts/validate-config.ts",
  "scripts/migrate.ts",
  "scripts/worker.ts",
  "scripts/bootstrap.ts",
  "scripts/report-usage.ts",
  "scripts/seed-review.ts",
  "scripts/review-details.ts",
  "scripts/read-screen.ts",
  "scripts/delete-accounts.ts",
];

// Repository paths that scripts/package.ts copies into the release before it
// installs runtime packages and overlays Next's standalone output: the
// maintenance scripts and the files they load.
// tests/app/release-package.test.ts checks that every local module they load
// is under one of these paths.
export const releasePaths: readonly string[] = [
  "public",
  ...maintenanceScripts,
  "src/server",
  "src/shared.ts",
  "src/member-routes.ts",
  "src/mention-drafts.ts",
  "db",
  "package.json",
  "package-lock.json",
];
