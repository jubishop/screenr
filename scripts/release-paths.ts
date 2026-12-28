// The scripts production runs from the unpacked release with
// `node --import tsx`: the activation commands and the worker unit that the
// vps-service settings in .project-starter.json name, and the one-off scripts
// that the runbooks in docs/, bin/app-store-listing, and bin/reports run through
// the deploy kit's run-release-script. tests/app/release-package.test.ts checks that this
// lists each one.
export const maintenanceScripts: readonly string[] = [
  "scripts/validate-config.ts",
  "scripts/migrate.ts",
  "scripts/worker.ts",
  "scripts/bootstrap.ts",
  "scripts/report-usage.ts",
  "scripts/seed-review.ts",
  "scripts/review-details.ts",
  "scripts/review-reports.ts",
  "scripts/read-screen.ts",
  "scripts/delete-accounts.ts",
];

// Repository paths that scripts/package.ts copies into the release before it
// installs runtime packages: the web service's program, the maintenance
// scripts, and the files they load. tsx reads tsconfig.json for the pages'
// JSX. tests/app/release-package.test.ts checks that every local module they
// load is under one of these paths.
export const releasePaths: readonly string[] = [
  "server.js",
  ...maintenanceScripts,
  "src",
  "public",
  "db",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
];
