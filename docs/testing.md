---
status: current
---

# Testing Screenr

This guide covers the test commands, the browser harness, shared fixtures,
the iPhone API fixtures, resource ownership rules, coverage, and browser
failure diagnostics. Complete
[local setup](running-screenr.md#local-setup) first. The
[development workflow](development-workflow.md#testing) records the decisions
behind browser setup, coverage placement, serving mode, and validation modes.

## Running checks

```sh
bin/check --full
```

[Setup](development-workflow.md#setup) installs the packages and Playwright's
Chromium that these checks need, in each new worktree too. After pulling a
lockfile change, rerun `bin/setup-application`.

`bin/check --full` preserves the repository foundation tests and adds formatting,
TypeScript, PostgreSQL tests, and the browser suite against a fresh production
build. The browser command performs that build once; the full check does not
build a second artifact afterward.
Plain `bin/check` runs only fast repository static checks, and
`bin/check --documents-only` only the Markdown checks, which Markdown edits
pass before they are pushed and need no other checks. Follow the
[local and CI validation policy](development-workflow.md#local-and-ci-validation)
for focused checks during implementation and full validation before merge.
CI runs on Linux and has no iOS job, so iOS changes need `bin/check-ios` on
a Mac before every push, which a
[pre-push hook](development-workflow.md#ios-checks-before-a-push) enforces.
The local server on port 5439 holds each checkout's own test databases,
so checkouts can run tests at the same time; see
[checkout test databases](#checkout-test-databases). Override the
application test database with `TEST_DATABASE_URL`. The test role must be able
to create databases. All test databases are disposable and are reset by the
harness; never point these commands at a database with records to keep.

## Running one suite

Browser tests use `tests/browser/<feature>.spec.ts`. Application and database
tests use `tests/app/<feature>.test.ts`. Related features use the same name in
both directories. Each feature file has one feature responsibility; do not
recreate a catch-all suite or divide a feature into numbered fragments. Shared
helpers use neither suffix, and feature-only helpers stay beside their tests.

With the latest Node LTS release selected, run one suite by its filename:

```sh
npx tsx scripts/test-database.ts
npx tsx --import ./tests/app/failure-guard.ts --import ./tests/app/exit-guard.ts --test --test-timeout=210000 tests/app/reactions.test.ts
npm run test:browser -- tests/browser/reactions.spec.ts
```

The `--import` options load the [failure line](#failure-lines) and
[exit](#hung-tests-and-open-files) guards, and `--test-timeout` sets the
[test timeout](#hung-tests-and-open-files), as `npm test` does.

`npm test` discovers all application `*.test.ts` files and keeps file
execution serial; `npm run test:browser` discovers all browser `*.spec.ts`
files with two workers and full parallel scheduling. CI splits both suites
into shards on separate runners: set `SCREENR_TEST_SHARD=2/3` for the second
of three application shards, or pass `-- --shard=2/3` to the browser command.
See [CI jobs](development-workflow.md#ci-jobs). On a Mac, run a whole suite
through `bin/check-application --part app` or `--part browser`, which waits
for the
[application check slot](development-workflow.md#application-check-slots);
the npm scripts take none.

Long scenarios that follow the same saved entries, drafts, or identities
through later changes stay as one scenario. Their later checks depend on the
earlier state, so splitting them would remove the persistence,
authorization, or state-preservation evidence.

## Checkout test databases

Application tests default to a database named
`screenr_app_<checkout hash>_test`, derived from the checkout's canonical path
as the [browser harness](#browser-harness) derives its own. Concurrent
checkouts on one machine therefore never share a database or reset each
other's tables. An explicit `TEST_DATABASE_URL` overrides the default and is
used as named; CI sets it on each runner.

Preparing a checkout's own application, browser, or
[synthetic circles](development-workflow.md#synthetic-circles) database
records the checkout's path in the database comment. Each such preparation
then drops the checkout databases whose recorded checkout no longer exists,
so removing a worktree frees its databases on the next test run in any
checkout. A database without a record, left by an interrupted preparation or
created by a browser run before checkouts were recorded, is dropped too; its
checkout's next run recreates and records it. A database stays while a
process is connected to it or a browser run holds its database lock, which
the harness takes before creating the database and keeps through the build.

A checkout's own database that applied a migration whose file is no longer in
the checkout's `db/`, such as one renumbered after another branch landed its
number first, would run that file again under its new name. One that applied
a migration whose file has since changed, as while iterating on an unmerged
migration, fails the migration command's checksum check. Preparing either
drops that database as it drops a removed checkout's and creates an empty one,
which the run migrates from the start
([#724](https://github.com/jubishop/screenr/issues/724),
[#804](https://github.com/jubishop/screenr/issues/804)). A file applied
before checksums existed has no recorded checksum, so changing it keeps the
database. A database that a process is connected to stays, and the migration
command then refuses its changed applied files, or its pending files while an
applied one has no file, as [its checks](data-and-access.md#schema-migrations)
list. A database that `TEST_DATABASE_URL` names is never replaced.

Preparations take turns under a lock on the server, so none removes a
database another checkout is still creating. In its turn a preparation only
claims the databases it will drop, renaming each to a name no checkout
derives, so a checkout recreated at the same path gets a new database. Each
drop waits for a PostgreSQL checkpoint, which took up to 18 seconds in a
parallel run, so no preparation drops a claim itself
([#447](https://github.com/jubishop/screenr/issues/447),
[#462](https://github.com/jubishop/screenr/issues/462)). When any claim
exists, the preparation starts `scripts/drop-test-databases.ts` as a detached
process and returns. That process holds a lock on each claim while it drops
it, so concurrent drops skip each other's claims, and the next preparation
starts another for any claim left behind, such as one whose drop stopped
first. `tests/app/checkout-isolation.test.ts` covers the derived name, the
override, removal, replacement, and these guarantees.

## Browser harness

The browser harness derives four loopback ports and a database named
`screenr_browser_<checkout hash>_test` from the checkout's canonical path.
Separate worktrees get separate defaults, Next output, screenshots, and
`.cache/mail` captures. The harness prints its URL and database name at startup.

The four ports form one of 5,120 blocks from 12288 through 32767, below the
ephemeral ranges from which Linux (32768 through 60999 by default) and macOS
(49152 through 65535) assign outbound source ports and port-0 listeners.
Another socket could hold a fixture port in those ranges when the harness
reserves it or its server listens; a CI run's harness, started from a
temporary directory, found such a port in use
([#490](https://github.com/jubishop/screenr/issues/490)). Common local
services, such as Ollama on 11434, use ports below 12288. Two checkouts derive
the same block with odds of 1 in 5,120, and the second to start fails as an
occupied port. `tests/app/browser-harness.test.ts` checks the range.

Browser-facing harness URLs use `127.0.0.1` to match their IPv4-only listeners. Do not replace
this address with `localhost`: Chromium can try IPv6 first, where these servers
do not listen. On macOS, an ephemeral client port that equals that destination
port can form a TCP connection to itself. Chromium then receives its own HTTP
request and reports `ERR_INVALID_HTTP_RESPONSE`, without reaching the proxy.
Next's development image metadata still supplies its own `localhost` origin;
the preview test checks that framework-generated value separately.
`TEST_DATABASE_URL` must name a loopback PostgreSQL test database without URL
query parameters. The browser harness uses the same server and credentials,
with its separate database name.

The standard `npm run test:browser` command builds the current checkout with
`next build`, then serves its generated standalone server with `NODE_ENV=production`.
This uses the same entry point as a packaged release. The harness copies the
build's static assets and `public/` into the standalone directory before serving.
There is no build-reuse switch: focused runs also build first, even when `.next/`
already exists. Compiler caches remain local and may be reused by Next. Listing
tests with `--list` does not start a server or build.

A build that prints a warning, a `⚠` line or Turbopack's
`Turbopack build encountered N warnings` summary, stops the run with an error
that names each warning, so `bin/check --full` and CI's browser jobs fail on
it ([#815](https://github.com/jubishop/screenr/issues/815)). A warning that
prints on every build hides a new one that matters, as the Edge Runtime
warnings of [#809](https://github.com/jubishop/screenr/issues/809) did.
Dependency warnings count too, so the change that brings one fixes it or
allows it by name: a `⚠` line in `scripts/browser-server.ts`, with its reason,
and a Turbopack warning with `turbopack.ignoreIssue` in `next.config.ts`. The
allowed lines include Next's `⚠ No build cache found`, which CI's builds print
because no job keeps a `.next/cache`.

Use `npm run test:browser:dev` to diagnose behavior specific to `next dev`.
This diagnostic command does not perform a production build. A full check
always selects production serving, even if `SCREENR_BROWSER_MODE=development`
is inherited. Direct Playwright and harness calls default to production;
`SCREENR_BROWSER_MODE` accepts only `production` or `development`.

The harness sets its disposable database, auth origin, test Google credentials,
UTC timezone, and local catalog before building. It clears inherited catalog
and email service credentials and the Sentry DSN. No production service or
private dotenv file is needed. Keep credentials out of `NEXT_PUBLIC_*` and
Next's `env` configuration; those values are included in browser bundles.
Normal server configuration stays runtime configuration. The auth fixture
remains a separate process running the real auth handlers with a local Google
provider and file email capture. Next's
production pages and API handlers read the same real signed sessions. Because
the fixture answers `/api/auth/*`, the built auth route runs only in the
[release packaging check](deployment.md#build-and-activate-a-release) and the
deployment's public checks.

`SCREENR_BROWSER_TEST=1` permits the catalog fixture in production mode only
with a loopback browser database, a loopback auth origin, and loopback catalog
and Wikidata URLs; the catalog fixture also answers Wikidata's statements. The database must be named `screenr_browser_<name>_test` with no connection
query parameters. This opt-in is set only on harness child processes, not in
Next's compiled configuration or deployment settings. File email capture remains
disabled in the production application; the separate auth fixture owns it.

The default browser command runs independent scenarios with two workers.
Use `npm run test:browser -- --workers=1` for serial execution. The archived
[runtime measurement report](archive/browser-runtime.md) records the speed
comparison, retained coverage, and shared-resource audit.

Every browser run, including CI and local full checks, rejects `test.only`
and `test.describe.only` through Playwright's `forbidOnly` setting. A focused
test therefore fails the gate instead of passing after running only part of
the suite. Focus a local run with a spec path, `path:line`, or `--grep`, for
example `npm run test:browser -- tests/browser/feeds.spec.ts`.
`tests/app/browser-harness.test.ts` covers the rejection. Application tests
need no equivalent setting: `node:test` ignores `only` unless `--test-only`
is passed, and `npm test` does not pass it.

To override a port collision, set `SCREENR_BROWSER_PORT` to the first port in a
free four-port range (1024 through 65532), preferably below 32768 to stay out of
the ephemeral ranges. The following ports serve the catalog,
OAuth fixture, and Next, in that order. Set `SCREENR_BROWSER_DATABASE` to override
the database; it must match `screenr_browser_<name>_test`, contain only lowercase
letters, digits, and underscores, and be at most 63 characters. It must differ
from the database in `TEST_DATABASE_URL`. All browser URLs, callbacks, assertions,
and direct database access use these settings.

Server reuse is disabled. A port that the harness can't reserve stops it before
fixture reset, naming the error and, for an occupied port, the process that
`lsof` shows holding it. A checkout's own block never moves by itself, but
`tests/app/browser-build.test.ts`, which runs the harness from a temporary
folder whose block no one chose, tries another when one is busy
([#968](https://github.com/jubishop/screenr/issues/968)). Database locks also
reject concurrent runs with the same browser database or checkout.
A port hash collision produces a conflict error; it cannot reuse another server.
Run only one browser suite per checkout at a time. Do not run a separate build
or development server in that checkout while validation owns `.next/`.

Run the repeatable concurrent check with:

```sh
npm run test:browser:isolation
npm run test:browser:isolation -- --warm
```

This copies the current non-ignored Git working files and installed dependencies
into two temporary checkout directories, then runs both complete browser suites
at the same time. It verifies that each build directory resolves inside its
own checkout. It also checks that active database and checkout conflicts
fail before reset. It removes its databases and successful temporary copies.
Failed copies retain browser logs and traces at the printed paths. It does not
create Git branches or alter another worktree. `bin/check --full` includes
configuration and port-conflict regression tests and one complete browser suite;
run the concurrent check after changing browser harness isolation.
The `--warm` option runs each copied suite twice, first with no Next cache,
then with that checkout's cache from the first run. Each run resets its own
database. Successful phase logs are named `browser-fresh.log` and
`browser-warm.log`; a failed phase also writes `browser.log`.

## Fixtures

Feature tests use `tests/browser/member-fixture.ts` to prepare members without
repeating the signup interface. The fixture creates an invited user, runs the
real profile setup, and obtains a signed session from the real auth handler.
Only email delivery is replaced with an in-memory code capture. The browser
and application still use normal sessions and access checks. `member` creates
a mobile browser context; `signIn` prepares the test's existing page.
`prepareFriendship` sends and accepts requests through the authenticated API.
The accept leaves the requesting member an unread `friend_accepted`
notification, which that member's notification badge counts. For people a
test never signs in as, `person` creates a completed profile without a
session, and `friend` accepts a friendship between two user IDs through the
relationship rules. `userId` reads the user behind a page's session. Specs
import these helpers instead of defining their own copies.

Setup writes take the shared write lock beside the other worker's setup and
the application's writes, and a loaded CI runner once held it past the
two-second bound, failing a member's setup with "Screenr is busy"
([#725](https://github.com/jubishop/screenr/issues/725)), as did a spec's
own API write ([#868](https://github.com/jubishop/screenr/issues/868)). So
the fixtures and specs load server modules through `retryBusyWrites` in
[busy-writes.ts](../tests/browser/busy-writes.ts), and send API writes
through `sendWrite`, which returns the response for the test to check, or
`apiWrite`, which expects success and returns the body: each tries a busy
write again until it succeeds, or until a minute, which only a hang reaches,
has passed, and returns any other answer, such as a refusal, at once. The
application keeps its bound. `tests/app/busy-writes.test.ts` holds the lock
past it, and `tests/app/browser-harness.test.ts` fails when a browser test
imports a server module or sends an API write without the retry.

- Every application suite that uses the test database or server modules
  imports [social-fixture.ts](../tests/app/social-fixture.ts) first. Before
  server modules load, the module validates the test database, exported as
  `testDatabaseURL`, and sets authentication configuration. It also clears
  provider settings inherited from the shell: the TMDB token and catalog URL,
  the Wikidata test URL, the email transport, Resend key and sender, the Google web and iOS clients,
  the Sign in with Apple settings, and the Sentry DSN. Tests therefore never
  call TMDB, Wikidata, Resend, Google, Apple, or Sentry, even when a developer shell
  exports real credentials. A suite that exercises a provider sets fake values
  after the import and answers with a loopback server or a replaced `fetch`;
  `tests/app/sentry-reports.test.ts` runs a loopback Sentry endpoint or
  replaces `fetch`, and
  [identity-providers.ts](../tests/app/identity-providers.ts) fakes Apple's
  and Google's key, token, and revoke endpoints with keys generated per run.
  `tests/app/social-fixture.test.ts` covers the clearing.
- Suites call `useDatabase()` once at file scope to register the migration,
  per-test reset of users, verifications, and titles, and final pool
  shutdown. Truncating those tables cascades to everything that references
  them, such as activity and a title's cached availability, so no member,
  title, or row that depends on one reaches the next test or file, and each
  test inserts the titles it names. The reset first
  waits for the pool to go idle, so a query that an earlier test left running
  cannot deadlock with it. Only a hang ends that wait: after the shared hang
  bound in `tests/app/process-waits.ts` it fails the test, and later resets
  fail at once while the pool stays busy. They fail at once too after a test
  times out with the pool busy, naming that test, and the final shutdown then
  skips waiting for the client it holds. A suite that resets other tables
  passes its own statement as `reset`, or `false` when its tests restore
  their own rows, and passes any database work it does before the pool ends
  as `cleanUp`, which the shutdown skips after such a timeout. Each suite
  calls `useDatabase()` before adding its own hooks, so node:test runs its
  `beforeEach` after the reset, and `tests/app/exit-guard.test.ts` checks
  that every suite that imports `db` calls it. A suite passes work to do once
  before its tests, such as starting a fake catalog, as `setUp`, which runs
  after the migration. It adds no top-level `before` hook, which node:test
  would start beside the migration
  ([#964](https://github.com/jubishop/screenr/issues/964));
  `tests/app/social-fixture.test.ts` checks both. Node isolates files in
  separate processes; keep `--test-concurrency=1` when running them together
  against one database.
- The same helper contains pending and completed members (`pending` and
  `person`), accepted friendship (`friend`), a signed session cookie for
  route tests (`cookieFor`), the bearer token a native client receives from
  the same sign-in (`bearerFor`), and a small discussion fixture. `members`
  writes members whose IDs are their usernames straight to the database, for
  suites that need hundreds or name members by ID in their own SQL. Only the
  helper, the browser suites' member fixture, and migration tests write
  `"user"` rows themselves. Feature-specific setup and assertions stay in
  their feature files. When one feature's tests span suites, their shared
  helpers live in a module beside them, such as
  [failure-fixture.ts](../tests/app/failure-fixture.ts) for the failure log
  and Sentry report suites. No suite imports another test file.
- Authorization tests assert the exact error: status and message for
  Screenr's errors, or status and code for Better Auth's. The helper's
  `denied` lists each access denial, and `assertRouteError` checks a route's
  status and JSON error. A bare rejection, a status alone, or a loose pattern
  such as `/not found/` would also accept a SQL error, another denial, or a
  different 4xx.
- Every browser spec imports `test` from
  [monitored-test.ts](../tests/browser/monitored-test.ts). Its automatic
  per-test fixture resets and checks page and hydration errors in every spec.
  Extra tabs and complete signup pages are monitored explicitly with
  `monitorErrors`. `tests/app/browser-harness.test.ts` fails when a spec takes
  `test` from Playwright, the script guard, or the database or member fixture
  instead ([#154](https://github.com/jubishop/screenr/issues/154)).
- That fixture extends the
  [member fixture](../tests/browser/member-fixture.ts), which owns real signed
  sessions, independent member contexts, cleanup, and member-page error
  checks. Its `watchErrors` holds the one page and hydration error filter that
  both fixtures use. The
  [database fixture](../tests/browser/database-fixture.ts) closes the shared
  pool only at worker shutdown.
- [Journey helpers](../tests/browser/journey-helpers.ts) retain complete
  email signup and browser friendship setup for scenarios that test those
  journeys. [Refresh helpers](../tests/browser/refresh-helpers.ts) wait for
  screen responses, matching a feed's or profile's reads by their member
  path without the window each one names. A scenario that waits for the read it starts opens the
  page with polling paused, then returns to the page until it reads once. A
  refresh aborts any read still in flight, and Playwright never finishes a
  response whose request then fails, so waiting for a poll's response could
  hang ([#197](https://github.com/jubishop/screenr/issues/197)). `nextPoll`
  therefore waits for a read that finishes, skipping an aborted one. Unchanged
  screen reads answer 304 and render nothing, so scenarios that check what a
  refresh keeps, such as drafts and focus, use `renderRefreshes` to read and
  render the whole screen, as a return to the page in these helpers does.
  A scenario that clicks Try again after a failed read also pauses polling: a
  successful poll could remove the button before the click
  ([#200](https://github.com/jubishop/screenr/issues/200)). So does one that
  drags, since a failed poll removes what it drags. The paused clock holds
  animation frames too, so it advances the clock where a drag scrolls
  ([#1031](https://github.com/jubishop/screenr/issues/1031)).
- A page that reads itself again with `router.refresh()` after an action,
  such as the review page, shows the action's result before that read ends.
  Leaving the page or ending the test meanwhile drops the read mid-render,
  which `next dev` logs as a `route failed` line, though production logs
  nothing, so such a scenario waits for the read to finish, as `refreshAfter`
  in `reports.spec.ts` does
  ([#823](https://github.com/jubishop/screenr/issues/823)).
- A scenario that holds a write in a route waits for the write's response
  before checking its result, as `pressWhilePending` in
  `pending-actions.spec.ts` does. A control that saves optimistically, such
  as the activity email checkbox, shows its new state at once, so checks of
  that state alone would pass, and the scenario could end, before the server
  answers ([#859](https://github.com/jubishop/screenr/issues/859)).
- Playwright waits for a pending page load before it inspects the page, so
  a scenario can't check the page an action leaves while the next one
  loads. [Page load helpers](../tests/browser/page-loads.ts) cancel that
  load instead, which keeps the current page as a slow next page would, and
  the scenario then opens the page itself. Such
  scenarios create their member with `serviceWorkers: "block"`, since
  Playwright can't route page loads that the offline worker answers.
- Scenarios that test polling intervals or request deadlines don't sleep.
  They install and pause Playwright's clock in the member's context, advance
  it explicitly, and hold the timed request in a route until the test
  continues it. The slow and timed-out refresh scenario in `feeds.spec.ts`
  follows this pattern.
- `goto`, `reload`, `goBack`, and `goForward` return once the page answers
  input, in every browser context
  ([browser-interactive.ts](../scripts/browser-interactive.ts)). A page's load
  event can come before React starts, when a click waits for its control to be
  enabled, but focus and key presses do nothing
  ([#1015](https://github.com/jubishop/screenr/issues/1015)). To test a page
  before then, pass a `waitUntil`, such as `"commit"`, and hold back its
  scripts with `holdScripts` from the page load helpers. A page that a click
  or the page's own script loads gets no such wait, so expect a control there
  to be enabled before pressing a key on it.
- Page loads pass through the offline service worker. A test that intercepts
  page loads needs the context setting described in
  [installation tests](installation.md#tests).

## iPhone API fixtures

The iPhone app's Swift models are tested by decoding checked-in responses
from the real API
([decision](ios-app.md#hand-written-models-checked-against-server-fixtures--2026-10-13)).
`tests/app/ios-fixtures.test.ts` sends each case through the
`/api/screenr/[action]` handler as the app does, with the viewer's
[bearer token](data-and-access.md#native-client-sessions) and no cookie or
`Origin`. Sign-in, linking, signing out, and the invitation check go
through Better Auth's handler instead, with its request limits on, and a
stand-in for Google's signing keys. The pushes come from the worker's
delivery, against a stand-in for APNs. The test compares each response with
its file under `ios/ScreenrKit/Fixtures/`. It runs in `npm test`, so `bin/check --full` and
CI fail when a response no longer matches its fixture, when a case has no
file, or when a file has no case. The failure shows the changed fields. Each
action case's request may name only the fields that its action
[declares](data-and-access.md#api-actions).

On the Swift side, ScreenrKit's `FixtureDecodingTests` decode every file as
the model its action returns, and `RequestTests` check that ScreenrKit
builds the recorded requests. `swift test` and `bin/check-ios` fail when a
fixture no longer decodes or names an action without a Swift model. There
is no iOS CI, so run `bin/check-ios --reuse` on a Mac before pushing
regenerated fixtures; the
[pre-push hook](development-workflow.md#ios-checks-before-a-push) enforces it.
UI tests run the app against the same files through the
[fixture API](../ios/README.md#fixture-api).

Rules that both clients still apply, such as the feed's New activity layout
and how member paths read, have hand-written
[shared cases](../ios/README.md#shared-cases) in
`ios/ScreenrKit/SharedCases/` instead, which a web test and a ScreenrKit
test both run.

After an intended payload change, regenerate the fixtures and commit the
fixture diff with the server change:

```sh
npm run fixtures:ios
```

The command uses the `npm test` database, including `TEST_DATABASE_URL`. It
rewrites the files whose responses changed and removes files without a case.
Run it again, or run `npm test`, and the files stay unchanged.

### Fixture layout

Each file holds one case, named for the state it shows, such as `default`,
`empty`, `full-top-ten`, or `not-found`:

- `screen/<route kind>/<case>.json`: the `screen` action for each route kind
  in `src/member-routes.ts`. The `demo` cases read the
  [demo circle for Apple review](running-screenr.md#demo-circle-for-apple-review),
  seeded with its real titles, as its reviewer, `demo_reviewer`; the
  [App Store screenshots](running-screenr.md#app-store-listing) show them.
- `actions/<action>/<case>.json`: every other action in
  `src/server/actions.ts`, under its API name.
- `errors/<case>.json`: errors that any action can return, such as a missing
  session. Every error body has its message as `error`, as in
  `{"error": "<message>"}`. The 426 for an
  [outdated app build](data-and-access.md#client-headers) in
  `update-required.json` also has `minimumBuild`, and an error with a code
  also has `code`, such as `TERMS_NOT_AGREED` for the
  [terms refusal](data-and-access.md#terms-agreement) in
  `terms-required.json`.
- `auth/<route>/<case>.json`: Better Auth's routes that the app uses, as
  they succeed, such as a sign-in with its `set-auth-token` header and the
  signed-in `user.id`, and the errors the app shows as the server words them,
  such as the code request limits, too many wrong codes, a provider's token
  the server rejects, and a sign-out the server could not confirm, and the
  [invitation check](data-and-access.md#invitation-tokens)'s answers.
  `<route>` is the path under `/api/auth/`, which the request's `action` also
  names. An error body is `{"message": "<message>"}`, with Better Auth's
  `code` when it sends one. The
  [fixture API](../ios/README.md#fixture-api) answers each route with its
  successful case, and with the others as overrides or for credentials it
  does not accept.
- `push/<case>.json`: the payload the worker sent APNs for one of Alice's
  notifications, with its category and thread, or a badge-only update.
  Each file holds a `description` and the `payload`.
- `rules/<rule>.json`: a server rule that the app or its fixture API
  applies, written from the server's own definition. Each file holds a
  `description` and the rule: `before-profile` holds the `actions` a member
  can use before setting up a profile, `before-terms` those a member can use
  before agreeing to the [terms](data-and-access.md#terms-agreement), and
  `report-reasons` the `reasons`,
  each a `reason` and its `label`, that a
  [report](data-and-access.md#content-reports) can give, in the form's
  order.

### Fixture format

Each file is one JSON object, shown here with a shortened body:

```json
{
  "description": "A member with no friends or activity.",
  "viewer": "nora",
  "request": {
    "method": "GET",
    "action": "screen",
    "path": "/api/screenr/screen?path=%2F",
    "query": { "path": "/" }
  },
  "response": {
    "status": 200,
    "etag": "W/\"<version>\"",
    "body": { "kind": "feed", "conversations": [] }
  }
}
```

- `viewer` is the signed-in member's username, or `null` without a session.
- `request` always has `method`, `action`, and `path`. A GET has `query`. A
  POST has its JSON `body`, or `upload` (`contentType` and `bytes`) when the
  body is a file, as for photo uploads. `headers` lists any extra request
  headers, such as `If-None-Match` or `Screenr-Invitation`.
- `response` has the HTTP `status` and the JSON `body`, which is `null` for
  a 304. A GET's `etag` is the version the server computes for that body,
  and `headers` holds the other headers the app reads: a sign-in's
  `set-auth-token`.

### Fixture data

`tests/app/ios-fixture-world.ts` builds one world through the real services
and the shared test helpers. Alice, the usual viewer, has friends, requests
in both directions, a blocked member, an invitation link that a friend
joined, notifications, saved services, a photo, and a linked Google account.
The entries include an edited spoiler review, season and episode labels,
spoiler and removed replies, a deleted post, a blocked author's reply, and
reactions. Erin has
a full top 10, and Nora has no friends or activity. Pat has signed in but
not set up a profile; the `joined` screens show him after he joins through
Alice's spare link, which makes them friends. A loopback TMDB
stand-in serves the titles, trailers, providers, seasons, and episodes, and
a replaced `fetch` stands in for Google's image server. Every person and
title is fictional.

GET cases share the world. Each POST case, and each GET case marked
`changesWorld` because its request changes the world first, restores a saved
copy of the database, so no case sees another's changes. Such a case adds
what only some screens have: a discussion from before entries had kinds, a
movie's theatrical release and a show's premiere ahead, availability more
than a day old, a show Alice stopped, a Watch together title on none of her
services, and more notifications than a page holds.

Volatile values become placeholders, so regenerating without a payload
change produces no diff:

- **Timestamps:** every timestamp becomes one instant in the format the API
  sent: `2026-10-13T12:00:00.000Z` for JavaScript dates, and
  `2026-10-13T12:00:00.000000+00:00` for PostgreSQL JSON timestamps. The app
  must accept both forms. PostgreSQL drops trailing zeros from the fraction,
  and the whole fraction when it is zero.
- **User IDs:** `user-<username>`.
- **UUIDs:** a record the world created keeps one UUID in every fixture,
  derived from a label such as its owner, title, and type. Other UUIDs, such as a record
  that an action creates, become `00000000-0000-4000-8000-000000000001`
  onward within each fixture.
- **Invitation tokens:** 43-character tokens derived from a label.
- **ETags:** recomputed from the fixture body.
- **Sign-in secrets:** an emailed code becomes `123456`, a Google ID token
  `fixture-google-id-token`, and a new session's tokens `fixture-session`
  in `set-auth-token` and `fixture-session-token` in the body.

Comment and notification IDs are sequence values. The suite resets the
sequences, so they stay stable. Dates without a time, such as finished and
release dates, are fixed in the world, and release status is derived on
2026-10-13.

### Adding a fixture

The case tables live beside `tests/app/ios-fixtures.test.ts`, which runs
them, one module per fixture family: `screens` in `ios-fixture-screens.ts`,
`actions` and `errors` in `ios-fixture-actions.ts`, Better Auth's routes in
`ios-fixture-auth.ts`, and the pushes in `ios-fixture-pushes.ts`, with what
more than one shares in `ios-fixture-cases.ts`. `screens` and `actions` are
keyed by `MemberRoute["kind"]` and by the `ActionName` type from
`src/server/actions.ts`. A new route kind or action fails
`npm run typecheck` until it has an entry. To add cases:

1. Add the entry under the action's API name in `actions`, or the route kind
   in `screens`, with one case for each state the app must decode. `read`,
   `write`, and `screen` from `ios-fixture-cases.ts` build GET, POST, and
   screen cases. Pass the expected status for an error case. A request or
   body may be a function of the world, to use its IDs or prepare more
   state.
2. Add any members or records the cases need to `buildWorld`. Its label
   query names the UUIDs of feed entries, comments, posts, conversations,
   and invitations. Extend it when a new table's UUIDs appear in responses.
3. Register every credential, token, or other volatile value that a case
   sends or receives with `world.placeholders.add`, so no live value is
   written. Session cookies are never recorded.
4. Run `npm run fixtures:ios`, review the new files, and commit them with
   the server change.
5. For a new action, add its ScreenrKit request and model, as the
   [ScreenrKit API](../ios/README.md#screenrkit-api) describes, so
   `swift test` decodes the new files.

## Resource ownership

Browser scenarios run in parallel against one database per checkout, so each
shared resource has a fixed owner:

| Resource | Ownership or isolation |
| --- | --- |
| Database, ports, Next output | Each checkout derives its own database and four-port range. Checkout and database locks reject conflicting runs before reset. |
| Users, relationships, sessions | Each test has distinct usernames and user IDs. Member fixtures create real sessions in separate contexts; no test resets the shared browser database. Rows live for one harness run. |
| Invitations | Each test creates its own invitation. No test reads invitation capacity that another test can consume, and there are no shared invitation files. |
| Email and OAuth state | Fixture email codes are local to each member setup. Complete journeys use distinct email addresses and checkout-local captures. The OAuth fixture keys state by generated authorization codes and tokens. |
| Catalog/cache state | Shared title identities and names are stable fixtures. The availability scenario exclusively owns the failure switch and cache-state changes for its reserved title IDs; it restores the switch in `finally`. |
| Browser routes, errors, drafts, screenshots | Routes and drafts belong to a context. Fixture contexts close even on failure. Error lists remain local to a test/worker, and one case runs at a time in each worker. Screenshots have scenario-specific paths; Playwright owns test-specific traces. |
| Database pools | Server modules share a pool only within their worker. The worker fixture closes it after that worker finishes, not after an individual spec. |

Give each test distinct usernames and relationship data. Invitations are
created per test, including for the complete signup and preview journeys;
there are no shared invitation-capacity files. The harness resets its locked
database once before the suite. Tests must not reset it or change another
test's users. Rows remain for that run, contexts close after each test, and
database pools close when their worker finishes. Run repeated measurements as
separate commands so each starts with a reset database. Playwright's
`--repeat-each` reruns a test in the same run, where its users already exist.

Repeated passes cannot prove the absence of every race. Future tests must
preserve these ownership rules. Adding a shared mutable fixture or another
reset requires a new isolation review; more retries or weaker assertions are
not substitutes.

## Coverage

Complete signup, Google sign-in, friendship, invitation, and access-restoration
journeys retain browser interaction. Request-only reaction and title-comment
validation is covered through the real HTTP handler in
`tests/app/discussion-api.test.ts`. `tests/app/api-requests.test.ts` covers
the same handler's 16,000-byte body limit, missing or non-object JSON,
U+0000 in a body, query, member path, or photo URL, unknown actions, and
origin and session checks before a body is read. It also covers
the [client headers](data-and-access.md#client-headers) on that handler and
the photo route: 426 for a build below the minimum, a build at the minimum,
requests without the header, malformed headers, request ID echo, and the
deployment check of the minimum.
`tests/app/profile-photos.test.ts` covers photo upload validation, who may
load a photo and its caching headers, automatic Google copies after signup
and after linking, failed copies, the removed-photo rule, and Use my Google
photo. A replaced `fetch` stands in for Google's image servers, so no test
contacts Google. `tests/browser/profile-photos.spec.ts` adds, replaces, and
removes photos at phone and desktop widths. It fits a detailed camera photo
under the upload limit, falls back to a smaller size when no 512-pixel JPEG
fits, and shows the details of each preparation failure. CI's Chromium cannot
reproduce Safari's larger JPEGs; on macOS, add `--browser=webkit` to run the
spec with Apple's JPEG encoder, which Safari also uses.
`tests/app/id-lookups.test.ts` plans the statements sent by thread reads,
replies, reactions, removals, and invitation revocation against a few hundred
analyzed rows per table, with sequential scans disabled, and requires each ID
lookup to use an `id` index. Focus, drafts,
navigation, rendering, spoilers, and visible access changes remain browser
assertions.

The browser-facing port routes application requests to Next and auth requests
to the real auth handlers with a local identity provider. This keeps OAuth redirects, state cookies, PKCE
verification, account linking, and sessions in the browser flow. The provider
supplies test identities; automated tests do not prove Google's availability
or production credentials. The harness also supplies a fictional TMDB catalog
and captures email locally. It does not use paid services or contact real
recipients. A full run checks:

- Four invited members complete email verification and required profiles.
- Completed invited signups create an accepted friendship with the creator.
  Pending signup gives no content access. Members using the same link do not
  automatically become friends with each other. Other friendships need an
  explicit request and acceptance.
- A recommendation appears in the friend's feed and title page, with one
  canonical item per action. Saving a title persists.
- Each feed supports replies, the latest-three preview, and inline expansion.
  Own replies appear immediately. Incoming items and replies wait behind
  **New activity**. Reordering preserves reading position and drafts.
  Spoilers require a reveal; replies survive a reload and targeted links.
- A movie or TV title can receive multiple standalone comments without an
  existing recommendation or watch action. Only title pages have their
  composer. The same entries and replies persist in all three feeds, with
  spoiler protection for the whole discussion and independent reply groups.
  Posting and refresh failures preserve comment drafts.
- A member posts without a title from the Your circle heading row. A friend
  reads, reacts, and replies on the friends feed and profile, and copies its
  `/?item=` link; title pages and nonfriends don't show it. The reply's
  notification opens the friends feed at the reply, and deletion keeps it.
- The fictional catalog's `tv:998020` lists seasons and episodes, so its
  composer offers Season and Episode pickers. Labels stay visible above the
  spoiler cover in all three feeds. Other TV fixtures list no seasons, so
  their comments post without a label. So do comments on `tv:998021`, whose
  details lack a season list, after the composer says seasons are
  unavailable.
- A nonfriend cannot read or write through direct API calls or the page.
- Unfriending removes open-page access and hides historical comments for
  remaining readers; refriending restores them.
- A blocked pair cannot see each other in a mutual friend's conversation,
  while the host retains visibility.
- The profile's More actions menu opens and moves by keyboard, closes on
  Escape, focus loss, or an outside click, and Unfriend and Block need the
  in-page confirmation. A confirmed Block opens the Friends page with a
  focused, dismissible notice and never reloads the hidden profile. Pending
  friend-request notifications accept, or decline after confirmation, by
  keyboard.
- Delete and Remove on comments, Decline on the Friends page, and Revoke
  invitation open the in-page confirmation, by keyboard and pointer at phone
  and desktop widths. Cancel keeps the item and returns focus; no browser
  dialog opens and no write is sent until the action is confirmed.
- A failed read keeps an open Unfriend, Friends-page Decline, Revoke, entry
  Delete, comment Remove, title page or entry top 10, or Remove review
  confirmation with focus on Cancel while the page hides; its action waits
  for the next read, sending nothing when pressed, and Cancel still closes
  it. On Account, a failed read keeps the
  deletion code step with its typed digits and focus, the final deletion
  confirmation, and Sign-in methods, whose actions wait the same way; the
  confirmed code still deletes the account without a second code.
- The Friends page orders its relationship sections and keeps row actions on
  the person's line at phone and desktop widths. Avatars keep their color
  after a rename and show a whole emoji initial.
- Feed, comment, and notification times use the relative format with the
  full local date and time on hover. They hydrate with Safari's date
  punctuation in UTC and Los Angeles. Feed entries show the release year, or
  only the kind without a release date. Each minute renders only the times
  whose text changes: at the reader's midnight on New Year's Eve, a time
  from the day that just ended becomes a date and older dates gain the
  ended year, and the next minute renders nothing.
- Title pages show compact entries with More actions ending the author
  line, and Start a conversation as a bordered button alone above the feed at
  phone and desktop widths. The friend line follows the synopsis, names up to
  three friends per group, and hides without a friend's action. Each
  name scrolls to and focuses its entry, including one waiting behind New
  activity. `tests/app/title-page.test.ts` covers the line's grouping, order,
  name limit, and friendship and blocking rules.
- The title header sets the watch status by the poster, then three equal
  tiles, Our picks, three lines of the synopsis, and the friend line, at phone
  and desktop widths in both themes, with nothing and everything chosen. At
  twice the text size on 390px and 320px screens, the tiles stack, the poster
  goes above, and every label shows whole. More opens a cut synopsis by
  keyboard and mouse, and a failed read leaves it open
  (`tests/browser/title-page.spec.ts`).
- Pressing a title page's poster by mouse, touch, or keyboard opens the
  trailer above the tiles, and pressing it again closes it, at phone and
  desktop widths in both themes and at twice the text size. An open watch
  status menu closes when the viewer moves into the player
  (`tests/browser/title-media.spec.ts`).
- Pressing a waiting For you card's poster by mouse, touch, or keyboard plays
  the trailer in a dialog over the list, and closing it returns to the card, at
  phone and desktop widths in both themes and at twice the text size. The
  list's refreshes neither close nor reload it
  (`tests/browser/for-you-trailers.spec.ts`).
- Title pages show the cast and crew row after Where to watch, which scrolls
  sideways by wheel, touch, and keyboard without moving the page, and shows
  whole names and roles at twice the text size, at phone and desktop widths
  (`tests/browser/title-credits.spec.ts`). `tests/app/title-credits.test.ts`
  covers who is listed, in which order and roles.
- A person in that row opens the page of their movies and shows, with their
  bio, Known for row, and filtered list, at phone and desktop widths in both
  themes and at twice the text size (`tests/browser/filmography.spec.ts`).
  `tests/app/filmography.test.ts` covers which titles it lists, their order
  and roles, the Known for rule, the cache, the request limit, and cleanup.
- What For you and Friends recommend cards hold below their links starts where
  the title's name does, beside the poster or beneath it, and an open review
  form spans its card on phones, at the usual and twice the text size on
  1280px, 390px, and 320px screens (`tests/browser/title-card-text.spec.ts`).
  The page the server sends lines up before any script runs, and an open status
  menu covers the next card.
- While a held navigation, title, or notification link waits for the next
  screen, the current screen stays in place, and the progress bar fades in
  across the top at phone and desktop widths. Background refreshes show no
  bar, and reduced motion keeps it still.
- The profile top 10 shows a scrolling row of numbered posters beneath the
  header, and its edit mode moves and removes entries with focus following
  them, at phone and desktop widths. A failed read keeps edit mode open with
  its focus, and its changes wait for the next read. Title pages add titles,
  replace one through the full-list prompt, and confirm, like full feed
  entries, before a top 10 title loses its Recommend. Ranks appear beside
  friends' names in the friend line, suggestions, and Friends recommend.
- The title page's Watch together button saves a title with friends, offers
  the last one picked, and wraps whole at twice the text size with a long
  name. A feed entry's status menu does the same, and the pair's page lists
  their picks above what both want to watch, for both friends
  (`tests/browser/our-picks.spec.ts`). `tests/app/picks.test.ts` covers
  access, notifications, and Watched together.
- Search and Watch together rows clamp descriptions to two lines and end in a
  chevron. Watch together prompts a viewer without saved services to save
  them on Account.
- Friends recommend orders and names recommending friends, filters by Movies
  or TV and by My services across tabs, and saves to Want to watch inline and
  from title pages with the `friends_recommend` surface. Its tab survives
  searches, history, and reloads. It hides a title finished on its title
  page; Show finished keeps its state across tabs and starts off after a
  reload. `tests/app/friends-recommend.test.ts` covers the order, top 10
  weights, the current-friend audience, which actions count, the viewer's own
  status, the response fields, which titles the Finished filter hides, with
  its empty messages, and the 50-title cap with each filter applied before
  it.
- For you explains itself and copies its prompt until the first
  recommendation. At phone width, a new one then takes a status, a note from
  its menu, and a dismissal in one press. A second press while it saves sends
  nothing, and a failure leaves the card with its error. Focus moves to the next card, and
  the dismissed one appears in Past recommendations with its note, which can
  still change. New marks clear once the member leaves the tab,
  and stay cleared after Back from a title page, for recommendations that
  arrived while the tab was open too. Those leave no count on the tab either.
  Opening the tab marks its bell entry read and clears the badge before any poll,
  and a batch that arrives while the bell is open over the tab shows as read.
  A hidden page reads nothing until it shows, and then only the titles on it.
  The three tab labels and a two-digit count fit on one line down to 360px, in
  Arial too, and wrap inside the page with double-size text. Saves report the `for_you` surface. A top 10
  title asks before it leaves the list, a note survives a failed read, and
  Show more pages the past ones. Dismissing the last one drops an unsaved note
  and moves focus to Past recommendations. A waiting and a past card's menu
  opens by keyboard without opening the title, closes on Escape, and returns
  focus. It recommends, with a failure on its card, opens the saved review with
  its rating, text, spoiler mark, and mention, and copies the title's plain
  link. The longest status shares its row with Dismiss down to 360px, in Arial too.
  `tests/app/for-you.test.ts` covers the order, the statuses that leave a card
  in place, the member's own review and Recommend on both kinds of card, which
  are new, the filters and what they say they hide, and paging.
- Invitations can be created and revoked.
- In both the light and dark color schemes, every visible text meets 4.5:1
  and only theme colors are painted. This covers sign-in, setup, credits,
  the privacy policy, and member pages with feeds, menus, notifications, and
  confirmations at phone and desktop widths, and the offline page at phone
  width.
  `tests/app/theme.test.ts` checks that stylesheets use only theme values,
  that each light value has a dark one, and the contrast of their pairings.
- A failed feed entry, comment, title header, Friends row, profile,
  confirmation, invitation, or sign-out action shows its error beneath that
  control at phone and desktop widths. Other controls stay usable, and no
  page-level error appears.
- Pending feed entry, title header, Post, profile, confirmation, Friends row,
  notification, invitation, and Account actions keep keyboard focus, and
  repeated presses send no second request. Focus then stays on the control
  or moves to its replacement or result. Feed, title, Post, and profile
  actions are checked at phone and desktop widths.
- Cookie-free preview requests follow invitation redirects and receive metadata
  in the HTML head for mobile, desktop, and social crawler user agents. The
  public PNG is reachable and has the declared dimensions. Preview requests
  preserve invitation usage and the recipient's signup cookie.
- Google signup shows an existing connection and removes the connect button.
  A wrong email code is rejected; a valid code returns to the same profile.
- An email-created account can recover from a provider request failure,
  canceled consent, and a mismatched Google email. Error messages survive the
  account refresh. Successful linking persists after reload, and subsequent
  Google sign-in returns to the existing profile.
- A limited code request shows the limit message and allows retry.
- Failed sign-out and Google sign-in requests show an error and allow retry.
  A pending member can finish signup through a replacement invitation.
- A signed-out visitor to a title reply link returns to that reply after an
  email code at phone width, after a canceled Google attempt, and after the
  session ends during a refresh. An invited Google signup at desktop width
  returns there after setup. External return paths lead to the friends feed.
- Stalled email code, Google link, and sign-out requests time out after
  fifteen seconds with a retry message and re-enable their controls.
- Reply drafts survive failed refreshes and typing during a pending post.
  Refresh failures hide server content until access is checked again;
  unrelated refreshes do not clear action errors.
- Slow refreshes still deliver new replies and revoke access. A refresh that
  exceeds ten seconds hides server content; later recovery retains the draft.
- Unchanged screen refreshes answer 304 without a body and commit no React
  render, counted through a stub DevTools hook, so reply drafts stay put.
  The page load isn't read again. Changes still arrive, and relative times
  advance each minute. `tests/app/screen-refresh.test.ts` covers every
  screen kind, the page's first version, each visible change, and versions
  sent by other members or for unreadable screens. It also checks that an
  unchanged feed or profile poll reads none of those screens' tables, that
  each change a paged feed or profile shows reaches a held version, and that
  every table those screens read has the change mark's trigger.
- The friends feed and profiles show 50 entries and Show older; the older
  page shows at once, polls keep the longer window, other people's new
  activity still waits behind New activity, and a link to an entry older
  than the page opens it. `tests/app/feed-pages.test.ts` covers the windows,
  ties at a page's end, link targets, profiles, unreadable and empty
  histories, access changes, and reads without a window, which get the
  newest page.
- A failed notification Accept, Decline, selection, or Mark all as read
  keeps the panel's list and focus and shows its message beside that
  control. A notifications read past its deadline says "Refresh timed out.
  Please try again." and Try again recovers.
- The open notification panel reads once when the page becomes visible and
  not on focus. Its unchanged polls answer 304 without a body and commit no
  render; arrivals still appear, and Mark all as read sends the shown page's
  boundary. `tests/app/notifications.test.ts` covers versions for the latest
  and older pages, arrivals that keep an older page's boundary, and reads.
- Missing titles, people, and pages respond 404 with the member's navigation
  and the reason, through page loads and client navigation. Polling continues
  through 503 refreshes and stops after a permanent error until the reader
  tries again or returns to the page. The catalog fixture has no title
  `movie:987690`.
- Circle and profile feed cards and the title header switch the viewer
  between Want to watch and Recommend. Selecting either clears the other;
  selecting the active action clears it. Both controls show the viewer's
  current state, including after reload. Clearing the last
  activity flag hides an empty card, while visible comments keep its thread
  listed. Restoring either action reuses its original entry and replies.
- The title page's status menu sets, dates, and clears statuses by pointer
  and keyboard, lists Caught up only for TV shows, and stays on screen at
  phone and desktop widths. A friend sees one progress entry, saves its title
  from the entry's status menu, and then sees their own status on its button.
  Clearing keeps an entry with replies, marked as removed. The status button
  shows its menu chevron after the label, with and without a status, at phone
  and desktop widths, and flips it while open.
- Full feed entries in every feed hold the watch status menu, React, and
  Comment on one line at 390px, and their More actions menu the rest, with no
  top 10 action: Recommend, Rate or review, the copy link, and Report, or
  Delete on the reader's own writing. Compact entries leave out the title
  actions. The menu works by keyboard, closes on Escape, focus loss, or an
  outside click, and stays on screen with larger text. The watch status shows
  its words where they fit on the line, and its icon alone beside reaction
  counts, with larger text, or on narrower screens that leave no room. From
  a feed, the status menu sets and clears every status and the
  last-finished date, saves Want to watch with its surface, and moves focus
  on when the reader's own entry leaves. Its panel stays between a phone's
  header and bar, opening upward low on the screen and scrolling into view
  when there is no room above. The review editor saves, edits, and
  removes a review, a failed read keeps its Remove question, and removing it
  from the reader's own review entry moves focus on too
  (`tests/browser/feed-entry-actions.spec.ts`).
- The title page's review form rates by pointer and keyboard, saves text, and
  fits phone and desktop widths. A failed save keeps the draft. A friend reads
  the review in the friends, profile, and title feeds, replies, and reacts, and
  the comment notification opens the review. Edits update the same entry with
  an Edited label; a spoiler flag hides the text and discussion but not the
  stars. Removal asks first and keeps an entry with replies.

Database tests additionally cover concurrent signup limits, rollback after
username conflicts, expiry, code/account identity, explicit Google and Apple
linking, native Apple and Google ID-token sign-in with Apple token revocation,
one-level reply grouping, host removal, and encrypted email delivery retries.
They verify automatic inviter friendships for email and Google signup, legacy
links, and replacement invitations. Retrying setup does not consume another
use or restore a friendship after unfriending or blocking. Invites refreshes
don't wait for the shared write lock, and writes stop waiting for it with a
retryable error. Watch status tests cover each status and transition, its
interplay with Recommend and Want to watch, the progress entry lifecycle,
date validation, audience and blocking, notifications, and migration 018
with the previous release's writes. Review tests cover validation, edits,
removal and reuse, reactions on removed reviews, audience and blocking,
notifications, the conversation measure, and migration 022 with the previous
release's writes. Discussion post tests cover posts without a title through
the same audience, reply, reaction, removal, notification, link, and usage
rules, label validation and TMDB season lists, and migration 024 with the
previous release's writes.
`tests/app/failure-logs.test.ts` and `tests/app/email.test.ts` capture the
[failure logs](deployment.md#failure-logs) of request, page, route, Better
Auth callback and endpoint, worker, and Resend failures, and of failures
Better Auth catches itself: a Google ID token signup whose account insert
fails, a failed session read, and a failed OAuth state read, beside an unknown
OAuth state that logs nothing. A write or sign-in whose client closes its
connection before the body is read logs nothing either; those tests send it
over a real connection, through Next's own request adapter.
`tests/app/sentry-reports.test.ts` checks the
[failure reports in Sentry](deployment.md#failure-reports-in-sentry). A
request failure's envelope carries the logged fields, frames, and request ID
tag but no message, and the response doesn't wait for it; a failed worker
pass reports too. A rejected or unreachable endpoint prints
`sentry report failed` without reaching the caller, an invalid DSN prints it
and sends nothing, and without a DSN a failure is only logged. The suite also
fails polls the same way, as in a database outage, which must each log a line
with its request ID while only the first goes to Sentry, and another action's
failure must report at once. On a fake clock it checks folded reports: the
hourly report with the folded count and latest request ID, and the end of a
fold after an hour without a failure of its kind.
`tests/app/catalog.test.ts` captures TMDB failures, invalid TMDB answers, and
catalog cache failures, once for each request;
`tests/app/availability.test.ts`, `tests/app/discussion-labels.test.ts`, and
`tests/app/shared-links.test.ts` capture invalid watch-provider, season,
episode, and find answers; and
`tests/app/authentication.test.ts` the code email budgets' refusals.
They compare the logged fields exactly, check that comment text, search terms, addresses, codes, cookies, keys, and error messages stay
out, and confirm that permanent Resend rejections are not retried. The Better
Auth failure tests check everything printed, Better Auth's own lines included.
A request failure names the generated request ID, and
`tests/app/profile-photos.test.ts` checks that a failed Use my Google photo
request names the client's.
`tests/app/retention.test.ts` runs the worker's periodic cleanup, which must
delete expired sessions with their push devices and pending pushes,
notifications more than a year old that are read or hidden from their
recipient but no unread ones the recipient can see or a suspension hides,
and the
[catalog rows](title-catalog.md#catalog-retention) of titles nothing
references once they have been expired for 30 days, keeping new search
results, recent refreshes, and every referenced title's rows. When its first
step's delete fails, the pass must still succeed and the later steps run,
and two failing runs must print two `worker cleanup failed` lines but reach
Sentry once.
`tests/app/google-client-check.test.ts` runs that cleanup's
[Google client check](deployment.md#google-client-check) against the fake
Google token endpoint: it logs `google client rejected` with only the status
and `invalid_client` for a rotated secret, and nothing for `invalid_grant`,
a network failure, or missing Google settings, and it checks at most once an
hour.
`tests/app/email.test.ts` also runs `scripts/worker.ts` with fetch disabled. The
worker refuses to start without the Resend settings, deletes expired jobs on its
first pass, says once each that push delivery is off without APNs settings and
that Pushover alerts are off without Pushover settings, and exits cleanly on
SIGTERM. With PostgreSQL unreachable, it keeps running, logs the email loop's
failure and the push and report alert loops' cleanup failures once each, and
stops during its backoff.
[Database failures](https://github.com/jubishop/screenr/issues/358) have their
own tests. `tests/app/database-connections.test.ts` ends an idle pooled
connection and a transaction's connection from another one, and checks that
each is logged once without stopping the process, that the transaction
rethrows its own error rather than its failed `ROLLBACK`'s, and that the
broken client is released. It runs that transaction through another copy of
`src/server/db.ts` too, as the production build's other server bundles and
development reloads do, and checks in a production process that two copies
share [one pool](deployment.md#database-connections). It holds a screen's
unread count behind another connection's lock while the screen read fails,
and the screen must not answer until the count finishes. It checks that a
test's table reset waits for a query the previous test left running, and
fails on `Promise.all` in server code.
`tests/app/email.test.ts` fails the database
while Resend accepts a send, which must hold the job for a minute and then
retry it with the same key, and `tests/app/migrations.test.ts` ends a
migration's connection, which must fail with that connection's error and
release the client; a migration run stopped by the migration lock must cause
no PostgreSQL warnings. `tests/app/notification-email.test.ts` fails an
activity email's database read, which must still record the attempt and its
backoff. It also hangs Resend during an activity email, while member writes
must still succeed, and commits a block or opt-out during a failed send,
which must leave the job stale and never retried
([issue #359](https://github.com/jubishop/screenr/issues/359)).
`tests/app/worker-loop.test.ts` runs a worker loop on a fake clock and checks
its backoff, its one line per kind of failure, the hourly repeat, and its
recovery line, and that each line it logs goes to Sentry unfolded. Over an
hour of passes whose cleanup has a step that always fails, the loop must keep
its one-second pause and run the other step every minute, and the failing
step must log every minute but reach Sentry once.
`tests/app/push-delivery.test.ts` sends
[pushes](notifications.md#push-delivery) to two fake APNs servers, one per
environment, that speak HTTP/2 without TLS on loopback. It checks each kind's
payload and headers, verifies the provider token's signature with the test
key's public key and its 50-minute reuse, and covers per-kind settings,
including badge-only updates for kinds turned off, and visibility, read
state, expired sessions, and moved tokens at send time. It also checks that
rejected tokens delete their device, that other rejections and retryable
failures, including a stream that ends without a status, are logged without
tokens, badge-only updates, and reconnection
after GOAWAY or a lost connection, and that a failing delete of expired
jobs logs `worker cleanup failed` while the pass still sends. Its fake host
sends GOAWAY ahead of the answer to a push in flight, so the test needs no
fixed wait: that push finishes on its connection and the next one connects
again. Each read action, friendship change, reply removal, and account
deletion, from the web or the app, sends a badge-only update with the new
count to each member whose count it changed, including people sent a reply
on the changed friends' entries. Changes that leave every count unchanged,
and failed ones, queue none. An update a read finds waiting goes out with the
count after the read commits, whether a worker pass comes before or after the
read queues it, and a read that finds the update held queues another.
Operational tests check rejection of incorrectly named SQL migrations before
schema changes begin. Project Starter's own tests cover the
[deploy kit](deployment.md#deploy-kit): its receiver, activation, rollback,
units, sandbox, and backup jobs with their retries and alerts. Screenr's
`tests/test_deploy_settings.py` renders the units from its settings and
`ops/host/` with the kit's code, and checks what Screenr decided about them,
such as which pages a deployment requires, how long the journal lasts, and
that no unit takes PostgreSQL's files. `tests/app/backup-restore.test.ts` runs
a real round trip on the test server
([#384](https://github.com/jubishop/screenr/issues/384)): the kit's
`host-job` dumps the test database, then restores the dump into a scratch
database and runs the `verifyQuery` setting there, with its own PostgreSQL
commands and flags. Only restic and the host's paths and connection are
faked. A flag or schema change that leaves backups
unrestorable fails it, but production restores as a non-superuser role and
the test as a superuser, so a restore that needs more privilege still shows
only in the weekly check. The test uses the PostgreSQL client commands of the
server's major release: from `/usr/lib/postgresql/<major>/bin` as production
does, from Homebrew's `postgresql@<major>`, or else from `PATH`. It fails
naming them when none has them. The restore check's `dropdb` waits for a
checkpoint. On a busy Mac it was the slowest step, at 1 to 3 seconds, and
the whole test once took 43 seconds during a full local run, so a shared
server's checkpoint waits
([#447](https://github.com/jubishop/screenr/issues/447)) can slow it.
Release packaging runs only in Linux CI, so
`tests/app/release-package.test.ts` checks locally that the package includes
every module its maintenance scripts load
([#201](https://github.com/jubishop/screenr/issues/201)). It parses the
scripts production runs from the release, which `maintenanceScripts` in
`scripts/release-paths.ts` lists, with TypeScript's parser and follows their
`import`, `export … from`, and literal `import()` specifiers, including
extensionless and index paths. It skips `import type`,
`export type`, comments, and strings. It fails when a reached local module is
outside the paths in `scripts/release-paths.ts`, which `scripts/package.ts`
copies. It also fails on an unresolved import, a computed `import()`, a
package outside the production dependencies, a script that the deploy
settings run, or that a runbook or tool runs through `run-release-script`, but
the list leaves out, or a release path that copies any other file from
`scripts/`.
On Linux x64, the same file runs `scripts/package.ts` in a stand-in checkout
whose `node_modules` has a package that its release lacks. The packaging
check must fail when the packaged server or migration loads that package,
pass once the release has it, and refuse to stage the release below a
directory with `node_modules`
([#370](https://github.com/jubishop/screenr/issues/370)). It must also fail
when the packaged `/privacy` lacks its plain `mailto:` link
([#810](https://github.com/jubishop/screenr/issues/810)), when
`/api/health` or `/privacy` redirects, even to a page that would pass
([#963](https://github.com/jubishop/screenr/issues/963)), or when the
packaged server warns that `metadataBase` is not set
([#819](https://github.com/jubishop/screenr/issues/819)).
An authentication test confirms that a Better Auth schema mismatch fails that
session request.
The proxy test runs the production Caddy routes on loopback with a temporary
certificate and a fixture upstream that sends the app's security headers from
`next.config.ts` and `src/proxy.ts`. It verifies the `screenr.club` site,
client IP forwarding, that each security header reaches the client exactly
once, and old invitation/title redirects with their paths and queries intact.
Run it alone as [one suite](#running-one-suite) shows. It does not verify
public DNS, Cloudflare certificates, or real provider configuration. Locally it
uses any installed Caddy. In CI it also requires `caddy version` to report the
release pinned to match production; see
[CI Caddy](development-workflow.md#ci-caddy).
The browser test writes mobile and desktop screenshots to `.cache/` and
keeps failure traces in `test-results/`.

### Line and branch coverage

Measure how much of `src/` the application tests exercise:

```sh
npm run test:coverage
npm run test:coverage -- tests/app/catalog.test.ts
```

The command prepares the test database like `npm test`, honors
`TEST_DATABASE_URL`, and runs every application test serially, or only the
named files. Node's built-in test coverage then prints line, branch, and
function percentages and uncovered line numbers for each `src/` file those
tests load. A failing test fails the command. It sets no thresholds and is
opt-in: `bin/check --full` and CI do not run it. Use it to find untested paths
before writing tests. `tests/app/test-coverage.test.ts` covers its scope and
exit status; [#156](https://github.com/jubishop/screenr/issues/156) added it.

The report reflects application tests only. Files that no application test
loads, such as pages and most components that the browser suite exercises,
do not appear. Browser runs and `scripts/` are not measured. Source maps
translate tsx's compiled output back to TypeScript lines, so the uncovered
column can also list a few nonexecutable lines, such as leading comments,
imports, or exported function declarations. Check listed lines against the
source.

## Security policy reports

Browser tests run under the production security headers from the
[deployment decision](deployment.md#provisioning). The shared fixture in
`scripts/browser-test.ts` fails a test when any of its browser contexts
reports a `Content-Security-Policy` violation, a feature blocked by the
permissions policy, or a `Permissions-Policy` header error, and lists each
report. A new cross-origin image, frame, or script, or a newly used browser
feature, therefore needs a policy change. `tests/app/browser-script-guard.test.ts`
covers these reports.

`tests/browser/security-headers.spec.ts` checks the exact headers on pages,
redirects, API responses, and static files. The public pages `/login`,
`/credits`, `/terms`, `/privacy`, `/support`, `/docs/api`, and
`/docs/recommendations` answer 200 to a signed-out request, with no sign-in
redirect. Every script a page renders carries that response's new nonce, even
when the request supplies its own policy, and the browser reports unused
features as denied.
`tests/app/content-security-policy.test.ts` covers the nonce and the
development-only `'unsafe-eval'`. The trailer test checks that the open
player keeps its delegated features.

## Failed script loads

The shared fixture in `scripts/browser-test.ts` monitors essential local script
loads in default and manually created browser contexts. A failed transport or
HTTP error on a GET for `/_next/static/*.js` closes the test's contexts, with
the browser error and script path as the reason. Browser actions stop promptly
instead of waiting for an unrelated disabled control, and the test fails with
that error even if it catches the interrupted action. Playwright keeps the
failure trace in `test-results/`, which CI uploads as its failure artifact.
Ordinary navigation cancellations and context cleanup are excluded. API and
third-party failures are outside this guard. A test that deliberately fails a
script must list its exact path in `expectedScriptFailures`; there is no
suite-wide retry or blanket failure suppression.
`tests/app/browser-script-guard.test.ts` covers these cases.

**Outcome:** [#69](https://github.com/jubishop/screenr/issues/69) added
permanent reports for intermittent `net::ERR_INVALID_HTTP_RESPONSE` script
failures under development serving. While
[#83](https://github.com/jubishop/screenr/issues/83) was open, PR #85 added this
guard and a proxy capture of each script's original transport. #83 then traced
a captured recurrence to an IPv6 self-connection
([correction evidence](https://github.com/jubishop/screenr/issues/83#issuecomment-5610397464)):
the harness advertised `localhost` while listening only on IPv4, so Chromium
could connect to its own socket and read its own request as an invalid
response. The harness now advertises `127.0.0.1`, and
`tests/app/browser-harness.test.ts` covers that boundary. The correction did
not establish the cause of every earlier report.
[#84](https://github.com/jubishop/screenr/issues/84) later made production
builds the default serving mode; see the archived
[serving-mode evaluation](archive/browser-production.md).
[#157](https://github.com/jubishop/screenr/issues/157) retired the reports and
the transport capture and kept the guard. Local `.cache/browser-failures/`
directories from earlier runs can be deleted.

**Decision — 2026-10-12:** Keep the prompt-failure guard in
`scripts/browser-test.ts`, which fails a test as soon as an essential local
script fails to load. Retire the transport capture: the proxy socket ring,
the original-transport snapshot, comparison probes, `script-diagnostics.json`
reports, the `.cache/browser-failures/` archive, and their tests.
Implemented in [#157](https://github.com/jubishop/screenr/issues/157). This
supersedes the 2026-09-08 decision to keep these diagnostics permanently for
#69, and the 2026-09-09 decision to run the capture in ordinary browser runs
through PR #85 while #83 stayed open.

**Why:** #83 closed after its IPv6 self-connection correction, and browser
tests now default to production serving. The guard still prevents hung tests
and keeps the browser error and trace, while the capture added socket
wrapping to every run for a fault that no longer occurs. Git history retains
the recorder if the failure returns.

**Rejected alternatives:** Keeping the full recorder as insurance, and
removing the guard as well.

## Failure lines

A test run fails on any structured failure line that no test expects: the
JSON line with an `"event"` field that `logFailure` prints
([failure logs](deployment.md#failure-logs)). Application test runs also
fail on Better Auth's own unstructured lines, such as
`WARN [Better Auth]: Invalid id token`.

- **Application tests:** `npm test` and `npm run test:coverage` load
  `tests/app/failure-guard.ts` into every test file's process. It fails a
  test that prints a failure line or Better Auth line it didn't capture, and
  fails the file for a line printed outside any test. It checks a test after
  the test's `afterEach` hooks and `t.after()` cleanups, which count as part
  of the test, so a test it fails still closes its servers and restores its
  mocks ([#474](https://github.com/jubishop/screenr/issues/474)). A test
  that fails something on purpose reads its lines with `captureFailures()`
  from `tests/app/social-fixture.ts`, which captures `console.error` and
  `console.warn`, passing its test context for a capture that ends with the
  test, and asserts them, for example with `failureEvents()`. It checks that
  a value, such as a request's path or an error's message, stayed out of
  them with `assertNotLogged()` from the same file, which reads the lines
  without the checkout's own path: stack frames name files by that path, and
  it can hold any word, as every checkout under macOS's `/private/tmp` holds
  `private` ([#487](https://github.com/jubishop/screenr/issues/487)). An
  iPhone fixture case lists its lines in `failures`. A request to a
  rate-limited auth instance sends `clientAddress` from the same file, as
  production's proxy forwards each client's address; without one, Better
  Auth warns that it fell back to a shared bucket, once in each test file's
  process, in whichever test sent the first such request
  ([#481](https://github.com/jubishop/screenr/issues/481)).
- **Deliberate lines the guard doesn't flag:** a test that causes one of
  these captures and asserts it too, though the guard would let it print
  ([#491](https://github.com/jubishop/screenr/issues/491)). A test that
  deletes an account reads the `account deleted` record that each deletion
  prints for the journal with `captureLog()` from
  `tests/app/social-fixture.ts`, which captures `console.log`; an iPhone
  fixture case lists the record in `logs`. A test that breaks the browser
  proxy's upstream on purpose captures `console.error` and asserts the
  proxy's `Browser fixture upstream failure` line.
- **Browser runs:** `scripts/browser-server.ts` writes the application's
  failure lines, with when each printed, to
  `.cache/browser-failure-lines.jsonl`, which each run starts over, instead
  of passing them to Playwright's `[WebServer]` output. Once the run ends,
  `tests/browser/failure-line-reporter.ts` fails it on any line that
  `tests/browser/expected-failure-lines.ts` doesn't expect, naming its event
  and the specs that ran when it printed. An entry there names the specs that
  cause a line on purpose, the fields the line carries, and why. A deliberate
  failure in the fake catalog belongs on a title that only the specs testing
  it open, so other specs never print its line.

`tests/app/failure-line-checks.test.ts` covers both.

**Decision — 2026-11-01:** fail test runs on failure lines that no test
expects, as above. Settled by the agent as routine in
[#434](https://github.com/jubishop/screenr/issues/434); the user may override
it.

**Why:** failure lines that print on every run teach readers to ignore them,
which buries a real failure. The guard keeps any kind from returning
unnoticed, as invalid TMDB answers did before
[#425](https://github.com/jubishop/screenr/issues/425).

**Tradeoff:** a browser line's spec comes from timing, since two workers
share one server, so another spec's identical line passes when it prints
while the expecting spec runs.

**Decision — 2026-11-04:** application test runs also fail on Better Auth
lines that no test captures, and tests that cause one on purpose capture and
assert it. Settled by the agent as routine in
[#481](https://github.com/jubishop/screenr/issues/481); the user may
override it.

**Why:** the same as for failure lines: 13 Better Auth lines printed on
every `npm test` run, and nothing kept more from piling up.

**Decision — 2026-11-04:** tests capture and assert the `account deleted`
records and the browser proxy's upstream failure lines they cause, and the
guard flags no new kinds. Settled by the agent as routine in
[#491](https://github.com/jubishop/screenr/issues/491); the user may
override it.

**Why:** 12 `account deleted` records and 3 proxy lines with stack traces
printed on every `npm test` run, which teaches readers to ignore the output.
Production prints the `account deleted` record on purpose, and the proxy's
lines come only from tests that break its upstream on purpose, so capturing
each line where it is caused is enough.

**Rejected alternatives:** having the guard flag every `console.log` JSON
record or every proxy line.

## Hung tests and open files

`npm test` and `npm run test:coverage` give every application test and hook
node:test's `--test-timeout` of `testTimeout` from
`tests/app/process-waits.ts`: 210 seconds, 30 above the shared `hang` bound
that [process test waits](../memory/process-test-waits.md) describes. A wait
bounded by `hang` fails first, with its own message, so the timeout ends only
a test that awaits something with no bound, such as a pool event that never
comes. node:test reports that test by name as it fails, with
`test timed out after 210000ms` in the run's summary.

Both commands also load `tests/app/exit-guard.ts` into every test file's
process. node:test ends a file only once nothing holds its process open, so
a timer, server, socket, or worker loop that a test left running kept the
file, and the run, open with nothing failed. Once a file's tests finish, the
guard ends a process that still runs:

- If every test passed, it waits `hang`, then fails the file and lists what
  held it open, as `process.getActiveResourcesInfo()` names it, such as
  `Timeout` or `TCPSocketWrap`.
- If a test failed, it ends the file as soon as the file's after hooks
  finish and every result has reached the runner, as `--test-force-exit`
  would. A test that times out never runs the rest of its body, its `finally`
  included, so what it started still runs. node:test queues results faster
  than it writes them, so until
  [#966](https://github.com/jubishop/screenr/issues/966) the guard could end
  a large file before they were out, and the run's totals and list of
  failures fell short.

The `hang` bound counts from the end of the file's last test, so it also
ends a file whose root `after` hooks hang. When one of those hooks fails,
node:test skips the rest, and the bound ends that file too.
`tests/app/exit-guard.test.ts` covers each case.

In CI, an app job takes under 4 minutes, setup included, so a hung test
fails, naming itself, within the job's 8-minute limit, as
`tests/app/process-waits.test.ts` checks. Every suite that uses the test
database calls `useDatabase()`, so in each, a test that times out while it
holds a pool client or runs a query costs its file about that one test
timeout: the later table resets fail at once, naming the test, and the root
`after` hook skips the suite's `cleanUp` and `db.end()`, which would wait for
that client until the guard's `hang` bound ended the file. Before
[#651](https://github.com/jubishop/screenr/issues/651), each of those two
waits added `hang`, and a file whose first test held a client took 573
seconds; it now takes 215. Until
[#798](https://github.com/jubishop/screenr/issues/798), seven suites
registered their own hooks, so a hung client's locks could cost each later
reset a test timeout, and their `db.end()` waited out `hang`, which could
outlast the job. Should a hang still outlast the job, the log names the test
before CI cancels it, and a local run finishes with the whole summary.

**Decision — 2026-11-10:** fail a file that its passing tests leave open,
after `hang`, rather than end every file at once with `--test-force-exit`,
and end a file at once only after one of its tests failed. Settled by the
agent as routine in [#647](https://github.com/jubishop/screenr/issues/647);
the user may override it.

**Why:** `--test-force-exit` would also end a passing file that leaks a
timer, server, or worker loop, which hides the leak. A file whose test failed
already fails, and its test may have left a wait running that never ends;
waiting `hang` for it after a test timeout would make one hang outlast the
app job. Before [#637](https://github.com/jubishop/screenr/issues/637), a
failed wait in `tests/app/failure-logs.test.ts` left its worker loop running,
and the file ran until it was killed.

**Tradeoff:** a file whose test failed ends without waiting for what its
tests left closing, and without naming what held it open, so a leak in a
failing file shows only once its tests pass.
