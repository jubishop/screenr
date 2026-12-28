---
status: current
---

# Testing Screenr

This guide covers the test commands, the site tests, shared fixtures, the iPhone
API fixtures, coverage, and what fails a run besides an assertion. The iPhone
app's own suites are in the [app guide](../ios/README.md#checks). Complete
[local setup](running-screenr.md#local-setup) first. The
[development workflow](development-workflow.md#testing) records the decisions
behind coverage placement and validation modes.

## Running checks

```sh
bin/check --full
```

[Setup](development-workflow.md#setup) installs the packages that these checks
need, in each new worktree too. After pulling a lockfile change, rerun
`bin/setup-application`.

`bin/check --full` preserves the repository foundation tests and adds
formatting, TypeScript, PostgreSQL tests, a fresh production build, and the
[site tests](#site-tests) against it. Plain `bin/check` runs only fast
repository static checks, and `bin/check --documents-only` only the Markdown
checks, which Markdown edits pass before they are pushed and need no other
checks. Follow the
[local and CI validation policy](development-workflow.md#local-and-ci-validation)
for focused checks during implementation and full validation before merge. CI
runs on Linux and has no iOS job, so iOS changes need `bin/check-ios` on a Mac
before every push, which a
[pre-push hook](development-workflow.md#ios-checks-before-a-push) enforces. The
local server on port 5439 holds each checkout's own test databases, so checkouts
can run tests at the same time; see
[checkout test databases](#checkout-test-databases). Override the application
test database with `TEST_DATABASE_URL`. The test role must be able to create
databases. All test databases are disposable and are reset by the tests; never
point these commands at a database with records to keep.

## Running one suite

Application and database tests use `tests/app/<feature>.test.ts`. Each feature
file has one feature responsibility; do not recreate a catch-all suite or divide
a feature into numbered fragments. Shared helpers don't use the `.test.ts`
suffix, and feature-only helpers stay beside their tests.

With the latest Node LTS release selected, run one suite by its filename:

```sh
npx tsx scripts/test-database.ts
npx tsx --import ./tests/app/failure-guard.ts --import ./tests/app/exit-guard.ts --test --test-timeout=210000 tests/app/reactions.test.ts
```

The `--import` options load the [failure line](#failure-lines) and
[exit](#hung-tests-and-open-files) guards, and `--test-timeout` sets the
[test timeout](#hung-tests-and-open-files), as `npm test` does.

`npm test` discovers all application `*.test.ts` files and keeps file
execution serial. CI splits them into shards on separate runners: set
`SCREENR_TEST_SHARD=2/3` for the second of three. See
[CI jobs](development-workflow.md#ci-jobs). On a Mac, run a whole suite
through `bin/check-application --part app` or `--part site`, which waits for the
[application check slot](development-workflow.md#application-check-slots);
the npm scripts take none.

Long scenarios that follow the same saved entries, drafts, or identities
through later changes stay as one scenario. Their later checks depend on the
earlier state, so splitting them would remove the persistence,
authorization, or state-preservation evidence.

## Checkout test databases

Application tests default to a database named
`screenr_app_<checkout hash>_test`, derived from the checkout's canonical path,
and the [site tests](#site-tests) use the same one. Concurrent
checkouts on one machine therefore never share a database or reset each
other's tables. An explicit `TEST_DATABASE_URL` overrides the default and is
used as named; CI sets it on each runner.

Preparing a checkout's own application or
[synthetic circles](development-workflow.md#synthetic-circles) database
records the checkout's path in the database comment. Each such preparation
then drops the checkout databases whose recorded checkout no longer exists,
so removing a worktree frees its databases on the next test run in any
checkout. A database without a record, left by an interrupted preparation, is
dropped too; its checkout's next run recreates and records it. A database stays
while a process is connected to it.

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

## Site tests

`npm run test:site` starts the production build in `.next/`, as a release runs
it, and requests it as browsers, message apps, and the iPhone app do. It answers
for `https://screenr.club` on a free local port, and each request carries the
headers Caddy adds in production, so its links, cookies, and rewrites are the
ones members get. Run it after `npm run build`;
`bin/check-application --part site` runs both. `tests/site/server.ts` starts it
from a copy, `.next/site-test`, so packaging finds the build untouched.

`tests/site/site.test.ts` covers what only the build can show:

- Every page and documentation address, with the styles, scripts, and images
  they load, and the addresses that went with the web app, which answer 404.
- Each kind of [invitation link](website.md#invitation-links) on an iPhone, a
  Mac, Android, Windows, and message apps' previews, and each kind of
  [member link](website.md#member-links).
- Which pages [search engines](website.md#search-engines) may index, the
  security headers on pages, APIs, redirects, and files, and each response's new
  nonce on every script.
- The kept APIs with a member's bearer token, and that a session cookie signs no
  one in.

It fails on any [failure line](#failure-lines) the server prints. The rest of
the API is proved by the application tests, which call its handlers directly,
and the build's sign-in route also runs in the
[release packaging check](deployment.md#build-and-activate-a-release) and the
deployment's public checks.

`npm run build` runs `scripts/build.ts`, which fails on a build that prints a
warning, a `⚠` line or Turbopack's `Turbopack build encountered N warnings`
summary, and names each one
([#815](https://github.com/jubishop/screenr/issues/815)). A warning that prints
on every build hides a new one that matters, as the Edge Runtime warnings of
[#809](https://github.com/jubishop/screenr/issues/809) did. Dependency warnings
count too, so the change that brings one fixes it or allows it by name: a `⚠`
line in `scripts/build.ts`, with its reason, and a Turbopack warning with
`turbopack.ignoreIssue` in `next.config.ts`. The allowed lines include Next's
`⚠ No build cache found`, which CI's builds print because no job keeps a
`.next/cache`. `tests/app/build.test.ts` covers it.

## Fixtures

- Every application suite that uses the test database or server modules imports
  [social-fixture.ts](../tests/app/social-fixture.ts) first. Before server
  modules load, the module validates the test database, exported as
  `testDatabaseURL`, and sets authentication configuration. It also clears
  provider settings inherited from the shell: the TMDB token and catalog URL,
  the Wikidata test URL, the email transport, Resend key and sender, the Google
  client, the Sign in with Apple settings, and the Sentry DSN. Tests therefore
  never call TMDB, Wikidata, Resend, Google, Apple, or Sentry, even when a
  developer shell exports real credentials. A suite that exercises a provider
  sets fake values after the import and answers with a loopback server or a
  replaced `fetch`; `tests/app/sentry-reports.test.ts` runs a loopback Sentry
  endpoint or replaces `fetch`, and
  [identity-providers.ts](../tests/app/identity-providers.ts) fakes Apple's and
  Google's key, token, and revoke endpoints with keys generated per run.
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
  `person`), accepted friendship (`friend`), the bearer token that the app
  receives from a sign-in, for route tests (`bearerFor`), and a small discussion
  fixture. `members` writes members whose IDs are their usernames straight to
  the database, for suites that need hundreds or name members by ID in their own
  SQL. Only the helper and migration tests write `"user"` rows themselves.
  Feature-specific setup and assertions stay in their feature files. When one
  feature's tests span suites, their shared helpers live in a module beside
  them, such as [failure-fixture.ts](../tests/app/failure-fixture.ts) for the
  failure log and Sentry report suites. No suite imports another test file.
- Authorization tests assert the exact error: status and message for
  Screenr's errors, or status and code for Better Auth's. The helper's
  `denied` lists each access denial, and `assertRouteError` checks a route's
  status and JSON error. A bare rejection, a status alone, or a loose pattern
  such as `/not found/` would also accept a SQL error, another denial, or a
  different 4xx.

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

How member paths read, which the server and the app each apply, has hand-written
[shared cases](../ios/README.md#shared-cases) in
`ios/ScreenrKit/SharedCases/` instead, which an application test and a
ScreenrKit test both run.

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

## Coverage

The application tests call the real API handlers and the services behind them,
against PostgreSQL. Request-only reaction and title-comment validation is in
`tests/app/discussion-api.test.ts`. `tests/app/api-requests.test.ts` covers the
same handler's 16,000-byte body limit, missing or non-object JSON, U+0000 in a
body, query, member path, or photo URL, unknown actions, and session checks
before a body is read, and that a session cookie signs no one in. It also covers
the [client headers](data-and-access.md#client-headers) on that handler and the
photo route: 426 for a build below the minimum, a build at the minimum, requests
without the header, malformed headers, request ID echo, and the deployment check
of the minimum. `tests/app/profile-photos.test.ts` covers photo upload
validation, who may load a photo and its caching headers, automatic Google
copies after signup and after linking, failed copies, the removed-photo rule,
and Use my Google photo. A replaced `fetch` stands in for Google's image
servers, so no test contacts Google. `tests/app/id-lookups.test.ts` plans the
statements sent by thread reads, replies, reactions, removals, and invitation
revocation against a few hundred analyzed rows per table, with sequential scans
disabled, and requires each ID lookup to use an `id` index.

These suites cover rules that several screens share:

| Suite in `tests/app/` | What it covers |
| --- | --- |
| `title-page.test.ts` | The friend line's grouping, order, name limit, and friendship and blocking rules |
| `title-credits.test.ts` | Who a title's cast and crew row lists, in which order and roles |
| `filmography.test.ts` | Which titles a person's page lists, their order and roles, the Known for rule, the cache, the request limit, and cleanup |
| `picks.test.ts` | Our picks' access, notifications, and Watched together |
| `friends-recommend.test.ts` | The order, top 10 weights, the current-friend audience, which actions count, the viewer's own status, the response fields, which titles the Finished filter hides, and the 50-title cap with each filter applied before it |
| `for-you.test.ts` | The order, the statuses that leave a card in place, the member's own review and Recommend, which are new, the filters and what they say they hide, and paging |
| `screen-refresh.test.ts` | Unchanged reads answering 304 for every screen kind, each visible change, and versions sent by other members or for unreadable screens. An unchanged feed or profile poll reads none of those screens' tables, each change a paged feed or profile shows reaches a held version, and every table those screens read has the change mark's trigger |
| `feed-pages.test.ts` | The paged windows, ties at a page's end, link targets, profiles, unreadable and empty histories, access changes, and reads without a window, which get the newest page |
| `notifications.test.ts` | Versions for the latest and older pages, arrivals that keep an older page's boundary, and reads |
| `theme.test.ts` | That each of the website's stylesheets uses only its theme values, that each light value has a dark one, and the contrast of their pairings |

The iPhone app's journeys, such as focus, drafts, navigation, and errors beside
the control that failed, are its [UI tests](../ios/README.md#checks).

Database tests additionally cover concurrent signup limits, rollback after
username conflicts, expiry, code/account identity, explicit Google and Apple
linking, native Apple and Google ID-token sign-in with Apple token revocation,
one-level reply grouping, host removal, and encrypted email delivery retries.
They verify automatic inviter friendships for email and Google signup, legacy
links, and replacement invitations. Retrying setup does not consume another use
or restore a friendship after unfriending or blocking. Invites refreshes don't
wait for the shared write lock, and writes stop waiting for it with a retryable
error. Watch status tests cover each status and transition, its interplay with
Recommend and Want to watch, the progress entry lifecycle, date validation,
audience and blocking, notifications, and migration 018 with the previous
release's writes. Review tests cover validation, edits, removal and reuse,
reactions on removed reviews, audience and blocking, notifications, the
conversation measure, and migration 022 with the previous release's writes.
Discussion post tests cover posts without a title through the same audience,
reply, reaction, removal, notification, link, and usage rules, label validation
and TMDB season lists, and migration 024 with the previous release's writes.
`tests/app/failure-logs.test.ts` and `tests/app/email.test.ts` capture the
[failure logs](deployment.md#failure-logs) of request, page, route, Better Auth
callback and endpoint, worker, and Resend failures, and of failures Better Auth
catches itself: a Google ID token signup whose account insert fails, a failed
session read, and a failed OAuth state read, beside an unknown OAuth state that
logs nothing. A write or sign-in whose client closes its connection before the
body is read logs nothing either; those tests send it over a real connection,
through Next's own request adapter. `tests/app/sentry-reports.test.ts` checks
the [failure reports in Sentry](deployment.md#failure-reports-in-sentry). A
request failure's envelope carries the logged fields, frames, and request ID tag
but no message, and the response doesn't wait for it; a failed worker pass
reports too. A rejected or unreachable endpoint prints `sentry report failed`
without reaching the caller, an invalid DSN prints it and sends nothing, and
without a DSN a failure is only logged. The suite also fails polls the same way,
as in a database outage, which must each log a line with its request ID while
only the first goes to Sentry, and another action's failure must report at once.
On a fake clock it checks folded reports: the hourly report with the folded
count and latest request ID, and the end of a fold after an hour without a
failure of its kind. `tests/app/catalog.test.ts` captures TMDB failures, invalid
TMDB answers, and catalog cache failures, once for each request;
`tests/app/availability.test.ts`, `tests/app/discussion-labels.test.ts`, and
`tests/app/shared-links.test.ts` capture invalid watch-provider, season,
episode, and find answers; and `tests/app/authentication.test.ts` the code email
budgets' refusals. They compare the logged fields exactly, check that comment
text, search terms, addresses, codes, cookies, keys, and error messages stay
out, and confirm that permanent Resend rejections are not retried. The Better
Auth failure tests check everything printed, Better Auth's own lines included. A
request failure names the generated request ID, and
`tests/app/profile-photos.test.ts` checks that a failed Use my Google photo
request names the client's. `tests/app/retention.test.ts` runs the worker's
periodic cleanup, which must delete expired sessions with their push devices and
pending pushes, notifications more than a year old that are read or hidden from
their recipient but no unread ones the recipient can see or a suspension hides,
and the [catalog rows](title-catalog.md#catalog-retention) of titles nothing
references once they have been expired for 30 days, keeping new search results,
recent refreshes, and every referenced title's rows. When its first step's
delete fails, the pass must still succeed and the later steps run, and two
failing runs must print two `worker cleanup failed` lines but reach Sentry once.
`tests/app/email.test.ts` also runs `scripts/worker.ts` with fetch disabled. The
worker refuses to start without the Resend settings, deletes expired jobs on its
first pass, says once each that push delivery is off without APNs settings and
that Pushover alerts are off without Pushover settings, and exits cleanly on
SIGTERM. With PostgreSQL unreachable, it keeps running, logs the email loop's
failure and the push and report alert loops' cleanup failures once each, and
stops during its backoff.
[Database failures](https://github.com/jubishop/screenr/issues/358) have their
own tests. `tests/app/database-connections.test.ts` ends an idle pooled
connection and a transaction's connection from another one, and checks that each
is logged once without stopping the process, that the transaction rethrows its
own error rather than its failed `ROLLBACK`'s, and that the broken client is
released. It runs that transaction through another copy of `src/server/db.ts`
too, as the production build's other server bundles and development reloads do,
and checks in a production process that two copies share
[one pool](deployment.md#database-connections). It holds a screen's unread count
behind another connection's lock while the screen read fails, and the screen
must not answer until the count finishes. It checks that a test's table reset
waits for a query the previous test left running, and fails on `Promise.all` in
server code. `tests/app/email.test.ts` fails the database while Resend accepts a
send, which must hold the job for a minute and then retry it with the same key,
and `tests/app/migrations.test.ts` ends a migration's connection, which must
fail with that connection's error and release the client; a migration run
stopped by the migration lock must cause no PostgreSQL warnings.
`tests/app/notification-email.test.ts` fails an activity email's database read,
which must still record the attempt and its backoff. It also hangs Resend during
an activity email, while member writes must still succeed, and commits a block
or opt-out during a failed send, which must leave the job stale and never
retried ([issue #359](https://github.com/jubishop/screenr/issues/359)).
`tests/app/worker-loop.test.ts` runs a worker loop on a fake clock and checks
its backoff, its one line per kind of failure, the hourly repeat, and its
recovery line, and that each line it logs goes to Sentry unfolded. Over an hour
of passes whose cleanup has a step that always fails, the loop must keep its
one-second pause and run the other step every minute, and the failing step must
log every minute but reach Sentry once. `tests/app/push-delivery.test.ts` sends
[pushes](notifications.md#push-delivery) to two fake APNs servers, one per
environment, that speak HTTP/2 without TLS on loopback. It checks each kind's
payload and headers, verifies the provider token's signature with the test key's
public key and its 50-minute reuse, and covers per-kind settings, including
badge-only updates for kinds turned off, and visibility, read state, expired
sessions, and moved tokens at send time. It also checks that rejected tokens
delete their device, that other rejections and retryable failures, including a
stream that ends without a status, are logged without tokens, badge-only
updates, and reconnection after GOAWAY or a lost connection, and that a failing
delete of expired jobs logs `worker cleanup failed` while the pass still sends.
Its fake host sends GOAWAY ahead of the answer to a push in flight, so the test
needs no fixed wait: that push finishes on its connection and the next one
connects again. Each read action, friendship change, reply removal, and account
deletion sends a badge-only update with the new count to each member whose count
it changed, including people sent a reply on the changed friends' entries.
Changes that leave every count unchanged, and failed ones, queue none. An update
a read finds waiting goes out with the count after the read commits, whether a
worker pass comes before or after the read queues it, and a read that finds the
update held queues another. Operational tests check rejection of incorrectly
named SQL migrations before schema changes begin. Project Starter's own tests
cover the [deploy kit](deployment.md#deploy-kit): its receiver, activation,
rollback, units, sandbox, and backup jobs with their retries and alerts.
Screenr's `tests/test_deploy_settings.py` renders the units from its settings
and `ops/host/` with the kit's code, and checks what Screenr decided about them,
such as which pages a deployment requires, how long the journal lasts, and that
no unit takes PostgreSQL's files. `tests/app/backup-restore.test.ts` runs a real
round trip on the test server
([#384](https://github.com/jubishop/screenr/issues/384)): the kit's `host-job`
dumps the test database, then restores the dump into a scratch database and runs
the `verifyQuery` setting there, with its own PostgreSQL commands and flags.
Only restic and the host's paths and connection are faked. A flag or schema
change that leaves backups unrestorable fails it, but production restores as a
non-superuser role and the test as a superuser, so a restore that needs more
privilege still shows only in the weekly check. The test uses the PostgreSQL
client commands of the server's major release: from
`/usr/lib/postgresql/<major>/bin` as production does, from Homebrew's
`postgresql@<major>`, or else from `PATH`. It fails naming them when none has
them. The restore check's `dropdb` waits for a checkpoint. On a busy Mac it was
the slowest step, at 1 to 3 seconds, and the whole test once took 43 seconds
during a full local run, so a shared server's checkpoint waits
([#447](https://github.com/jubishop/screenr/issues/447)) can slow it. Release
packaging runs only in Linux CI, so `tests/app/release-package.test.ts` checks
locally that the package includes every module its maintenance scripts load
([#201](https://github.com/jubishop/screenr/issues/201)). It parses the scripts
production runs from the release, which `maintenanceScripts` in
`scripts/release-paths.ts` lists, with TypeScript's parser and follows their
`import`, `export … from`, and literal `import()` specifiers, including
extensionless and index paths. It skips `import type`, `export type`, comments,
and strings. It fails when a reached local module is outside the paths in
`scripts/release-paths.ts`, which `scripts/package.ts` copies. It also fails on
an unresolved import, a computed `import()`, a package outside the production
dependencies, a script that the deploy settings run, or that a runbook or tool
runs through `run-release-script`, but the list leaves out, or a release path
that copies any other file from `scripts/`. On Linux x64, the same file runs
`scripts/package.ts` in a stand-in checkout whose `node_modules` has a package
that its release lacks. The packaging check must fail when the packaged server
or migration loads that package, pass once the release has it, and refuse to
stage the release below a directory with `node_modules`
([#370](https://github.com/jubishop/screenr/issues/370)). It must also fail when
the packaged `/privacy` lacks its plain `mailto:` link
([#810](https://github.com/jubishop/screenr/issues/810)), when `/api/health` or
`/privacy` redirects, even to a page that would pass
([#963](https://github.com/jubishop/screenr/issues/963)), or when the packaged
server warns that `metadataBase` is not set
([#819](https://github.com/jubishop/screenr/issues/819)). An authentication test
confirms that a Better Auth schema mismatch fails that session request. The
proxy test runs the production Caddy routes on loopback with a temporary
certificate and a fixture upstream that sends the app's security headers from
`next.config.ts` and `src/proxy.ts`. It verifies the `screenr.club` site, client
IP forwarding, that each security header reaches the client exactly once, and
old invitation/title redirects with their paths and queries intact. Run it alone
as [one suite](#running-one-suite) shows. It does not verify public DNS,
Cloudflare certificates, or real provider configuration. Locally it uses any
installed Caddy. In CI it also requires `caddy version` to report the release
pinned to match production; see [CI Caddy](development-workflow.md#ci-caddy).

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
loads, such as the pages that the site tests request, do not appear. Site tests
and `scripts/` are not measured. Source maps translate tsx's compiled output
back to TypeScript lines, so the uncovered column can also list a few
nonexecutable lines, such as leading comments, imports, or exported function
declarations. Check listed lines against the source.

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
  fixture case lists the record in `logs`.
- **Site tests:** they expect none, so any failure line the production build's
  server prints fails the run.

`tests/app/failure-line-checks.test.ts` covers the application guard.

**Decision — 2026-11-01:** fail test runs on failure lines that no test
expects, as above. Settled by the agent as routine in
[#434](https://github.com/jubishop/screenr/issues/434); the user may override
it.

**Why:** failure lines that print on every run teach readers to ignore them,
which buries a real failure. The guard keeps any kind from returning
unnoticed, as invalid TMDB answers did before
[#425](https://github.com/jubishop/screenr/issues/425).

**Decision — 2026-11-04:** application test runs also fail on Better Auth
lines that no test captures, and tests that cause one on purpose capture and
assert it. Settled by the agent as routine in
[#481](https://github.com/jubishop/screenr/issues/481); the user may
override it.

**Why:** the same as for failure lines: 13 Better Auth lines printed on
every `npm test` run, and nothing kept more from piling up.

**Decision — 2026-11-04:** tests capture and assert the `account deleted`
records they cause, and the guard flags no new kinds. Settled by the agent as
routine in [#491](https://github.com/jubishop/screenr/issues/491); the user may
override it.

**Why:** 12 `account deleted` records printed on every `npm test` run, which
teaches readers to ignore the output. Production prints the record on purpose,
so capturing each one where it is caused is enough.

**Rejected alternative:** having the guard flag every `console.log` JSON record.

## Hung tests and open files

`npm test`, `npm run test:site`, and `npm run test:coverage` give every test and
hook node:test's `--test-timeout` of `testTimeout` from
`tests/app/process-waits.ts`: 210 seconds, 30 above the shared `hang` bound that
[process test waits](../memory/process-test-waits.md) describes. A wait bounded
by `hang` fails first, with its own message, so the timeout ends only a test
that awaits something with no bound, such as a pool event that never comes.
node:test reports that test by name as it fails, with
`test timed out after 210000ms` in the run's summary.

Each command also loads `tests/app/exit-guard.ts` into every test file's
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
