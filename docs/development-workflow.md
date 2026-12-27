---
status: current
---

# Development workflow

This page records this project's own commands, integrations, and decisions.
Shared rules are in the [foundation pages](foundation/README.md).

## Setup

```sh
bin/setup
bin/doctor
bin/check --full
```

Setup needs Git, Python 3, QMD, and the latest Node.js LTS release, plus
direnv for the project's `.envrc`; checks also need ShellCheck. See
[required tools](foundation/knowledge-search.md#required-tools).
Complete [app setup](running-screenr.md#local-setup) before running
`bin/check --full`. Review `.envrc` before running `direnv allow`, and add
project-specific environment settings to it deliberately; search does not
need it.

After the foundation setup, `bin/setup` runs `bin/setup-application`, as Git
does in each new worktree and `bin/prep-worktree` does again, so a checkout
gets its application dependencies without a manual install
([#341](https://github.com/jubishop/screenr/issues/341)). After the Node
check that `bin/check-application` applies, it compares `node_modules` with
`package-lock.json` the [same way](#checks). It runs `npm ci` only when they
differ or nothing is installed, so rerunning setup doesn't replace
`node_modules` under a running development server. It then runs
`playwright install chromium` for browser tests. Checkouts share
Playwright's browsers, so this downloads only on a new machine or after a
Playwright update and otherwise finishes in under a second; each install also
removes browser versions that no remaining checkout uses. A failure fails
`bin/setup` and `bin/prep-worktree`. In a new worktree, Git reports it and
still creates the worktree; rerun `bin/setup-application` there.
`tests/test_setup_application.py` covers it.

## Node runtime

**Decision — 2026-10-09:** Use the latest Node.js LTS release for local
application commands, CI, and production, following the
[toolchain policy](foundation/engineering-policy.md#runtime-and-toolchain-versions).
The minimum is Node 24, declared in `package.json`; application commands
reject older versions before starting work and accept newer ones. CI installs
the newest LTS release from nodejs.org on every run, and production uses the
host's shared runtime, which a host updater moves to each new LTS release with
health checks and rollback (see [deployment](deployment.md#node-runtime)).
Fast and document-only repository checks do not require Node. This supersedes
the 2026-09-08 decision to stay on Node 24 and reassess Node 26 manually.

**Why:** The user chose the latest stable toolchains so versions do not go
stale when nobody is watching.

**Tradeoff:** A new LTS major can reach CI, development machines, and
production before anyone reviews it, and each updates on its own schedule, so
they can briefly run different LTS releases. Full CI on each push and the
production health checks with rollback limit that risk. Raise the minimum when
the application starts relying on a newer release.

Every CI job that runs Node installs it through
[`.github/actions/node-lts`](../.github/actions/node-lts/action.yml)
([#369](https://github.com/jubishop/screenr/issues/369)). `bin/node-lts` reads
`https://nodejs.org/dist/index.json`, the index the host updater reads, and
the action passes the newest LTS release's exact version to `setup-node`.
After setup, `bin/node-lts --check --newest` fails the job unless `node` is an
LTS release of that major, comparing it with the release the first step found.
The action replaced `setup-node`'s `lts/*`, which reads the
`actions/node-versions` manifest instead. That manifest can mark a new LTS
major later than nodejs.org does: on 2026-11-01 it marked no 26.x release LTS,
four days after nodejs.org marked v26.13.0, so CI ran Node 24.22.2.

Each job reads the index once, retrying with doubling pauses for about a
minute, so a short nodejs.org outage doesn't fail every job and the required
check ([#602](https://github.com/jubishop/screenr/issues/602)). A longer
outage still fails them: falling back to `lts/*` would leave CI on a release
that no check compares with nodejs.org's. `tests/test_node_lts.py` covers the
resolution, the single read and its retries, and the check, and fails when a
workflow job runs npm or Node without the action. Run `bin/node-lts --check`
to compare a machine's Node with the newest LTS.

## Dependency updates

**Decision — 2026-10-12:** Enable GitHub vulnerability alerts and Dependabot
security updates. Add weekly Dependabot version updates for the `npm` and
`github-actions` ecosystems. They keep exact npm versions, and Action major
tags or commit pins as the
[toolchain policy](foundation/engineering-policy.md#runtime-and-toolchain-versions)
sets them. Group minor and patch updates into one pull request per ecosystem,
and open major updates separately. Every update pull request runs the full CI
gate and merges only after review and passing CI. The decision first kept
commit-SHA pins on every Action; the Project Starter 2.3.0 sync replaced them
with major tags on 2026-10-15.

**Why:** The user chose automatic update pull requests so security fixes and
routine releases do not depend on someone noticing them. This follows the
[toolchain policy](foundation/engineering-policy.md#runtime-and-toolchain-versions)
preference against versions that someone must remember to bump, while
keeping the lockfile.

**Rejected alternatives:** Security updates only, alerts only, and fully
manual updates.

Vulnerability alerts and Dependabot security updates are repository settings,
enabled on 2026-10-12. `gh api repos/jubishop/screenr/vulnerability-alerts`
succeeds only while alerts are on, and
`gh api repos/jubishop/screenr/automated-security-fixes` reports whether
security updates are on.

[`.github/dependabot.yml`](../.github/dependabot.yml) schedules the weekly
version updates. The npm `increase` strategy moves each exact `package.json`
version to the new release. The workflows and the shared action reference
Actions by major tag, such as `actions/checkout@v7`, which already runs that
major's newest release, so Dependabot changes one only for a new major
release. The `github-actions` entry lists `.github/actions/node-lts` beside
the root, which finds only workflows, so that action's references update too.
It leaves out `.github/actions/vps-ssh`, which Project Starter's
[`vps-service` bundle](vps-service/README.md) manages, with its pin of
`tailscale/github-action` to a commit, because the deploy job holds deployment
credentials: the pin moves in Project Starter and arrives with a sync. One group per ecosystem collects minor and
patch updates; every major update opens its own pull request. Update pull
requests use only existing labels: `improvement`, plus `area: tooling` for
Actions. Without configured labels, including with an empty list, Dependabot
creates and applies its own default labels. A third, `docker` entry updates
the Caddy image that CI copies; see [CI Caddy](#ci-caddy).

No entry updates the iPhone app's one Swift package, `sentry-cocoa`, since
2026-12-22: Project Starter's managed
[AppTelemetry](../Packages/AppTelemetry/README.md) pins it exactly, so a new
version arrives with a sync, like `vps-ssh`'s pin. Such a sync changes the
iOS files, so run `bin/check-ios --reuse` before pushing it
([iOS checks](#ios-checks-before-a-push)).

Every entry waits seven days after a release before proposing it,
`cooldown: default-days: 7`: the `docker` entry from the start, and the
`npm` and `github-actions` entries since 2026-12-13
([#603](https://github.com/jubishop/screenr/issues/603)). A merge to `main`
deploys, so without the wait a briefly compromised npm or Actions release
whose runtime code passes the tests could reach production, where the app's
secrets are in the environment.
`strict-allow-scripts` blocks only
[install scripts](#dependency-install-scripts). Security updates ignore the
cooldown, so the 2026-10-12 decision's security fixes still arrive at once.

Dependabot pull requests run [the check workflow](../.github/workflows/check.yml),
including every check `bin/check --full` runs, like any other pull request.
GitHub gives them a read-only token and no Actions secrets, and the check jobs
need neither.
They cannot deploy: `bin/deployment-decision` selects deployment only for
pushes and manual runs on `main`, and the `production` environment accepts
only `main`. Merging an update pull request pushes to `main`, which runs full
CI and deploys.

**Decision — 2026-12-03:** Agent-run builds don't stop on Next.js security
advisories: `next.config.ts` sets `experimental.agentUpgrade: false`
([#691](https://github.com/jubishop/screenr/issues/691)). Next's default
`'security'` policy stops `next build` with `SecurityFatalError` whenever a
coding agent runs it on a release with a published advisory, so every
agent-run `bin/check --full` failed its browser build until the update landed,
while hosted CI, which Next doesn't treat as an agent, passed. Dependabot
alerts and update pull requests remain the signal for security updates.

**Rejected alternative:** Keeping the default policy, which fails every
agent's full check from an advisory's publication until its update lands.

## Dependency install scripts

`allowScripts` in `package.json` records whether each dependency with an
install script may run it: esbuild's is approved and fsevents' is denied
([#344](https://github.com/jubishop/screenr/issues/344)). Without an entry,
npm 11.19 and 11.20, which Node 24.22 and Node 26.13 bundle, run the script
and warn after every install, and npm 12.2 skips it, so what an install does
depends on the npm version. [`.npmrc`](../.npmrc) sets `strict-allow-scripts`,
so an install stops on any install script without a decision and names the
package, and `allow-scripts-pin=false`, so `npm install-scripts approve <pkg>`
writes a name-only entry that later versions keep. Record a decision with
`npm install-scripts approve <pkg>` or `npm install-scripts deny <pkg>`, and
add its reason here. npm checks only the packages it installs on the current
platform, so `tests/test_npm_install_scripts.py` checks every package in
`package-lock.json`: Linux CI catches a new macOS-only script before it stops
`npm ci` on a Mac. `--ignore-scripts`, which release packaging uses, skips
every install script regardless.

- **esbuild, approved.** tsx depends on it. Its `postinstall`,
  `node install.js`, confirms that the platform's binary package, such as
  `@esbuild/darwin-arm64`, is installed, or else installs it and checks the
  binary against esbuild's recorded hash. It then replaces the `esbuild`
  command's Node wrapper with the native binary and checks the binary's
  version. tsx works without the script, because esbuild's JavaScript API
  finds the platform package itself: release packaging installs with
  `--ignore-scripts` and still runs migrations through tsx. Approving keeps
  the install esbuild documents, and denying would protect nothing, because
  every tsx command runs esbuild's native binary anyway. For the same reason
  the approval covers every version: a pinned one, npm's default, would stop
  the install whenever an update, such as a Dependabot tsx update, changed
  esbuild's version, until someone approved it again.
- **fsevents, denied.** It is an optional, macOS-only dependency of tsx, whose
  command-line tool tries to load it at startup for the file watcher behind
  `tsx watch`. Screenr doesn't run that command, and tsx runs normally,
  falling back to Node's file watching, when fsevents doesn't load. Linux
  skips the package. npm lists it because its registry metadata names
  `install: node-gyp rebuild`, but the published package contains no build
  files; it ships a prebuilt `fsevents.node` for Intel and Apple silicon, and
  npm ran nothing for it before the denial either. Denying it leaves the same
  files installed and keeps a later version from running a build without
  review.

## Checks

Follow the [check schedule](foundation/engineering-policy.md#checks).
The foundation checks in `bin/check` run ShellCheck on `.envrc` and on each
script in `bin/` and `bin/hooks/` whose shebang names `sh`, `bash`, `dash`,
or `ksh`.
`bin/check-application`, which `bin/check --full` runs after the foundation
checks, verifies the Python and Node runtimes and the installed packages,
lints the POSIX shell script in `ops/`, runs the Python tests in parallel
processes with `bin/_python_tests.py`, and then runs formatting,
typechecking, application and PostgreSQL tests, and browser tests against the
production build. Since the Python tests run at the same time, each keeps its
files, ports, and locks to itself, such as in a temporary folder of its own.
`tests/test_check_application.py` covers its order and failure handling.
On a Mac with Xcode, it then runs `bin/check-ios --reuse` when the
[iOS files](#ios-checks-before-a-push), the check's settings, or its scripts
differ from where the branch left `origin/main`, including uncommitted and
untracked files; on Linux it skips the iOS checks. The
[iPhone app guide](../ios/README.md#checks) describes `bin/check-ios`.

Before anything else, `bin/check-application` stops under a Python older than
3.12, naming the version found and how to select a newer one
([#662](https://github.com/jubishop/screenr/issues/662)). The Sentry tooling and
its tests use `X | None` annotations, which macOS's Python 3.9 can't evaluate,
and 3.12 is the [host's Python](#host-python), on which CI runs every Python
test again. Python parses the whole script
before running that check, so `tests/test_check_application.py` checks that
it still parses as Python 3.9, and that the
[setup guide](running-screenr.md#local-setup) names the same minimum.

Before any other check, and in every CI part, `bin/check-application` compares
`node_modules/.package-lock.json`, which npm writes after each install, with
`package-lock.json`. When a package's version or source differs, a locked
package is not installed, an unlocked one is, or nothing is installed, it
lists the differences and stops, naming `npm ci`. A checkout that pulls a
lockfile change keeps its old packages until someone reinstalls them, and
checks would then test packages that CI and production don't use
([#334](https://github.com/jubishop/screenr/issues/334)). It stops instead of
running `npm ci` itself, because reinstalling would replace `node_modules`
under a development server or other command running in the same checkout.
Run `npm ci` or [`bin/setup-application`](#setup) to reinstall.
Optional packages that npm skipped, such as another platform's builds, may be
absent.

GitHub Actions runs the same checks on pull requests and pushes to `main`
through [the check workflow](../.github/workflows/check.yml), split into
[parallel jobs](#ci-jobs) that keep CI under 10 minutes. Those Linux jobs skip
the iOS checks, and no other job runs them; a
[pre-push hook](#ios-checks-before-a-push) requires them on a Mac. See
[running checks](testing.md#running-checks)
for requirements. GitHub issues track work.

### Application check slots

On a Mac, one `bin/check-application` run checks at a time, so parallel
agents' checks can't starve each other's browser journeys
([#831](https://github.com/jubishop/screenr/issues/831)). Once the Node
runtime and packages pass, a run takes the one application check slot,
`/tmp/screenr-check-application-slot-1.lock`, records its process ID, start
time, command, and checkout in it, and holds it through its static,
application, and browser checks, until its iOS step or its exit, however it
ends, since the system releases the lock with the process. While another
run holds it, a run prints that it is waiting, names the holder and then each
new holder, and checks again every 2 seconds. A `--part` run takes it too.
GitHub Actions jobs take none, since each has a runner to itself, and the iOS
step holds none, since `bin/check-ios` has
[validation slots](ios-app/README.md#swift-checks) of its own. npm scripts run
directly, such as `npm run test:browser`, take no slot, so run a whole suite
through `bin/check-application --part`. `SLOTS` in `bin/check-application`
sets the count, and `tests/test_check_application.py` covers the wait with
one slot and with three, a killed holder's slot, CI, and the iOS step.

**Count — 2026-12-13:** The count is the most full browser runs at once,
beside three `bin/check-ios` runs, at which the reactions journey in
`tests/browser/reactions.spec.ts` stays within about twice its idle time.
Each round, under `~/bin/cpu-load`, started three of Screenr's own iOS checks
of that time on one Simulator each and that many `npm run test:browser` runs
at once, in fresh worktrees with cold builds:

| Browser runs | Reactions journey | Each run's tests | Sum of test times |
| --- | --- | --- | --- |
| 1, without iOS checks | 6.2 s | 261 s | 482 s |
| 1 | 14.4 s | 369 s | 698 s |
| 2 | 17.4 and 17.6 s | 385 and 397 s | 723 and 729 s |
| 3 | 24.4 to 31.4 s | 439 to 444 s | 838 to 840 s |

In every round, the journey ran as the three iOS checks booted their
Simulators and started their tests, when the CPU stayed 0 to 1% idle for
about two minutes and the load average passed 450. Beside two browser runs,
one run's block action also failed with "Screenr is busy": a write waited
past the 2-second lock timeout of [`transaction`](../src/server/db.ts). The
other long journeys, which ran at other moments, took at most 1.5 times their
idle times. One browser run beside the iOS checks, at 2.3 times, is the only
count near twice. Measure again this way before raising `SLOTS`.

**Cost of an iOS start — 2026-12-16:** one start of the Simulator tests
saturates the CPU for 26 to 40 seconds alone, and three at once for about two
minutes, whether they start together or take turns, so `SLOTS` stays at one
([#843](https://github.com/jubishop/screenr/issues/843),
[#853](https://github.com/jubishop/screenr/issues/853)). A new Simulator
keeps setting itself up for 30 to 40 seconds after `simctl bootstatus`
reports it booted. So the check clones a settled template, and doesn't boot a
Simulator that it only clones, which cut that work about in half
([#885](https://github.com/jubishop/screenr/issues/885)). The bundle's check
has done both since Project Starter 4.28.0
([jubishop/project-starter#177](https://github.com/jubishop/project-starter/issues/177)).

### iOS checks before a push

GitHub Actions runs no iOS checks
([decision](ios-app.md#local-ios-checks-instead-of-ios-ci--2026-10-14)).
Instead, a push from the Mac that changes the iOS files needs a recorded
pass of `bin/check-ios`, which the pre-push hook looks for through
[`bin/pre-push-application`](../bin/pre-push-application). Commit, then run
`bin/check-ios --reuse`, so the pass covers what you push; it skips the check
when a recorded pass, such as one from `bin/check --full`, already does. Never
bypass the hook with `git push --no-verify`.

Project Starter's [`ios-app` bundle](ios-app/README.md) provides the check and
the gate since 2026-12-22
([#897](https://github.com/jubishop/screenr/issues/897)), and each script's
`--help` gives its rules. What is Screenr's own:

- **iOS files:** those `checkedPaths` in `.project-starter.json` names, plus
  the bundle's own additions: `ios/` and `bin/simulator-relay`, which the
  Simulator tests start. The server's payload fixtures live in
  `ios/ScreenrKit/Fixtures/`, so a server change that regenerates them
  counts. The one exemption is Markdown directly in `ios/`, such as
  `ios/README.md` and `ios/AGENTS.md`, since no iOS build or check reads it.
  Markdown in any folder under `ios/` counts, because SwiftPM targets and
  Xcode's synchronized folders, such as `ios/ScreenrKit/Sources/ScreenrKit/`
  and `ios/Screenr/`, build every file in them.
- **What it runs:** ScreenrKit's package tests, the Release build, and the
  scheme's test plan, [`ios/Screenr.xctestplan`](../ios/Screenr.xctestplan),
  on an iPhone Simulator. The [iPhone app guide](../ios/README.md#checks)
  describes each.
- **Simulator relay:** a UI test asks the Mac to send a push or set a text
  size, which only `simctl` can do. The scheme's test action starts
  `bin/simulator-relay` before the tests, wherever they run, and it ends with
  them ([push tests](../ios/README.md#push-tests)).
- **Package cache:** after its iOS step, `bin/check-application` has
  `bin/ios-packages share` replace the check's copies of the packages with
  clones of the [shared cache's](../ios/README.md#package-cache) identical
  files.
- **Hook location:** Git runs the hooks in `core.hooksPath`. When it is
  unset, `bin/setup` sets it to the relative `bin/hooks`, so each checkout
  runs its own copy. On the user's Mac it is the primary checkout's absolute
  `bin/hooks`, so Git runs the primary checkout's hook files for every
  worktree. Each one then runs the pushing or committing checkout's own code
  ([#380](https://github.com/jubishop/screenr/issues/380)). On 2026-11-09
  the user kept that path and had Project Starter accept it, rather than
  return to the relative `bin/hooks`, which would let a branch with older
  hook files run them
  ([#580](https://github.com/jubishop/screenr/issues/580)). So `bin/doctor`
  and `bin/setup` accept it in every worktree while the primary checkout's
  hook files match the worktree's own, and `bin/setup` leaves it unchanged,
  in the primary checkout too
  ([shared hooks](foundation/knowledge-search.md#shared-hooks)). When one
  differs or is missing, `bin/doctor` names the event. Bring the two
  checkouts to the same hook files, by fast-forwarding the primary checkout
  to `main` or merging `origin/main` into the worktree, rather than repoint
  `core.hooksPath`.

The hook refuses a push rather than running the check, because Git connects
to the remote first and GitHub closes an idle SSH connection long before a
check finishes. When Screenr's own hook ran the check, a push on 2026-11-08
failed after the check passed
([#549](https://github.com/jubishop/screenr/issues/549)).

With five or more whole checks at once on 2026-10-14, the load average passed
200, and the UI tests' accessibility audits timed out ("Audit failed to
complete in time") or measured contrast wrongly; three kept it below 30
([#308](https://github.com/jubishop/screenr/issues/308)). If audits time out
again, set `IOS_APP_SIMULATORS_ALONE=2` and report it in Project Starter, as
the bundle's [Simulator limit](ios-app/README.md#swift-checks) describes.
Load was not the only cause: on 2026-11-01, with another Simulator running UI
tests at a load average of 7 to 15, an audit of all four checks on the Find
screen timed out on both attempts in 3 of 30 runs, and in none of 10 runs
alone. Auditing one check at a time passed 80 of 80, 20 of them with three
Simulators at once
([iPhone app guide](../ios/README.md#add-a-feature-screen)).

### Parallel Simulator tests

**Decision — 2026-12-03:** the Simulator tests run on clones of the check's
Simulator at once, three at most, rather than one at a time, which took about
50 minutes and grew with each test
([#716](https://github.com/jubishop/screenr/issues/716)). Each target in
`ios/Screenr.xctestplan` is parallel, and the bundle's check chooses the
number: three when it runs alone, two beside another, and a second Mac's lane
sets its own.

- **Clones:** xcodebuild makes them from the check's Simulator, names them
  `Clone <n> of <Simulator>`, in Xcode's device set for testing
  (`xcrun simctl --set testing`), and deletes them once the tests end. It
  gives each clone whole test classes, longest first, so the run takes at
  least as long as the longest class, `FeedTests`, about 9 minutes.
- **Pushes and text sizes:** the Simulator relay sends each push, or sets the
  text size, through the device set that holds the asking test's Simulator,
  since `simctl` finds no clone in the default one. A test that sets the text
  size restores the size it found, since the clone runs later test classes
  too.
- **Load:** booting the clones at once pushes the load average far past where
  audits failed in #308, briefly: in the runs below it peaked at 585 on the
  user's Mac and at 675 on the second Mac with three clones, and fell below
  30 within about 8 minutes, while the tests that ran meanwhile passed,
  audits included. Four clones on the second Mac peaked at 1,006 and stayed
  above 200 for about 12 minutes, for 3.4 minutes saved.

Full runs on 2026-12-03, timing the Simulator tests with Screenr's own check;
one Simulator is the check's own, running them one at a time, and more are
clones:

| Mac | Simulators | Minutes | Load average peak | Failures |
| --- | --- | --- | --- | --- |
| User's | 1 | 48.5 | 106 | none |
| User's | 2 | 26.1 | 345 | 3 push tests, from the relay's first form |
| User's | 3 | 17.3 | 585 | none |
| Second | 1 | 52.3 | 131 | none |
| Second | 2 | 27.2 | 584 | 3 push tests, from the relay's first form |
| Second | 3 | 20.1 | 675 | none |
| Second | 4 | 16.7 | 1,006 | none |

The user's Mac's load includes its other sessions' work. On 2026-12-10, two
checks on three clones on the second Mac, each beside a PodHaven run, passed
in 22.2 and 23.9 minutes
([#723](https://github.com/jubishop/screenr/issues/723)).

### iOS checks on a second Mac

**Decision — 2026-11-10:** `bin/check-ios` sends a check to a second Mac
whenever one of that Mac's lanes is free, not only when this one is busy, to
take load off this Mac, whose load comes from all its sessions. Checks there
are somewhat slower, which the owner accepted
([#629](https://github.com/jubishop/screenr/issues/629)). The second Mac is
the Mac mini that the private jubishop/home-infra repository keeps as a test
host, which PodHaven and Groceries use the same way; its
`memory/mac-mini.md` covers the host's toolchain and scheduled jobs. Several
Screenr checks can run there at once since the move to the bundle
([#943](https://github.com/jubishop/screenr/issues/943)).

The Git config value `screenr.testHost`, which `testHostConfig` names, holds
the host as an SSH destination, such as `mac-mini`. Set it in the primary
checkout with `git config screenr.testHost mac-mini`, so every worktree
shares it; the repository is public, so the destination stays out of it. With
no value set, or with `--here`, `bin/check-ios` runs on this Mac.

### TestFlight releases

The bundle's `bin/testflight`, its alias `bin/shipit`, and `bin/appstore`
release the app from the owner's Mac, and `bin/version` prints or sets its
version, each as its `--help` describes, under the
[release decision](ios-app.md#ci-checks-and-local-testflight-releases--2026-10-13)
and the
[shared release behavior decision](ios-app.md#release-commands-shared-with-podhaven--2026-11-09).
The owner or an agent runs them from a clean checkout of `main`. They need
Xcode 27 with an iOS 27 Simulator runtime, `sentry` and `gh` signed in, the
`llm` CLI unless `--notes` gives the notes, Git access to push to `origin`,
and the [App Store Connect API key](running-screenr.md#app-store-connect) in
`ASC_KEY_PATH`, `ASC_KEY_ID`, and `ASC_ISSUER_ID`. Before archiving, each
runs the release gate, `bin/check-ios --reuse`, which skips itself when the
same iOS files passed in the last 7 days.

Screenr's settings for them, in `.project-starter.json`:

- **Versions:** `MARKETING_VERSION` in `ios/Config/Version.xcconfig`. App
  Store versions have zero or one dot, such as 1.0, and TestFlight versions
  two, such as 1.0.1. A version commit ends with `Screenr-Deploy: skip` and
  its reason, so [main branch delivery](#main-branch-delivery) doesn't
  redeploy production for it.
- **Tags:** `ios-v<version>b<build>`, with the release notes as the tag's
  message and its GitHub release. Build numbers keep counting across
  versions.
- **Testers:** the external group "Public testers". The internal group
  "Screenr team" gets every build by its own setting in App Store Connect.

Each release's archive and logs stay in `.build/xcode/releases/<tag>/`, which
Git ignores and which keeps the newest three.

#### Beta App Review and the public link

External testers get a build only after Beta App Review approves it. Apple
approved 1.0 (3) as soon as it was submitted on 2026-11-05, after approving
1.0 (2) of the same version, so a later build of an approved version may not
wait for review ([#502](https://github.com/jubishop/screenr/issues/502)). The
first build of a new version, such as 1.0.1, may wait longer.
[#250](https://github.com/jubishop/screenr/issues/250) submitted the first
external build and turned the group's public link on through the API on
2026-11-04. It stays on beside the App Store
([App Store Connect records](running-screenr.md#app-store-connect)), and the
release commands never change it.

#### Testers by email

Besides the public link, the owner can add friends to "Public testers" by
email, and they get every build
([App Store listing decision](ios-app.md#app-store-listing--2026-11-09));
internal testers would need App Store Connect team accounts
([#562](https://github.com/jubishop/screenr/issues/562)). `bin/testflight`'s
`--add-tester`, `--remove-tester`, and `--testers` options do it.

### App Store updates

Screenr 1.0 has been on the App Store since 2026-12-17
([#564](https://github.com/jubishop/screenr/issues/564)). Two commands
release an update, under the
[update preparation decision](ios-app.md#app-store-update-preparation--2026-12-22):

1. `bin/app-store-prepare` checks the next one-dot version, or an unreleased
   one that [`main` already has](ios-app/README.md#releases), with every test
   on an iPhone and a [smoke test on an iPad](../ios/README.md#on-an-ipad),
   pushes the [listing's screenshots](running-screenr.md#app-store-listing)
   that changed, reseeds the
   [demo circle](running-screenr.md#demo-circle-for-apple-review), and
   creates the version with its listing.
2. `bin/appstore` sets that version, builds and uploads it, writes its
   What's New, and submits it for release once Apple approves it. Without a
   terminal it submits the text it drafts, so an agent writes the text and
   passes it with `--notes`. Once it has submitted, a run with other notes
   releases another version in place of the pending one. `bin/appstore
   --status` reads where a release stands.

The first command reads production's SSH destination from the Git config
value `screenr.productionHost`. Set it in the primary checkout, so every
worktree shares it; the repository is public, so the destination stays out of
it:

```sh
git config screenr.productionHost root@YOUR_SSH_HOST
```

It stops before it changes anything while Apple has a version, or when the
[App Privacy label](running-screenr.md#app-privacy-label) needs a data type
entered on the website, and names whatever else needs a person. `--dry-run`
says what a run would do or stop for. After a stop or a failure, run it
again: it goes on from what is already done. `bin/app-store-prepare --help`
gives the details, and `tests/test_app_store_prepare.py` covers it.

It checks `main` with the version already set, in a temporary worktree, so
the check that `bin/appstore` runs for its version commit reuses that pass.
Otherwise `main` couldn't move for the 30 minutes that check takes, or the
version's push would fail.

The next `bin/testflight` then moves `main` to that version's first
TestFlight version.

Every App Store update passes App Review, which can take a day or more, and
App Store installs get only released builds. So raise
[`SCREENR_IOS_MINIMUM_BUILD`](data-and-access.md#changes-that-app-builds-depend-on)
only to a build the App Store has released; otherwise App Store members are
sent to update to a build they can't install.

## TypeScript checkout isolation

**Decision — 2026-09-08:** Scope project source discovery for builds,
typechecking, formatting, and tests to the active checkout. Keep nested
worktrees, temporary copies, and unrelated generated output out of those
inputs. Include required framework-generated types explicitly. Track the
existing TypeScript scanning cleanup in a GitHub issue.

**Why:** Broad recursive TypeScript patterns have included source files from
nested worktrees in a check of the primary checkout. Another checkout's state
must not determine whether the current checkout passes validation. Each tool's
discovery rules need review; `.gitignore` alone does not establish this boundary.

**Tradeoff:** Explicit source boundaries must evolve when new source areas or
generated types are added. Validate both exclusion of unrelated files and
continued coverage of all intended source, tests, scripts, and configuration.
Keep mutable validation output specific to each checkout and check warm as
well as fresh-cache behavior when changing discovery or cache configuration.

Implemented in [scope validation to the active checkout, #74](https://github.com/jubishop/screenr/issues/74).

TypeScript inputs are the `.ts` and `.tsx` files under `src/`, `scripts/`,
and `tests/`, plus `next.config.ts`, `playwright.config.ts`, `next-env.d.ts`,
and Next's generated `.next/types/` and `.next/dev/types/` declarations.
New modules and tests within those source areas are discovered automatically,
including untracked files. Add an explicit input when introducing another
source area or root configuration file. Keep temporary checkout copies outside
these source directories. Imports from active source are still checked; input
patterns do not make it safe to import code from another checkout.

Formatting targets the application, scripts, application/browser tests, and
named root configuration files. Application tests use `tests/app/*.test.ts`;
Playwright uses `tests/browser/`; Python tests use `tests/test_*.py`.
Next builds routes from `src/app/` and uses this TypeScript configuration.
Build output (`.next/`), the incremental compiler cache (`tsconfig.tsbuildinfo`),
and browser artifacts remain local to each checkout. Do not copy or symlink
these mutable outputs between checkouts.

For a suspected stale compiler diagnostic, compare `npm run typecheck` with
`npm run typecheck -- --incremental false`. If only the cached check fails,
preserve `tsconfig.tsbuildinfo` outside the checkout for diagnosis, remove the
local cache, and rerun the normal check. Incremental checking stays enabled.
An earlier duplicate-declaration diagnostic disappeared after cache removal,
but its cause was not established. The checkout-isolation regression exercises
fresh and warm checks as nested files are added, changed, and removed; it also
checks that new active errors and their repairs are detected.

## Screen component organization

**Decision — 2026-09-08:** Extract cohesive feature views from
`src/components/screen.tsx`, keeping shared navigation and data coordination
in the screen shell. Track the refactor in a GitHub issue. The
[file organization policy](foundation/engineering-policy.md#file-organization) is sufficient; no additional size
limit or component-count target is needed.

**Why:** The component combines people, profiles, invitations, account, and
title views with shared refresh and mutation behavior. These responsibilities
make unrelated feature changes touch the same file even below the approximate
1,000-line review threshold.

**Tradeoff:** Extraction introduces component boundaries and data flow that
must remain clear. Choose boundaries by feature, preserve user-visible
behavior, and retain focus, drafts, and access updates across refreshes.
Avoid moving complexity into a replacement catch-all component or a generic
framework created only for this refactor.

Implemented in [extract cohesive Screen feature views, #75](https://github.com/jubishop/screenr/issues/75).

## Testing

Shared rules are in [test-driven development](foundation/engineering-policy.md#test-driven-development).
These decisions apply to screenr.

### Browser test setup

**Decision — 2026-09-08:** Browser tests whose purpose is unrelated to signup
or friendship should start with authenticated users and relationships prepared
through isolated fixtures or existing APIs. Dedicated signup and friendship
tests continue to exercise those complete browser journeys. Real sessions,
authorization, and the feature behavior under test must still run.

**Why:** Repeating email-code entry, profile creation, and friendship setup in
unrelated feature tests adds substantial work to the browser suite. Preparing
these prerequisites directly keeps each test focused on its intended behavior.

**Tradeoff:** Each feature test no longer doubles as another signup or
friendship test. Preserve the dedicated journey coverage and isolate fixture
data so tests cannot affect one another or require another test to run first.

### Test coverage placement

**Decision — 2026-09-08:** Move repeated rule checks from browser tests to
application or database tests when the browser adds no distinct evidence.
Include this redistribution of coverage in the browser runtime cleanup,
alongside faster setup. Keep real project logic running through public
interfaces and external-system boundaries.

Retain browser coverage for focus, drafts, navigation, rendering, complete
user journeys, and visible access changes after blocking or unfriending.
For example, invalid reaction values can be checked through the API while
browser tests verify selecting, changing, and removing a reaction.

**Why:** Repeating the same rule through the browser adds execution time
without necessarily proving additional behavior.

**Tradeoff:** Moving a case requires an explicit mapping to equivalent
application or database coverage. Do not simply delete slow assertions or
assume a server-side test proves the corresponding browser behavior.

### No manual testing by the owner

**Decision — 2026-11-08:** Never make the owner test by hand. Agents test
everything they can: unit, application, browser, and Simulator UI tests,
fixtures, and read-only production checks. What only a real device or a live
Apple or Google service could show rests on those vendors' documentation.
Don't add an owner device check to a plan, a done condition, or a blocker.
Close the work once the automated and production checks pass, and say in the
pull request or closing comment what no real device has shown. The owner
files an issue if something fails in use.

**Why:** Screenr is an early hobby app. The user wants thorough automated
testing but doesn't want to get bogged down testing by hand. Owner-only
device checks had kept #340, #540, and #250 open for weeks.

**Tradeoff:** Some behavior, such as a push reaching a locked iPhone or the
invitation pickup sharing Safari's cookies, is first seen when members use
it. Where possible, cover such a gap with an automated test, not a manual one.

### Synthetic circles

`npm run synthetic-circles -- <N>`, which runs `scripts/synthetic-circles.ts`,
builds N synthetic one-year circles, the data these docs' performance
measurements read, so a measurement reruns one command instead of rebuilding
its data by hand ([issue #837](https://github.com/jubishop/screenr/issues/837)).
Each circle has 15 mutual friends and a year of activity: 4,800 entries of
every kind, from statuses and reviews to posts, 12,750 replies over them, and
about 7,200 entry and 9,500 reply reactions. Member IDs name their circle, as
`c3m7`. It is the generator
[issue #581](https://github.com/jubishop/screenr/issues/581) measured with.
Earlier reviews built their own data, mostly of this size, but the circle
[issue #374](https://github.com/jubishop/screenr/issues/374) erased from had
33,500 comments.

It builds into the checkout's own `screenr_perf_<checkout hash>_test`
database on the application tests' server, which it prepares and migrates as
the tests do theirs, so removing the checkout frees it
([checkout test databases](testing.md#checkout-test-databases)).
`SCREENR_PERF_DATABASE` names another, such as to keep two sizes side by side.
Each build truncates every member, so the command refuses a name that doesn't
end in `_test`, and the application tests' own database. It sets the
database's `work_mem` and `max_parallel_workers_per_gather` from
`ops/host/postgresql.conf`, so new sessions plan as production's do, and prints
the counts it built. The build skips triggers and foreign key checks, so it
writes no notifications, change marks, or other rows that triggers add; a
measurement that needs them adds them. Ten circles took about 5 seconds on an
Apple-silicon Mac.

### Browser runtime optimization sequence

**Decision — 2026-09-08:** First optimize setup and redistribute coverage with
one browser worker, then measure the result. The implementing agent may decide
whether to add parallel execution within the same issue, without another
approval step. Base that decision on speed, isolation work, and the risk of
intermittent failures from tests racing or conflicting with one another.

**Why:** The current suite shares a database and fixture resources. Parallel
execution requires additional isolation work. Measurements should establish
whether its benefit justifies that work while preserving reliable validation.

**Tradeoff:** Parallelism may reduce elapsed time but adds resource ownership
and lifecycle concerns. Account for shared mutable data and resources, validate
test isolation, and compare repeated runs with the improved single-worker
baseline. If unresolved races or conflicts cause intermittent failures, retain
one worker. Do not hide interference with retries or weaker assertions.

This expands the earlier same-day decision, which deferred parallel execution
to a later proposal. The agent now owns both the decision and any justified
implementation, with its evidence recorded in the issue or related PR.

Implemented in [browser runtime improvements and measurement, #72](https://github.com/jubishop/screenr/issues/72).

The archived [September 9 measurement report](archive/browser-runtime.md)
records the implemented setup changes, coverage mapping, and evidence for two
browser workers. Preserve the [resource ownership rules](testing.md#resource-ownership)
when adding tests or reorganizing the suites.

### Browser serving mode

The standard browser command builds the current checkout and runs its generated
production standalone server. Full validation uses this same artifact and has
no second build step. The development server remains available through
`npm run test:browser:dev` for development-specific diagnostics. See the
archived [serving-mode evaluation](archive/browser-production.md) for the
measured decision and the [browser harness](testing.md#browser-harness) for
freshness, environment, and resource ownership requirements.

### Validation modes

**Decision — 2026-09-08:** Adopt Project Starter's three check modes:

| Command | Scope |
| --- | --- |
| `bin/check --documents-only` | Markdown metadata, index coverage, and local links. |
| `bin/check` | Fast repository static checks, including applicable syntax and whitespace checks. |
| `bin/check --full` | All foundation checks and behavior tests, application formatting and typechecking, application/database tests, browser tests, and the production build. |

Run relevant application checks explicitly during implementation. Neither
routine mode should start application tooling or a package manager. CI runs
everything `bin/check --full` runs, in [parallel jobs](#ci-jobs), preserving
the full validation gate before deployment.

**Why:** Routine checks should give quick feedback without automatically
starting the complete browser suite and build. Matching Project Starter's
contract also keeps these commands consistent across adopted repositories.

**Tradeoff:** A successful plain `bin/check` will establish only the checks
listed in its scope. Command output and agent guidance must distinguish that
result from full application validation.

### Local and CI validation

**Decision — 2026-09-08:** For ordinary code changes, run focused local
application checks and require successful full CI validation before merge and
deployment. Run the full suite locally for test/build infrastructure changes
or when focused checks leave material uncertainty. Documentation-only changes
use the applicable document checks locally.

**Why:** Focused local checks provide timely feedback. Mandatory full CI
retains broad coverage without routinely running the complete browser suite
both locally and in CI for every ordinary change.

**Tradeoff:** A regression outside the focused local checks may first appear
in CI. Resolve it and obtain a successful full CI result for the code being
merged; a fast or focused pass alone does not satisfy that gate. Preserve the
full CI requirements when changing the check commands.

### CI jobs

**Decision — 2026-10-14:** Remote CI stays under 10 minutes of wall-clock
time, both for pull request checks and for checks plus deployment on `main`.
A change that pushes a run over must cut it back in the same change, or file
an issue at once ([#292](https://github.com/jubishop/screenr/issues/292)).

**Why:** The user decided that remote CI longer than 10 minutes must be cut
down. One `check` job ran `bin/check --full` in sequence, and its runs on
`main` had grown to 10 to 13 minutes, one of them 20.

The check workflow runs these jobs. The first four start together, and
together they run everything `bin/check --full` runs on Linux:

| Job | Work |
| --- | --- |
| `static` | `bin/check`, with its shell lint for `.envrc`, `bin/`, and `bin/hooks/`, then `bin/check-application --part static`: shell lint for `ops/`, Python tests in parallel processes, formatting, and typechecking. Then every Python test again, on the [host's Python](#host-python), the application's minimum. |
| `app (I/N)` | `bin/check-application --part app --shard I/N`: one shard of the application and PostgreSQL test files, with the [pinned Caddy](#ci-caddy) and Playwright's headless Chromium for the browser harness tests. |
| `browser (I/N)` | `bin/check-application --part browser --shard I/N`: one Playwright shard against a production build. |
| `release` | Runs [`bin/deployment-decision`](#main-branch-delivery), then builds the release and runs the [packaging check](deployment.md#build-and-activate-a-release) on every run, pull requests included. It uploads the release only when the run deploys. |
| `check` | Passes only when every job above passed. Merging a pull request [requires it](#required-check-on-main--2026-11-01), and so does `bin/deploy-ci`. |
| `deploy` | Waits for `check` and deploys the package from `release`, through the [`vps-service` bundle](vps-service/README.md#deployment)'s workflow. |
| `acceptance` | After a deployment, requires the live site to answer Python's standard HTTP client, which [Cloudflare once refused](deployment.md#provisioning). |

`bin/check-application --shard I/N` passes Playwright's `--shard` to the
browser command, and sets `SCREENR_TEST_SHARD` so `npm test` passes Node's
`--test-shard`. The tests themselves do not inherit the variable, so a test
that runs `npm test` gets every file. Node splits the application test files
by their sorted position; Playwright splits browser tests evenly. Each matrix
job uses its `strategy.job-total` as N, so adding a `shard` entry adds a shard.
`tests/test_check_application.py` checks that the workflow runs the foundation
checks and every part and shard, that every check job runs for every change,
that `check` covers every other job and passes only when they all passed, and
that every run packages the release while only a deploying run uploads it.

The workflow runs every check job for every pull request, push to `main`,
and manual run, whatever the change. Its triggers filter no paths, unlike the
[engineering policy's](foundation/engineering-policy.md#hosted-ci) Markdown
filter, because a change to Markdown alone can fail a check.
`tests/test_deploy_settings.py` scans the pages in `docs/`, `memory/`, and the
root for runbooks that would run release code outside the sandbox
([#371](https://github.com/jubishop/screenr/issues/371)), and the `static`
job's `bin/check` checks the links and heading anchors of every tracked
Markdown file ([#439](https://github.com/jubishop/screenr/issues/439)). A
change that skipped the checks could fail first in an unrelated pull
request. `tests/test_deploy_settings.py` checks that the triggers filter no
paths.

Until [#470](https://github.com/jubishop/screenr/issues/470), CI skipped
Markdown outside the folders those checks read: a push to `main` with a
`paths` filter, and a pull request with a `scope` job that skipped the check
jobs while `check` still reported. Both skips left out Markdown in a folder
that held none yet, such as a first `ops/README.md`, and saved almost
nothing: none of the 371 commits on `main` through 2026-11-01 changed only
Markdown that they left out. Keeping the skips was rejected.

A push to `main` that changes only Markdown therefore runs the checks, but
deploys only when an earlier commit still [needs a
deployment](#main-branch-delivery). Push runs share a concurrency group that
never cancels a running one, so a deployment in progress finishes. A newer
push's run replaces one still waiting in the group, and it decides deployment
for that run's commits too, because `bin/deployment-decision` covers every
commit since the last successful deployment.

Each browser shard builds its own production artifact, as the
[browser harness](testing.md#browser-harness) requires, and the `release` job
builds the one it packages. A build takes about 12 seconds on a runner, less than
sharing one artifact between jobs would cost. Only `setup-node`'s npm cache is
kept: Playwright's headless shell and FFmpeg download in about 4 seconds, so a
browser cache would save little and add a dependency. The jobs take nothing
from the Ubuntu mirror, as [CI dependency sources](#ci-dependency-sources)
explains. Every check job has an 8-minute
timeout, so a stuck job fails before the run passes 10 minutes, and
`acceptance` has a 2-minute one.

Measured on 2026-10-14, the single job took about 11 minutes: a minute of
setup, then 55 seconds of Python tests, 7 seconds of formatting and types,
258 seconds of serial application tests, and 301 seconds to build and run the
browser suite with two workers. Packaging took 25 seconds and deployment 50.
In the split workflow, a pull request run passed `check` 3 minutes 5 seconds
after it started. Every job started within 4 seconds; `static` took 89
seconds, the app shards 134 and 149, the browser shards 164 to 176, and
`release` 22 without packaging. On `main`, deployment follows `check`.
Since [#370](https://github.com/jubishop/screenr/issues/370), `release`
packages on every run. In a pull request run on 2026-11-01 it took 68
seconds, 45 of them to build and package, while the slowest app shard took
212, and the run passed `check` 3 minutes 40 seconds after it started.
From [#372](https://github.com/jubishop/screenr/issues/372) until
[#470](https://github.com/jubishop/screenr/issues/470), a `scope` job ran
first. In a pull request run later that day, the check jobs started 10
seconds after the run did, and it passed `check` 2 minutes 57 seconds after
it started. A pull request that changed only `ios/README.md` passed `check`
15 seconds after its run started, because `scope` skipped the check jobs;
such a pull request now runs them all.

On 2026-12-10 the `app (2/2)` job of a run on `main` reached its timeout, so
the run deployed only once it was rerun
([#770](https://github.com/jubishop/screenr/issues/770)). Its time went to
PostgreSQL's JIT compiler. Since
[#758](https://github.com/jubishop/screenr/issues/758) added top 10 entries to
the feed query on 2026-12-09, the planner has estimated that query's cost in
the test databases at 0.5 to 8.3 million, past the 500,000 at which JIT also
inlines and optimizes, and compiling the query's 430 to 460 functions took
about 2.6 seconds each time. In shard 2/2, 35 to 65 reads a run compiled it,
while shard 1/2's tests compiled it on none. Shard 2/2's job went from 130 to
200 seconds to 200 to 320, and on a slower runner it reached the timeout. Disk
syncs were not the cause: `pg_test_fsync` measured 80 to 140 microseconds for
each `fdatasync`, PostgreSQL's method on Linux, on eight runners, and with
`fsync` and `synchronous_commit` off the slow reads remained. Measured that
day, shard 2/2's tests took 146 to 347 seconds on six runners with JIT, and
105 to 132 on five without it. So every CI database runs without JIT, as
[CI PostgreSQL](#ci-postgresql) describes. With JIT off, the eight app jobs of
two runs took 141 to 187 seconds, within half their timeout. Twenty minutes
before that timeout, `app (1/2)` of another run on `main` had timed out for
another reason: every step on its runner, `npm ci` included, ran about five
times slower than usual, and its rerun passed in 187 seconds.

From the change that turned JIT off on 2026-12-10 through 2026-12-14, 311 app
jobs finished in 156 check runs, 98 for pull requests and 58 on `main`, and
took 117 to 214 seconds, at most 45 percent of their timeout
([#773](https://github.com/jubishop/screenr/issues/773)).
One more, `app (1/2)` of a pull request run on 2026-12-13, reached its timeout
after a normal setup and left no log, while its rerun passed in 128 seconds:
its runner had stopped responding, as
[reading a job timeout](#reading-a-job-timeout) explains.

In the 60 check runs through 2026-12-10, the `static` job took 262 to 371
seconds, 55 to 77 percent of its timeout, and it was the longest job in
nearly every run ([#772](https://github.com/jubishop/screenr/issues/772)).
The Python tests, run one at a time, took almost all of it: in run
48701758125 they took 335 of the 347 seconds of
`bin/check-application --part static`, most of them in the tests of
Screenr's own iOS checks, which it has no more. Since
[#772](https://github.com/jubishop/screenr/issues/772), `bin/_python_tests.py`
runs them in twice as many worker processes as the machine has CPUs, each
taking the next test when it finishes one. Most of their time goes to waiting
on the processes they start: in three runs of the `static` job on 4-CPU
runners that day, 8 processes ran the 592 tests in 59 to 75 seconds, where one
had taken 335, and no test took over 18. The job took 88 to 111 seconds, at
most 23 percent of its timeout, and the slowest app shard, 188 seconds in the
first run, set the run's length: it passed `check` 3 minutes 12 seconds after
it started. On a Mac with 18 CPUs, the 589 tests took 26 seconds instead of
370.

To bring a run back under budget, find the slowest job with
`gh run view <run> --json jobs`, then add a shard to its matrix or move work
off the longest path. Shards cost queue time: GitHub Free runs at most 20
Linux jobs at once for the account, and each run uses up to 7.

#### Reading a job timeout

How a check job ends at its 8-minute timeout shows whether its runner still
answered GitHub. In the 776 check runs from the split into parallel jobs on
2026-10-14 through 2026-12-15, six jobs ended at theirs
([#848](https://github.com/jubishop/screenr/issues/848)):

- **Within a minute past the timeout, with a log:** the runner cancelled the
  running step, ran the post steps, `Stop containers` included, and uploaded
  the log, which shows what was slow. Three app jobs ended 16 to 57 seconds
  past: one that a slow Ubuntu mirror held
  ([#320](https://github.com/jubishop/screenr/issues/320)), and on 2026-12-10
  the one on a runner five times slower than usual and the one that JIT held
  ([#770](https://github.com/jubishop/screenr/issues/770)).
- **Exactly 5 minutes past the timeout, with no log:** the runner had stopped
  responding. A runner that responds kills a cancelled step's process tree
  within 10 seconds, so a step that merely hangs can't cause this; GitHub's
  server
  [forcibly ends](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-cancellation)
  a job still running 5 minutes after cancelling it. No post step starts, the
  log reads 404, and the run takes 13 minutes, over the 10-minute budget. Two
  app jobs ended this way and passed when rerun: on 2026-12-13, run
  49189586597's `app (1/2)`, which last reported starting its tests 41
  seconds in, and on 2026-12-03, run 47241022276's `app (2/2)`, whose runner
  never reported a step, so none of the repository's code ran.
- **Every step passed, yet the job timed out:** the runner finished and
  uploaded its log, but GitHub missed the job's end. On 2026-12-03, run
  47238704624's `browser (3/3)` finished its steps in 2 minutes 37 seconds
  and was recorded as cancelled 57 seconds past its timeout.

Rerun the failed jobs after the last two, whose causes lie outside the
repository. The test steps need no timeouts of their own to keep a hung
step's log, since the job's timeout already ends that step on a runner that
responds. One on the app step below the job's would also cut into the time a
[hung test](testing.md#hung-tests-and-open-files) has to fail and name itself.

### CI dependency sources

The check jobs use the libraries and tools that the runner image already
ships, so a normal run downloads nothing from the runner's Ubuntu mirror. The
`ubuntu-latest` image ran Ubuntu 26.04 on 2026-10-25. That day the mirror
served packages at 50 to 125 KB/s for hours. `npx playwright install
--with-deps chromium` took up to 221 seconds instead of about 20, and one app
job hit its 8-minute timeout
([#320](https://github.com/jubishop/screenr/issues/320)). Even with a normal
mirror the step took 13 to 38 seconds. Without APT, it took 3 to 7 seconds in
two pull request runs, and both passed `check` about 3 minutes after they
started.

- **Playwright:** the `app` and `browser` jobs run
  `npx playwright install --only-shell chromium`, which downloads only the
  headless shell that every test launches, and FFmpeg, from Playwright's CDN.
  They skip `--with-deps`. The runner image includes Google Chrome, which
  needs the same shared libraries as Playwright's Chromium, and APT found all
  21 of them already installed. The 25 MB that `--with-deps` still fetched
  were Xvfb, which only a headed browser needs, a few library updates, and
  fallback fonts for Chinese, Japanese, Thai, Cyrillic, and other scripts
  (`fonts-wqy-zenhei`, `fonts-ipafont-gothic`, `fonts-tlwg-loma-otf`,
  `fonts-unifont`, `fonts-freefont-ttf`, and two X font sets). No test
  compares screenshots or renders those scripts, and the layout checks also
  pass with macOS fonts. The image already has the color emoji font that
  test names use.
- **ShellCheck:** the `static` job installs ShellCheck from APT only when the
  runner image lacks it, then prints its version.
- **Host Python:** the `static` job's `actions/setup-python` takes the
  [host's Python](#host-python) from the runner's tool cache, or downloads
  its build from the `actions/python-versions` GitHub releases, not from APT.
- **PostgreSQL client commands:** the backup round trip in
  `tests/app/backup-restore.test.ts` runs `pg_dump`, `pg_restore`, `psql`,
  `createdb`, and `dropdb` from the image's `/usr/lib/postgresql/18/bin`, the
  path production uses. The Ubuntu 26.04 image installs PostgreSQL 18 with
  its service disabled.

The jobs use the image's library versions, which GitHub refreshes every week
or two, and their browsers load only local test servers. If an image drops a
library that Chromium needs, Playwright stops the first browser launch with
"Host system is missing dependencies" and names the packages. Install those
packages in the app and browser jobs under the source policy below, not all
of `--with-deps`. Caching the packages would not have avoided the slow
mirror: APT still downloads its index from the mirror, and APT's timeouts end
only a stalled connection, not a slow one.

The `static` job installs [.github/ci-apt.conf](../.github/ci-apt.conf)
before any APT use. It selects only the runner's
`/etc/apt/sources.list.d/ubuntu.sources`. That file retains Ubuntu's mirrors,
suites, components (including `universe` for ShellCheck), and signing key.
Other runner sources, such as Google Chrome, do not participate. A job fails
if the Ubuntu source file is missing or empty. When ShellCheck is missing, the
job refreshes the package index under this policy with `apt-get update`
before it installs ShellCheck.

The configuration applies only to the disposable check runners. It does not
change developer machines, the deploy job, or production. APT signature and
checksum verification remain enabled. Every required-source update error,
including a transient failure with a cached index, stops installation.

`tests/test_ci_apt.py` runs real APT against temporary
signed HTTP repositories during full Ubuntu validation. In hosted CI they use
the policy that the `static` job installed. They cover unrelated
broken sources, previously cached vendor packages, required-source outages,
invalid signatures, index and package checksum mismatches, and missing packages.
They use isolated APT state and skip on machines without APT. To run them on an
Ubuntu system with Python, GnuPG, and dpkg installed:

```sh
python3 -B tests/test_ci_apt.py -v
```

### Host Python

The host runs the [deploy kit](deployment.md#deploy-kit), in
`ops/vps-service/` and `ops/host/`, on its own `/usr/bin/python3`: Python 3.12, on the Ubuntu 24.04 release that
`ops/provision.sh` requires. It is also the application's minimum, which
`bin/check-application` requires for the rest of the Python code in `bin/`,
`.agents/scripts/`, and `tests/`, as [checks](#checks) describes, except
`bin/simulator-relay`, which Xcode may start with macOS's Python 3.9, so
`tests/test_simulator_relay.py` parses it at that version. The other checks run
newer Pythons, on the runner image and the Mac, so an API or syntax newer than
3.12, such as 3.13's `copy.replace`, would pass them and fail only in
production or for someone on the minimum. In the receiver, deployments
would stop; in the backup and check jobs, alerts would. So since
[#601](https://github.com/jubishop/screenr/issues/601), CI also runs tests on
the host's Python, and a test parses each script in both folders at that
version.
Until [#873](https://github.com/jubishop/screenr/issues/873), CI ran only the
ops scripts' tests there; it now runs every Python test.

After `bin/check-application --part static`, the `static` job installs that
Python with `actions/setup-python`, leaving the runner's own for the other
checks, and runs every Python test on it with `bin/_python_tests.py`. That
runner puts the Python that runs it first on `PATH` as `python3`, so the
scripts the tests start through `python3`, such as the commands in `bin/`, run
on it too. `tests/test_host_python.py` parses every ops script with
`feature_version` set to the host's version, which covers lines the tests
don't reach too. It also checks that the job installs the `python3` of the
Ubuntu release that `ops/provision.sh` requires, that this is `PYTHON_MINIMUM`
in `bin/check-application`, that the job runs every test on it, and that a
test names each script in `ops/host/`. When the host moves to another release, add its
`python3` to that test's `UBUNTU_PYTHON`, and set the job and
`PYTHON_MINIMUM` to it.

On 2026-12-15 the 643 Python tests passed on the Mac's Python 3.12.15 in 24
seconds. In six check runs that day, before #873, the runner's Python ran the
638 to 641 tests in 76 to 119 seconds, the ops tests' 241 took 10 to 17 on
Python 3.12, and the `static` job took 124 to 176 seconds, while the slowest
job of each run took 177 to 208. Running every test on Python 3.12 instead of
the ops tests alone adds about as much as the first run, so the `static` job
takes about 190 to 280 seconds, under 60 percent of its timeout, and becomes
the longest job in most runs, lengthening a run by up to about 100 seconds.

### CI Caddy

The proxy test validates `ops/Caddyfile` against the Caddy release production
runs. Production's host updater installs Caddy's newest stable release once it
has been public for seven days, checking each Tuesday; see vps-infra's
[Caddy updates](https://github.com/jubishop/vps-infra/blob/main/docs/caddy.md).
Each `app` job copies `/usr/bin/caddy` from the official `caddy` Docker image
that [`ops/ci-caddy/Dockerfile`](../ops/ci-caddy/Dockerfile) pins by release
tag and digest. The digest fixes the image contents, and that image holds the
same release binary as production's package. On 2026-10-12, CI and production
both ran Caddy 2.11.7, and the two binaries had the same SHA-256 checksum. In
CI, the proxy test fails unless `caddy version` reports the pinned release, so
a digest that disagrees with its tag cannot pass. As #122 decided, CI follows
production's release rather than Caddy's newest, and Dependabot moves the pin,
so nobody has to remember to bump it.

[`bin/ci-caddy`](../bin/ci-caddy) does the copy. Docker Hub sometimes fails a
pull: on 2026-10-25 a blob request answered 502 Bad Gateway and failed an
`app` job ([#379](https://github.com/jubishop/screenr/issues/379)). So it
tries the pull four times, waiting 5, 10, and then 15 seconds between tries,
before the job fails. The waits add at most 30 seconds, which keeps CI under
its 10-minute limit. `tests/test_ci_caddy.py` runs the workflow's step against
a fake Docker whose registry fails.

Dependabot's `docker` entry proposes each new release on Tuesdays, after the
same seven-day soak as production, and merging that pull request moves CI to
the release production adopts at about the same time. The image appears a few
days after the GitHub release, so CI can trail production by up to a week.
Check production with `caddy version` on the server, or with
`/var/lib/caddy-update/status.json`. When production holds a different release
for longer, such as after a rollback or an early install, set the tag to
production's release and the digest that `docker pull caddy:<version>` prints.

The Dockerfile lives in `ops/ci-caddy/`, beside the `ops/Caddyfile` its image
tests, because Dependabot refuses changes under `.github/` from every ecosystem
but a few, mainly `github-actions`. From 2026-11-10, each weekly run that found
a Caddy update for `.github/caddy/` failed to open its pull request with
`400 Bad Request` and `dependency_file_not_supported`
([#842](https://github.com/jubishop/screenr/issues/842),
[dependabot-core#15721](https://github.com/dependabot/dependabot-core/issues/15721)).
No permission or `dependabot.yml` option lifts the check. The deploy kit takes
nothing from this folder, so it never reaches the server.
`tests/test_ci_caddy.py` checks that the `docker` entry watches this folder.

Before [#122](https://github.com/jubishop/screenr/issues/122), CI installed
Ubuntu's Caddy 2.6.2 package. Its post-install script started an unused system
service and made the install take 30 to 70 seconds.

### Local PostgreSQL

**Decision — 2026-10-16:** Local development runs PostgreSQL 18 natively from
Homebrew's `postgresql@18` as a login service on port 5439, as
[local setup](running-screenr.md#local-setup) describes. This replaces the
Docker Compose database. A session that ran `docker compose up` left Colima's
virtual machine holding about 4 GB for days after the session ended: nothing
stopped the machine, and macOS could not reclaim the Linux file cache inside
it. A native server stays small when idle and, like production, runs
PostgreSQL 18 outside a container. Checkouts now share the one server with
their own databases; a checkout can no longer start a separate server with a
port setting. CI keeps its `postgres:18` service container, which GitHub
Actions removes after each job.

### Local PostgreSQL lock table

**Decision — 2026-11-04:** The local server sets `max_locks_per_transaction`
to 256 instead of PostgreSQL's default of 64
([#480](https://github.com/jubishop/screenr/issues/480)). The
[local setup](running-screenr.md#local-setup) step sets it on a new Mac and
gives the command that raises it on a server that is already running.

Every checkout's test databases share the server's one lock table. On
2026-11-01, while several agents ran tests, a session ran a one-off
statement, found in no Screenr code or history, that tried to create 3,000
tables in one transaction on that server. The server's log shows that it
failed at table 2,880 with `out of shared memory`, and that nine test resets
failed the same way within the next 40 milliseconds, among them the
`tests/app/title-suggestions.test.ts` failures that led to this decision.
Each such table locks about 5 objects, so that transaction held about
14,500.

The table holds `max_locks_per_transaction` objects for each server process
slot, and PostgreSQL 18's default settings give 136 slots, so 8,704 objects at
the default. It grows beyond that into spare shared memory while any remains.
On a throwaway PostgreSQL 18 server with its spare memory unused,
transactions that each applied every migration to a fresh database and stayed
open hit the limit as follows:

| Setting | Fresh migrations held at once | Objects held | Result |
| --- | --- | --- | --- |
| 64 | 40 | 14,384 | The 41st failed with `out of shared memory`. |
| 128 | 77 | 27,852 | The 78th failed the same way. |
| 256 | 95 | 34,404 | All held, using nearly every connection the server allows. |

Measured on 2026-11-04, as distinct objects that one transaction holds in the
table, with each reset on a migrated checkout database:

- Migrating a fresh database: 336 to 364, held until the run's single
  transaction commits. A run on a migrated database holds 4.
- The largest application test reset,
  `TRUNCATE "user", verification, title RESTART IDENTITY CASCADE`: 180. The
  browser harness's reset: 185.
- The iPhone fixture suite's saved copy of the database: 136, or 310 when it
  replaces a leftover copy; restoring it: 199.

Ten checkouts that each migrate a fresh database while a suite runs its
largest step need about 10 × (364 + 310), or 6,740 objects. That fits the
default table alone, but not beside a transaction like the one on
2026-11-01. At 256 the table holds 34,816 objects before it borrows any spare
memory, room for both with more than a third to spare. The larger table cost
11 MB of shared memory in a fresh PostgreSQL 18 cluster: 161 MB instead of
150 MB.

With the server at 256 on 2026-11-04, `npm test` ran in three checkouts at
once, one on its migrated database and two new worktrees on fresh ones,
while other agents' browser runs migrated five more fresh databases. No test
failed with `out of shared memory`; sampled every 10 milliseconds, the
table held at most 659 objects at once.

Tests keep their resets and migrations as they are: the regular test load
fits even the default table, and no reset or migration offered a cheap
reduction. CI's `postgres:18` service keeps the default, since each runner
holds one checkout's databases.

### CI PostgreSQL

CI uses the `postgres:18` image tag, not a digest pin. Production runs PostgreSQL 18 from the PostgreSQL APT repository
and [installs each minor release](restore-and-patching.md#postgresql), and
the tag follows the same minor releases without anyone bumping it, as the
[toolchain policy](foundation/engineering-policy.md#runtime-and-toolchain-versions)
prefers. Unlike [CI Caddy](#ci-caddy), the checks depend only on the major
version, so a pinned digest and its update pull requests would add work
without catching a production difference. Change the tag in each service of
`.github/workflows/check.yml`, and the Homebrew formula in
[local setup](running-screenr.md#local-setup), with production's major version
([#124](https://github.com/jubishop/screenr/issues/124)). The
[backup round trip](testing.md#coverage) needs the client commands of the
server's major release, so a new major also needs them on the runner image,
or installed in the `app` job, before CI passes.

Each CI database runs without JIT: its service's
`command: postgres -c jit=off` sets that when the server starts
([#770](https://github.com/jubishop/screenr/issues/770)). In the test
databases, the planner can estimate the feed query far above JIT's
thresholds, and compiling it then cost about 2.6 seconds a read, as
[CI jobs](#ci-jobs) records. `tests/test_check_application.py` checks that
every CI database turns JIT off.

Production sets no JIT option, but its server has no JIT to run: PGDG's
Ubuntu packages ship it as `postgresql-18-jit`, which `ops/provision.sh`
leaves out with `--no-install-recommends`, so `pg_jit_available()` is false.
On 2026-12-10 its feed reads also planned at costs of 460 to 1,000, far below
`jit_above_cost`'s 100,000, and ran in under 15 milliseconds
([#771](https://github.com/jubishop/screenr/issues/771)). Install a new
major's server package the same way, or first set `jit = off` in
`ops/host/postgresql.conf`.

## Main branch delivery

**Decision — 2026-10-15:** Production code reaches `main` through a pull
request, under Project Starter's
[kinds of change](foundation/engineering-policy.md#kinds-of-change). Text and
checked development code may still be pushed directly. This replaces the
2026-09-28 decision that made PRs optional for all changes, which itself
replaced the mandatory PR-before-deployment rule from 2026-09-06. Test locally
and require successful full CI before deployment.

Merge the pull request, or push text or checked development code, to `main`. GitHub Actions runs full validation, then
packages and deploys the selected main revision using the
[deployment procedure](deployment.md). A run deploys its validated revision
while `main` contains it and it is at least as new as production, even after
newer pushes. Production never moves backwards; see
[build and activate](deployment.md#build-and-activate-a-release). Verify the
live behavior and service health after deployment, as
[independent acceptance](deployment.md#independent-acceptance) describes.
Production credentials remain restricted to `main`.

Documentation, agent instructions, local task setup, comments, and other
nonfunctional changes do not require a deployment. Decide from everything your
commit or pull request changes. Do not skip if any of it affects runtime
behavior, dependencies, assets, migrations, configuration, or operations. When
uncertain, deploy. Commits already on `main` need no check, since a skip never
holds back one that still needs a deployment, as below. This is an assessment
of behavior, with one exception that goes by path: a commit that changes only
Markdown and the settings' `deploySkipPaths`, `app-store/`, `ios/`, and
`tests/`, none of it in the [deploy kit](deployment.md#deploy-kit), needs no
deployment and no trailers, as
[paths that never deploy](vps-service/README.md#paths-that-never-deploy)
describes, because neither the release nor its build reads them.

To skip only the release upload and deployment for any other commit, put these
trailers at the end of the main commit message, after a blank line:

```text
Screenr-Deploy: skip
Screenr-Deploy-Reason: Development tooling only; nothing it changes runs in production.
```

Replace the example reason with the actual assessment.
Every line of that final paragraph must be a `Key: value` trailer, such as
`Co-Authored-By:`, so put a reference such as `Refs #12` in an earlier
paragraph. Any other line there can stop Git from reading the paragraph's
trailers, and the run then deploys; `git interpret-trailers --parse` shows
what it reads.

For a pull request, put the trailers on its last commit, whose trailers the
squash commit takes, and only when nothing in the whole pull request needs a
deployment.

The workflow reads the trailers on the push's final commit, then finds the
newest successful `production` deployment in GitHub. It skips only when every
commit after that deployment, including the final one, changes only Markdown and
the listed paths or carries valid skip trailers. Otherwise it deploys, so a
skipped push still
delivers an earlier change whose own deployment was refused or failed. Missing,
duplicate, or conflicting trailers on any of those commits keep deployment
enabled. So does any doubt: an unreadable deployment history, no successful
deployment, a deployed revision outside the pushed history, or an incomplete
checkout. Full CI still runs. Never use `[skip ci]` for this purpose. A manual
**Run workflow** on `main` runs checks, packages, and deploys current main even
if its commit has a skip trailer.

Until 2026-12-22, agents also compared `main` with the last release by hand
before skipping and named the deployed revision in the reason. The workflow
has made that comparison itself since
[#116](https://github.com/jubishop/screenr/issues/116).

[`bin/deployment-decision`](../bin/deployment-decision) makes this choice in
the `release` job, which runs alongside the [check jobs](#ci-jobs). That job
checks out full history and has `deployments: read` permission to query the
deployment history.

### Required check on main — 2026-11-01

**Decision:** A repository ruleset on `main` requires the `check` job to pass
before a pull request merges. Branches need not be up to date with `main`.
The owner's account is the ruleset's bypass actor, so text and checked
development code can still be pushed directly. The `check` job always
reports a result, including for pull requests that change only Markdown, so
none waits on a check that never runs. Agents never merge past the ruleset
with an admin override.

**Why:** The user accepted the recommendation in
[issue #372](https://github.com/jubishop/screenr/issues/372). Until then,
only agents waiting for CI kept a red or unfinished pull request from
merging. Screenr is public, so its standard-runner CI minutes are free and a
quota shortfall can't hold merges behind the ruleset.

**Rejected:** also requiring up-to-date branches, which makes every open pull
request update and rerun CI after each merge and still wouldn't test combined
iOS code, since CI has no iOS job; and keeping the gate agent-enforced.

The ruleset, `Require check on main`, targets `refs/heads/main` and requires
the `check` status from GitHub Actions. Its bypass actor is the repository
admin role, which only the owner's account holds, in `always` mode so direct
pushes work. GitHub still reports a pull request as blocked while `check`
fails or runs, such as `BLOCKED` in `gh pr view --json mergeStateStatus`.
`gh api repos/jubishop/screenr/rulesets` lists it. The
[check workflow](#ci-jobs) runs every check job for every pull request, a
Markdown-only one included
([#470](https://github.com/jubishop/screenr/issues/470)).

### No force-pushes or deletion of main

A second ruleset, `Block force-pushes and deletion of main`, targets
`refs/heads/main` with the `non_fast_forward` and `deletion` rules and no
bypass actors, so even the admin role that every agent pushes as can't
force-push or delete `main`
([#603](https://github.com/jubishop/screenr/issues/603)). Before it, an
accidental `git push --force origin main` or a deletion went through, and
[`bin/deploy-ci`](../bin/deploy-ci) then refused to deploy until someone
recovered `main` by hand. Rewriting `main` on purpose means disabling this
ruleset first. `gh api repos/jubishop/screenr/rules/branches/main` lists the
rules in force on `main`.

## Sentry triage

Screenr follows PodHaven's Sentry triage workflow, under the
[Sentry triage decision](ios-app.md#sentry-triage-as-in-podhaven--2026-11-09)
([#565](https://github.com/jubishop/screenr/issues/565)). Since 2026-12-22
Project Starter's `ios-app` bundle provides the whole workflow, and its
[page](../.agents/scripts/sentry-cli/README.md) describes it: the daily
intake, the `bin/snissue` and `bin/snfeedback` commands, the
`analyze-sentry-issue` and `analyze-sentry-feedback` skills, and their
helpers ([#897](https://github.com/jubishop/screenr/issues/897)). Improve
those in Project Starter.

Screenr's own are its settings in `.project-starter.json`,
what its [events, logs, and journal](sentry-triage.md) and its
[feedback](sentry-feedback-triage.md) hold, which the skills read, and two
helpers beside the bundle's: `summarize_log_tails.py`, which reads feedback's
log tails around the time it was sent and searches Sentry for their failed
calls, and `fetch_server_journal.py`, which reads the production journal over
the owner's SSH access.
`tests/test_sentry_cli_helpers.py` covers both, and the helper calls that
those pages give, with fake `ssh` and `sentry` commands and synthetic log
tails.

The repository is public, so the findings in a tracking issue never hold
member IDs, request IDs, what members wrote or acted on, error messages, or
journal and log lines.

### Sentry closeout

**Decision — 2026-12-20, updated 2026-12-26:** once a tracking issue's work is
done, its closeout resolves a `screenr-ios` issue whose fix ships in the
iPhone app in the commit that lands the fix on `main`, with
`close_sentry_issue.py --commit`, so builds without the fix stop reopening it
([#908](https://github.com/jubishop/screenr/issues/908)). A stale-build
closeout resolves the issue in the release of the first build that contains
the earlier fix, with `--release`. While the App Store's build lacks the fix,
a shared hang issue, one whose digest has a `Shared issue` line, takes the App
Store's release instead of either, even when a commit fixes the hang. Server
issues, and app issues that a server fix ends, are resolved plainly, with
`--resolve`. Any other closeout takes the mode that
`close_sentry_issue.py --help` gives, such as `--next` for an app issue that
closes with no fix. Settled from
Sentry's source by the agent that implemented #908, as that issue directed,
for stale builds by the 2026-12-25 audit of `analyze-sentry-issue` and its
review ([#1073](https://github.com/jubishop/screenr/issues/1073)), for their
shared hang issues by
[#1100](https://github.com/jubishop/screenr/issues/1100), and for shared hang
issues that a commit fixes by
[Project Starter #265](https://github.com/jubishop/project-starter/issues/265);
the user may override it. Before, every issue was resolved plainly, and
stale-build closeouts until 2026-12-25. Until 2026-12-26, `--resolve` was for
any app issue that no app build fixes, which would have overridden the skill's
`--release` for a shared hang issue
([Project Starter #263](https://github.com/jubishop/project-starter/issues/263)).

**Why:** any event reopens a plainly resolved issue, so a stale build that
sends one more costs another intake issue and triage, as in
[#905](https://github.com/jubishop/screenr/issues/905). An issue resolved in a
commit reopens on no event until a release lists the commit. Then Sentry
records it resolved in that release, as it does at once when a release
already lists the commit, and only an event from that release or a newer one
reopens it. Since [#619](https://github.com/jubishop/screenr/issues/619),
the release commands list each app build's commits on its Sentry release,
from 1.0.1 (9) on. The server's releases name none, since Sentry creates them
from the events that name them
([#614](https://github.com/jubishop/screenr/issues/614)), so a commit
resolution would hide every server recurrence.

Sentry orders the app's releases by semantic version, not by date: for a
project whose recent releases name a package, as every
`com.artisanalsoftware.Screenr@<version>+<build>` does, it compares major,
minor, patch, and pre-release, then the numeric build. Its semantic-version
sort of `screenr-ios`'s releases puts 1.0.1 (9) above 1.0 (10). From build
10 on, that order is build order, since each App Store update takes the next
one-dot version and each TestFlight version adds a patch to it. So for a fix
that a later build first lists, every build that contains it can reopen the
issue and no earlier one can. A version that sorted below an earlier build's
would hide regressions from it.

**Evidence:** Sentry's source at
[`d32c7ba`](https://github.com/getsentry/sentry/tree/d32c7bad3a0b989c915bbf88ffeaf6408ebc5060)
of 2026-12-19:
[`has_pending_commit_resolution`](https://github.com/getsentry/sentry/blob/d32c7bad3a0b989c915bbf88ffeaf6408ebc5060/src/sentry/event_manager.py#L229-L258),
[`update_group_resolutions`](https://github.com/getsentry/sentry/blob/d32c7bad3a0b989c915bbf88ffeaf6408ebc5060/src/sentry/models/releases/set_commits.py#L244),
[the commit resolution request](https://github.com/getsentry/sentry/blob/d32c7bad3a0b989c915bbf88ffeaf6408ebc5060/src/sentry/api/helpers/group_index/update.py#L512-L551),
which resolves the issue at once but skips one already resolved,
[`GroupResolution.has_resolution`](https://github.com/getsentry/sentry/blob/d32c7bad3a0b989c915bbf88ffeaf6408ebc5060/src/sentry/models/groupresolution.py#L201-L220),
[`follows_semver_versioning_scheme`](https://github.com/getsentry/sentry/blob/d32c7bad3a0b989c915bbf88ffeaf6408ebc5060/src/sentry/models/release.py#L1004-L1064),
and the release parser's
[version order](https://github.com/getsentry/sentry-release-parser/blob/166a6c2c75e9ca09755723d75624e7d375d3aa8c/src/parser.rs#L335-L365).
[Sentry's help](https://www.sentry.help/en/articles/13964417-why-isn-t-an-issue-resolved-via-commit-message-marked-as-regressed)
says only that such an issue regresses for a release newer than the fix's.

**Tradeoff:** an issue whose fixing commit no release lists stays resolved.
Fixes resolved plainly before this decision still reopen from builds that
predate them, and the next analysis closes those as stale builds. Such a
closeout names the release because the earlier fix can be from before build
10, which rules out `--commit`, and `--next` would hold back events from every
build so far, the live one included, until a later build ships. When the fix
first shipped in 1.0.1 (6) to (9), events from 1.0 (10), which sorts below
them, still stay held back. A shared hang issue instead takes the App Store's
release while that build lacks the fix, since Sentry groups unrelated hangs in
it, and resolving it in the fix's commit or release would hide real ones on
that build. Another report of the fixed hang from that build then reopens it,
which costs a short triage. Never give `--commit` a commit from before build
10's tag, `ios-v1.0b10`: Sentry lists no earlier commit but those on 1.0.1 (9),
which sorts above 1.0 (10), so resolving in one would hide regressions from
builds that contain the fix.

### Daily Sentry intake

`.github/workflows/sentry-intake.yml` runs `bin/sentry-intake` daily, and on
demand with `gh workflow run sentry-intake.yml`, so every unresolved item of
`screenr-ios` and `screenr-server` has a tracking issue
([#569](https://github.com/jubishop/screenr/issues/569)). It reads Sentry
with the `SENTRY_AUTH_TOKEN` secret of the `sentry` environment, which
accepts only `main`, so a workflow run from any other branch can't read it;
its own environment keeps the daily runs out of `production`'s deployment
history ([#603](https://github.com/jubishop/screenr/issues/603)).

The token stays read-only, with `event:read`, `project:read`, and `org:read`,
though the bundle's setup also asks for `event:write`. The intake writes to
Sentry only to give an error back the resolution that a controlled probe,
tagged `diagnostic-run`, regressed, and nothing in Screenr sends that tag.
Add the scope with the first probe that does.

A feedback issue's contents follow the
[feedback decision](ios-app.md#public-repository-with-feedback-issues-that-link-to-sentry--2026-10-13).
`bin/sentry-intake --dry-run` prints what a run would do and writes nothing;
locally it needs an authenticated `gh` and a `SENTRY_AUTH_TOKEN`, such as
`sentry auth token` prints.

## Scheduled memory audit

Home's nightly guidance review, `~/docs/guidance-review.md`, audits Screenr's
[memory](../memory/README.md) notes against the code and GitHub evidence when
they come due, in place of Project Starter's weekly memory audit
([#309](https://github.com/jubishop/screenr/issues/309)), which 4.0.0
retired. That page covers when it runs, its model and billing, how its
changes land, and its failures. For Screenr:

- **Deployment:** the review adds `Screenr-Deploy: skip` trailers to each
  audit commit, from its `ADOPTER_SETTINGS`, so an audit that changes only
  memory notes, guidance, or development tooling never forces a
  [deployment](#main-branch-delivery). The audit files any production code
  change as an issue instead.
- **API key:** memory-note audits bill `ANTHROPIC_MEMORY_AUDIT_API_KEY` in
  `~/.env`, the key every adopter's memory-note audits share. The same line
  in the primary checkout's `.env`, even with an empty value, would override
  the shared key for Screenr, so `.env.example`, which setup copies to
  `.env`, leaves it out. The key stays out of production's `app.env`.

The records below predate 4.0.0, which moved the audit from Project
Starter's memory-audit feature to the guidance review.

### Audit decisions — 2026-10-25

The owner settled the two choices #309 left open
([#323](https://github.com/jubishop/screenr/issues/323)):

- **Active-note index:** keep Project Starter's hand-maintained index. When
  the audit retires a note, the runner deletes that note's line. Rejected:
  PodHaven's generated list, whose verification overrides Project Starter's
  managed `bin/_checks.py`. PodHaven drops it too
  ([jubishop/podhaven#759](https://github.com/jubishop/podhaven/issues/759)).
- **Shared implementation:** the audit becomes one opt-in Project Starter
  feature that Screenr and PodHaven share
  ([jubishop/project-starter#6](https://github.com/jubishop/project-starter/issues/6)),
  so fixes no longer need porting by hand. Project Starter 3.2.0 ships it,
  and [#333](https://github.com/jubishop/screenr/issues/333) replaced this
  project's copy with it. Rejected: separate copies in each repository.

### Audit billing and model — 2026-10-28

- **Billing:** audits bill an Anthropic API key, with an automatic fallback
  to the subscription when the key runs out of credit, reaches its spend
  limit, or is rejected. Reason: the owner's Max plan includes $200 of
  Anthropic API credit each month, which expires if unused, so scheduled
  `claude -p` jobs move onto it. This supersedes subscription-only billing.
  Each project had its own key until 2026-11-13, when the owner moved every
  Project Starter memory audit, Screenr's included, onto one shared key in
  `~/.env`, so there is one key to rotate
  ([jubishop/project-starter#52](https://github.com/jubishop/project-starter/issues/52)).
- **Model:** `claude-sonnet-5-5` at high effort replaces `claude-haiku-5-5`.
  Reason: the owner chose Sonnet for better audits.

## Project Starter

`.project-starter.json` records the installed Project Starter release and the
hashes of its managed files. Update them with Project Starter's `bin/sync`,
and record any intentional local change as an override with its reason.
