# Screenr

A social app for TV and movies, centered on people you know.

Screenr is a [native iPhone app](ios/README.md), live for invited members in the
[App Store](https://apps.apple.com/app/id6822501070). <https://screenr.club>
holds its API, a landing page, and its [documentation](docs/website.md). The
[product brief](docs/product-brief.md) defines the agreed product. Features
ship continuously as their issues are completed; there is
[no release gate](docs/product-brief.md#no-release-gate--2026-10-12). Start
with [Running Screenr](docs/running-screenr.md) for server setup, the
[iPhone app guide](ios/README.md) for the app, and
[Testing Screenr](docs/testing.md) for the automated suites.

## What Screenr does today

- **Joining:** People sign up through an invitation link with Google, Apple, or
  an emailed code, then choose a display name and username, with an optional
  profile photo; Google members start with a copy of their Google picture.
  Signup makes the inviter an accepted friend. Members create, share, and
  revoke their own invitation links, which show rich previews in messaging
  apps and lead an iPhone without the app to the App Store.
- **Friends:** Members find people by profile link or exact username, through
  People you may know with named mutual friends, and through friend lists on
  profiles. The Friends page groups requests, friends, sent requests,
  suggestions, and blocked people. Members accept and decline requests there
  or in notifications. A profile's More actions menu holds Unfriend and Block;
  Block then opens the Friends page with a notice. Declining, unfriending,
  blocking, deleting or removing a comment, and revoking an invitation each
  ask for a confirmation. Current friendship and blocking rules
  decide what each person sees. Avatars mark every person with their photo
  or initial.
- **Titles:** Find a title searches the TMDB catalog and suggests titles from
  friends' Recommend, Want to watch, and Watching choices, with anonymous
  counts once at least three friends of friends share a choice. Its Friends
  recommend tab lists titles that direct friends recommend, most recommended
  first, with who recommends each, a Movies/TV filter, and Want to watch. It
  hides titles the member marked Finished until they turn on Show finished.
  Title pages show details, the US content rating, a Rotten Tomatoes link
  when Wikidata records one, which friends recommend or want to watch the
  title, a trailer, US viewing options under Subs and Free, the cast and
  crew, each of whom opens a page of their movies and shows, and the
  title's feed in compact entries. Saved streaming services mark matching
  titles and enable a My services filter; any free option counts too unless
  the member turns off Count free services.
- **Profile top 10:** Members rank up to 10 titles they recommend on their
  profile, which every signed-in member who isn't blocked can see. Title pages
  add titles, and the profile's edit mode reorders and removes them. Top 10
  picks weigh more in suggestions and Friends recommend, and friends' ranks
  appear beside their names.
- **Watch statuses:** A status menu on a title page or a full feed entry sets
  one current status: Want to watch, Watching, Caught up (TV only), Finished,
  Stopped watching, or Not interested. Watching through Stopped watching take
  an optional last-finished date and share one feed entry per person and
  title that updates as the status changes. Not interested is private: only
  the member sees it, and it keeps the title out of their suggestions and
  Friends recommend. Recommend can go with any status except Want to watch
  and Not interested.
- **Reviews:** Rate or review on a title page or a full feed entry saves one
  review per title: a rating from 1 to 5 stars, written text, or both, with an
  optional spoiler flag. The review is a feed entry with replies and
  reactions; edits update it in place with an Edited label, and removal asks
  first.
- **Feeds and conversations:** Members recommend titles or add them to Want to
  watch, which are mutually exclusive, and post standalone comments on title
  pages, where TV comments can name a season or episode. Posts started from
  Your circle have no title and appear on the friends feed and the author's
  profile. The friends, profile, and title feeds show the same entries.
  Members reply inline with one level of nested replies, flag spoilers, react
  with emoji, and delete their comments; hosts can remove others' comments.
  Comments, replies, posts, and reviews can mention friends with `@`, which
  notifies them, and, with `#`, titles the writer has interacted with, which
  adds a mentioned-in card to the title's page.
- **Watch together:** A friend's profile links to a page that compares both
  people's Want to watch choices, listing titles on either person's services
  first. Above them come Our picks, titles either saved from a title page or a
  feed post to watch with the other, even ones both have seen.
- **Want to watch, Watching, and Recommends pages:** A member's own profile
  and friends' profiles link to pages of that member's Want to watch,
  Watching and Caught up, and Recommend titles, newest first, marking the
  viewer's services, with a My services filter.
- **Notifications and settings:** The bell's sheet covers friend requests,
  acceptances, comments, replies, mentions, titles friends save to watch with
  you, and new feed entries from friends whose profile bell the member turned
  on, with optional push notifications and activity email. Settings edit the display name,
  username, and profile photo, connect Google and Apple, and save streaming
  services.
- **Appearance:** The app and the website follow the device's light or dark
  appearance setting.
- **Usage measures:** Screenr records members' active days, where Want to
  watch saves come from, and whether members later watch those titles, in its
  own database, with no third-party analytics. The owner's
  `npm run report:usage` prints weekly totals for the
  [initial success measures](docs/usage-telemetry.md).

## Not built yet

Every feature in the product brief's initial scope has shipped. New
features are tracked as
[open feature issues](https://github.com/jubishop/screenr/issues?q=is%3Aissue%20state%3Aopen%20label%3Afeature).

## Stack and code map

Screenr's server is one TypeScript application: Next.js and React for the
website's pages and request handling, PostgreSQL through `pg` with owned SQL
migrations, and Better Auth for Google, Apple, and email-code sign-in with
database sessions. A worker process sends email through Resend, iPhone push
notifications through APNs, and the owner's report alerts through Pushover,
from PostgreSQL job queues. TMDB supplies catalog
data, trailers, season and episode lists, and JustWatch-backed US
availability; Wikidata supplies Rotten Tomatoes page IDs. Production runs
as systemd services behind Caddy on a shared Synteq VPS, with encrypted backups
in Cloudflare R2. The iPhone app is Swift and SwiftUI for iOS 27. See the
[application stack](docs/application-stack.md) and
[deployment guide](docs/deployment.md).

| Path | Contents |
| --- | --- |
| `src/app/` | Next.js routes: the API handlers, the [website's](docs/website.md) pages and stylesheets, the invitation and member link pages, icons, and the iPhone app's universal-link association |
| `src/server/` | Server-only domain code: authentication, access rules, social reads and writes, profile photos, invitations, catalog and availability, suggestions, notifications, email, reports and the owner's alerts, and usage telemetry |
| `src/shared.ts`, `src/member-routes.ts` | The API's types and constants, and the member route parser |
| `src/proxy.ts`, `src/instrumentation.ts` | Next.js hooks: each request's content security policy, member links, and search engine rules, and logging for failures that escape a request |
| `public/` | Static files: the TMDB logo, the landing page's screenshots, and the script that removes the web app's offline worker |
| `ios/` | The native iPhone app; see its [guide](ios/README.md) |
| `app-store/` | The App Store listing's text and screenshots |
| `db/` | Numbered SQL migrations |
| `scripts/` | Migration, bootstrap invitation, email, push, and report alert worker, usage report, the production build, release packaging, TestFlight and App Store listing, and icon generation commands |
| `tests/` | Application and PostgreSQL tests in `app/`, tests of the production build in `site/`, and Python tests for operations and check scripts |
| `ops/` | Database provisioning, the Caddy configuration, the shared deploy kit in `vps-service/`, Screenr's own units and scripts for the host in `host/`, and CI's Caddy image pin in `ci-caddy/` |
| `bin/` | Repository setup, checks, knowledge search, deployment and iPhone release helpers, Sentry triage, and Git hooks |
| `.github/` | GitHub Actions workflows and their shared actions, and Dependabot settings |
| `docs/`, `memory/` | Design documents, decisions, and durable guidance |

The app's screen reads and member actions go to the handler in
`src/app/api/screenr/`, which serves the actions declared in
`src/server/actions.ts`; `src/app/api/v1/` is the
[member API](docs/member-api.md), and `src/app/api/photos/` serves profile
photos. The screen loader reads paths through `src/member-routes.ts`, which
names each screen and the query parameters it keeps. The owner handles reports
and [suspends members](docs/data-and-access.md#member-suspension) through
[`bin/reports`](docs/data-and-access.md#the-reports-command).

## Run and deploy

After [local app setup](docs/running-screenr.md#local-setup), run `npm run dev`
for the API and the website at <http://localhost:3000>. Changes reload
automatically. If the database is stopped, start its login service. The setup
guide also
covers [several checkouts at once](docs/running-screenr.md#several-checkouts-at-once),
the [email worker](docs/running-screenr.md#email-worker), and the
[production build](docs/running-screenr.md#production-build), which replaces
`npm start`.

Pushes to `main`, including merged pull requests, run full checks and normally
build and deploy through GitHub Actions. Nonfunctional changes may skip
deployment with a recorded reason. Production code arrives through a pull
request. See the
[deployment guide](docs/deployment.md#build-and-activate-a-release) for the
one-time production environment setup and release checks.

## Repository setup

Run once after cloning:

```sh
./bin/setup
```

Setup requires Git, Python 3, QMD, and the latest Node.js LTS release, plus
direnv for the project's `.envrc`; search does not need shell-wide exports.
See [required tools](docs/foundation/knowledge-search.md#required-tools).

Setup activates the tracked Git hooks without displacing another hook manager,
prepares local caches, and builds the QMD index. It then
installs the npm packages through `bin/setup-application`, which Git also runs in each new worktree. Run
`bin/doctor` to inspect setup and search freshness.
[Knowledge search](docs/foundation/knowledge-search.md) covers worktree
commands, existing hook managers, and search recovery.

## Repository checks

```sh
./bin/check --documents-only
./bin/check
./bin/check --full
```

Use `--documents-only` for Markdown metadata, index coverage, links, and heading
anchors. Plain `bin/check` adds fast syntax, shell lint, and whitespace checks.
Install ShellCheck (`brew install shellcheck` on macOS) for the default and full
modes. Neither routine mode starts application tooling.

Complete the [app setup](docs/running-screenr.md#local-setup), as the
[testing guide](docs/testing.md#running-checks) describes, before using
`--full`. Full mode also runs
`bin/check-application`: shell lint, Python tests, app formatting, TypeScript,
PostgreSQL tests, and a production build with its site tests. GitHub Actions runs the
same checks in [parallel jobs](docs/development-workflow.md#ci-jobs) on pull
requests and pushes to `main`. Follow the [local and CI validation policy](docs/development-workflow.md#local-and-ci-validation)
when choosing checks during development.

Use `git knowledge search "term"` from any subdirectory. Run `bin/qmd-index`
after uncommitted knowledge edits; unchanged inputs skip indexing work.

## Project knowledge

- [Agent instructions](AGENTS.md): repository rules and lookup workflow.
- [Memory](memory/README.md): durable guidance and non-code context.
- [Design documents](docs/README.md): product decisions, architecture, and research.
- [GitHub issues](https://github.com/jubishop/screenr/issues): tracked work.
