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
direnv for the project's `.envrc`; checks also need ShellCheck and fish. See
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

A fourth, `swift` entry, added on 2026-11-01
([#380](https://github.com/jubishop/screenr/issues/380)), updates the iPhone
app's Swift packages in `ios/ScreenrKit`. Its `Package.swift` pins each one
exactly; the only one is `sentry-cocoa`. Like the others, it groups minor and
patch updates, and labels them `improvement` and `area: ios`. A Swift update
changes `ios/`, which no hosted CI checks, so run `bin/check-ios` on its
branch before merging it ([iOS checks](#ios-checks-before-a-push)).
Dependabot reads the manifest with `swift package show-dependencies` from its
own toolchain, and SwiftPM refuses a manifest that needs newer tools. So its
Swift jobs failed on `Package.swift`'s 6.4 until its `swift/Dockerfile` moved
to Swift 6.4.1 on 2026-11-05, and have worked since, as
[#672](https://github.com/jubishop/screenr/pull/672) and
[#748](https://github.com/jubishop/screenr/pull/748) show. A tools version
newer than Dependabot's Swift would stop them again until it catches up.

Every entry waits seven days after a release before proposing it,
`cooldown: default-days: 7`: the `docker` entry from the start, and the
`npm`, `github-actions`, and `swift` entries since 2026-12-13
([#603](https://github.com/jubishop/screenr/issues/603)). A merge to `main`
deploys, so without the wait a briefly compromised npm or Actions release
whose runtime code passes the tests could reach production, where the app's
secrets are in the environment, and a Swift one the iPhone app's builds.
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
lints the POSIX shell script in `ops/` and the
[Sentry helpers](#sentry-triage)' Bash scripts, checks the syntax of each fish
script in `bin/`, such as the
[Sentry triage commands](#sentry-triage-commands), with
`fish --no-execute`, runs the Python tests in parallel processes with
`bin/_python_tests.py`, and then runs formatting, typechecking, application
and PostgreSQL tests, and browser tests against the production build. Since
the Python tests run at the same time, each keeps its files, ports, and locks
to itself, such as in a temporary folder of its own.
`tests/test_check_application.py` covers its order and failure handling.
On a Mac with Xcode, it then runs `bin/check-ios --reuse` when the
[iOS files](#ios-checks-before-a-push) differ from where the branch left
`origin/main`, including uncommitted and untracked files; on Linux it skips
the iOS checks. The
[iPhone app guide](../ios/README.md#checks) describes `bin/check-ios`, and
`tests/test_check_ios.py` covers it with simulated Xcode tools.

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
[check slots](#ios-checks-before-a-push) of its own. npm scripts run
directly, such as `npm run test:browser`, take no slot, so run a whole suite
through `bin/check-application --part`. `SLOTS` in `bin/check-application`
sets the count, and `tests/test_check_application.py` covers the wait with
one slot and with three, a killed holder's slot, CI, and the iOS step.

**Count — 2026-12-13:** The count is the most full browser runs at once,
beside three `bin/check-ios` runs, at which the reactions journey in
`tests/browser/reactions.spec.ts` stays within about twice its idle time.
Each round, under `~/bin/cpu-load`, started three `bin/check-ios --workers 1`
runs and that many `npm run test:browser` runs at once, in fresh worktrees
with cold builds:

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

**Staggered iOS starts — 2026-12-15:** `bin/check-ios` runs don't take turns
starting their Simulator tests, since one start alone saturates the CPU
([#843](https://github.com/jubishop/screenr/issues/843)). A new Simulator
keeps setting itself up for 30 to 40 seconds after `simctl bootstatus`
reports it booted, its system services and Lock Screen poster and widget
extensions using 11 to 16 of the Mac's 18 cores, while the tests' cold Debug
build compiles beside it. Under `~/bin/cpu-load`, with
`bin/check-ios --workers 1` runs on the user's Mac, each starting from an empty
`ios/build`, and no browser runs, the CPU stayed at or below 5% idle for these
stretches as the checks started:

| iOS checks | Saturated stretches | Load average peaks |
| --- | --- | --- |
| 1 | 40 s | 111 |
| 3 at once | 132 s | 986 |
| 3, one start at a time | 38, 41, and 79 s | 170, 194, and 331 |

The staggered round held a Mac-wide lock from each check's Simulator boot
until its UI tests started. It cut the load average peaks, but saturated the
CPU for 158 seconds in all, longest for the last start, beside two
Simulators running UI tests, and started the last check's UI tests 130
seconds later than three starts at once. Template Simulators, below, make
each start cheaper instead.

**Template Simulators — 2026-12-16:** each `bin/check-ios` Simulator is a
clone of a template that booted once and settled, as the
[iPhone app guide](../ios/README.md#checks) describes
([#853](https://github.com/jubishop/screenr/issues/853)). With no build
beside it, a new Simulator used about 630 core-seconds above the idle Mac's
in its first 2.5 minutes and saturated the CPU for 20 seconds; a clone of a
settled one booted in 1.5 seconds rather than 14, used about 340, and
saturated it for 7. Measured as above, from the Simulator's creation until 30
seconds after the last check's UI tests started:

| Simulator | iOS checks | Saturated | Load average peak | UI tests start |
| --- | --- | --- | --- | --- |
| New | 1 | 40 s | 94 | 84 s |
| Template clone | 1 | 26 s | 51 | 62 s |
| Already booted and settled | 1 | 3 s | 10 | 51 s |
| New | 3 at once | 130 s | 909 | 162 s |
| Template clone | 3 at once | 114 s | 721 | 124 s |

The last column is the seconds from the Simulator's creation, or for the
third row its boot step, until the UI tests started. The Lock Screen poster
extensions, which render again at each boot, took about 30% of a clone's
Simulator CPU. The third row, a `--simulator` check on a Simulator that had
booted and settled, is the least a start can cost; but a Simulator kept booted between
checks would carry one check's apps, Keychain, and permissions into the next,
and xcodebuild shuts it down to make the clones for parallel tests. Nothing
turns the posters off for a clone: `simctl boot
--disabledJob=com.apple.PosterBoard` left them running, since PosterBoard is
a launch angel in the user's domain, and the host keeps a Simulator's
`launchctl disable` in
`/private/var/tmp/com.apple.CoreSimulator.SimDevice.<UDID>/disabled.plist`,
which a clone doesn't copy. Making the template added about 110 seconds to
the first check after an Xcode or runtime change. A check that makes one
first deletes the templates of other runtimes and Xcodes and of older
`TEMPLATE_VERSION`s, but keeps newer versions', so worktrees on commits from
either side of a version change don't take turns deleting and making theirs
([#891](https://github.com/jubishop/screenr/issues/891)).

Three starts at once still saturate the CPU for about two minutes, so
`SLOTS` stays at one. Measured as the count above, two browser runs beside three
template-clone checks took 28.9 and 8.4 seconds for the reactions journey,
4.7 and 1.4 times its idle time, both started about 105 seconds into the
checks' 129 saturated seconds. Each run's tests took 383 and 378 seconds, and
the sums of test times were 727 and 716.

**Parallel starts without the check's own boot — 2026-12-16:** a check whose
Simulator tests run on clones leaves its Simulator shut down
([#885](https://github.com/jubishop/screenr/issues/885)). xcodebuild makes
the clones from it shut down without booting it, and shuts down one the
check booted, so that boot served only the keyboard's slide-to-type mark,
which the template now carries. The check still boots it for tests one at a
time, as with `--simulator` and the reruns of stopped tests or of bundles
that failed to launch twice. Measured as above, but with lone checks that
each took all three slots, from the Simulator's creation until 30 seconds
after the first UI test class started:

| Check's own boot | Clones made | UI tests start | Saturated | Core-seconds above idle | Load average peak |
| --- | --- | --- | --- | --- | --- |
| Yes, 3 runs | 41 to 52 s | 78 to 91 s | 58 to 84 s | 1,017 to 1,411 | 214 to 302 |
| No, 3 runs | 25 to 26 s | 55 to 65 s | 47 to 48 s | 740 to 812 | 223 to 256 |

The second and third columns are seconds from the Simulator's creation, and
idle is the busy cores in the 10 seconds before each run, 4.1 to 6.4 of the
18, mostly other sessions'. The check's own boot ran beside the tests' cold
Debug build for 37 to 48 seconds before xcodebuild shut it down to clone it,
and xcodebuild didn't boot it again before the runs stopped, a minute after
the UI tests started. Over the first two minutes, the CPU still saturated
for 62 to 65 seconds without the boot, against 59 to 86 with it, since the
clones boot and the tests start in that time.

### iOS checks before a push

GitHub Actions runs no iOS checks
([decision](ios-app.md#local-ios-checks-instead-of-ios-ci--2026-10-14)).
Instead, [`bin/pre-push-application`](../bin/pre-push-application) refuses
a push from the Mac that changes the iOS files unless a recorded
`bin/check-ios` pass covers them. Run `bin/check-ios` before pushing iOS
changes, so the push finds that pass. Never bypass the hook with
`git push --no-verify`.

- **iOS files:** `ios/` and `bin/format-swift`, which the app's build runs.
  The server's payload fixtures live in `ios/ScreenrKit/Fixtures/`, so a
  server change that regenerates them counts. The one exemption is Markdown
  directly in `ios/`, such as `ios/README.md` and `ios/AGENTS.md`: no iOS
  build or check reads it, so changes only to it skip the check. Markdown in any
  folder under `ios/` counts, because SwiftPM targets and Xcode's
  synchronized folders, such as `ios/ScreenrKit/Sources/ScreenrKit/` and
  `ios/Screenr/`, build every file in them, and SwiftPM warns about Markdown
  it does not handle. `bin/check-ios` itself does not count either;
  `tests/test_check_ios.py` covers it.
- **Trigger:** a pushed branch whose iOS files differ from the remote
  branch's commit or, for a new branch, from where it left `origin/main`.
  Pushes that leave them alone, tag pushes, and branch deletions skip the
  check, as does any host without `xcodebuild`, such as Linux and CI. A
  local side named by a commit message, such as
  `git push origin ':/Fix the layout:refs/heads/x'`, counts like a branch
  name, and push input the hook cannot read refuses the push.
- **Without a pass:** the hook refuses the push at once, before Git sends
  anything, and says to run `bin/check-ios`, which records a pass, and then
  push again. It never runs the check itself. Git connects to the remote
  before it runs a `pre-push` hook and sends the push over that connection
  afterward, and GitHub closes an idle SSH connection long before a check
  finishes. When the hook ran the check, a push on 2026-11-08 failed after
  the check passed, with "Connection to github.com closed by remote host."
  and no branch on GitHub
  ([#549](https://github.com/jubishop/screenr/issues/549)). GitHub
  documents no idle limit; an idle `git-upload-pack` connection from the
  user's Mac closed after 6 minutes on 2026-11-09. SSH's
  `ServerAliveInterval` would keep the connection open, but that is each
  Mac's own configuration, outside the repository.
- **Checkout:** `bin/check-ios` tests the checkout's files and records a
  pass only when they match `HEAD`, so run it with the pushed commit checked
  out and no uncommitted changes to the iOS files. A check whose pass can't
  be recorded says so before its first step
  ([#949](https://github.com/jubishop/screenr/issues/949)). When the
  checkout's files differ from a pushed commit without a pass, the hook's
  refusal says so.
- **Git environment:** Git exports the repository variables that
  `git rev-parse --local-env-vars` lists to hooks and to `git rebase --exec`;
  in a linked worktree they include `GIT_DIR`. The hook reads the records
  without them, and `bin/check-ios`, such as under `git rebase --exec`, runs
  its tools and its records without them too. Every Git command inside the
  check, such as SwiftPM's package
  checkouts, then finds its repository from its directory, as when the check
  runs from a shell.
- **Recorded passes:** `bin/check-ios` records each pass on a checkout whose
  iOS files match `HEAD`. The record holds those files' Git object IDs and
  the Xcode version, in `.git/screenr-ios-checks/`, which all worktrees of
  the clone share. The hook accepts a push when the pushed iOS files passed
  with the same Xcode in the last 7 days. So a re-push, a rebase that leaves
  the iOS files alone, or a push right after `bin/check-ios` or
  `bin/check --full` goes ahead. `bin/check-ios --reuse` skips itself the
  same way. Delete the directory to forget every pass. `bin/check-ios --ipad`
  runs only the UI tests on an iPad Simulator in iPhone compatibility mode
  and records no pass, keeping iPad checks out of the pre-push gate.
- **Duration:** most of a full `bin/check-ios` is the Simulator tests. One at
  a time, the UI tests take about 25 seconds each: on 2026-12-03 they took
  51 minutes for 122 UI tests on the second Mac, and 49 and 56 for 124 on
  the user's Mac, up from 30 minutes for 87 on 2026-11-01
  ([#715](https://github.com/jubishop/screenr/issues/715)). On
  [three clones at once](#parallel-simulator-tests), they took 17.3 minutes
  on the user's Mac and 20.1 on the second Mac, and 22.2 and 23.9 there
  beside a PodHaven run on 2026-12-10. A reused pass takes under a second.
- **Time limits:** a failed UI test reports at once. A stuck test run goes
  quiet, so the Simulator tests stop after 10 minutes without output. One at a
  time, a UI test prints each step it takes, and in a passing run on
  2026-12-03 the longest silence was 0.1 minutes. On clones, xcodebuild prints
  a line only as each test ends, and passing runs went at most 0.5 to 1.4
  minutes without output; the slowest UI test took 88 seconds. They also stop
  after 120 minutes, a backstop with room for the suite to grow. A passing
  check prints how near its Simulator tests came to both limits, and past
  two-thirds of either warns to cut the run time or raise the limit from
  measured runs; see the [iPhone app guide](../ios/README.md#checks).
- **Stopped test runners:** a test whose only failure is "Test crashed with
  signal term." or "signal kill." ended because its test runner got `SIGTERM`
  or `SIGKILL`, which come from outside the test. When every failed test is
  such a test, the check runs them once more, one at a time on its own
  Simulator once it finishes booting, names them, and passes if they pass; a
  failure in that rerun fails it. On 2026-12-03, two checks failed this way
  within a second of each other. Quitting Device Hub, Xcode's Simulator app,
  from the Dock, with its "Stop simulators on quit" setting on, as by
  default, shut down every booted Simulator, both checks' included, and
  launchd stopped their processes with `SIGTERM`. xcodebuild noticed about
  2.4 minutes later, at a load average near 78, booted each Simulator again,
  and ran the remaining tests, which passed. Load caused neither failure;
  shutting down a check's Simulator during a UI test reproduced it
  ([#714](https://github.com/jubishop/screenr/issues/714)).
- **Unlaunched test runners:** a test bundle whose failure begins "Failed to
  install or launch the test runner" ran no tests where a Simulator couldn't
  install or start its test host app or UI test runner. When every failure
  is such a bundle or a stopped runner's test, the check also runs each such
  bundle once more, whole, on as many clones as before, since the UI tests
  take about 50 minutes one at a time. It names them, and passes if they
  pass. A failure that the code causes, such as an app that won't install,
  fails the rerun too. On 2026-12-10, at 18:22 and 18:45 PST, in checks of
  two commits, the first at a load average near 38, a check's first clone
  failed to launch the hosted tests' host app, "No such process", and the
  UI test runner, SpringBoard's "Unknown application display identifier",
  within 25 seconds of its boot, while over 1,390 tests that need no app
  passed on it. Each clone's install log, which outlives it in
  `~/Library/Logs/CoreSimulator/<clone>/`, shows each app installed and
  registered with Launch Services before its launch failed, by up to 11
  seconds, so the apps weren't missing; the clone's own system log went
  with it, so whether its SpringBoard was still starting or stalled is
  unknown. Checks on clones at load averages near 600 had passed, so gating
  clones on load wouldn't prevent it, and xcodebuild installs the apps
  itself once it makes the clones. The first commit's Simulator tests
  passed on the next run
  ([#769](https://github.com/jubishop/screenr/issues/769)).
  A bundle that fails to launch on the rerun too runs a second and last time,
  the rerun's tests in it, one at a time on the check's own Simulator once
  `simctl bootstatus` says it has finished booting, as before a test run one
  at a time. xcodebuild takes a clone as booted within a second of starting it
  and launches its apps seconds later, and the check can't wait for clones
  that xcodebuild makes. On 2026-12-15 at 16:00 PST, after three other checks
  had held every slot, a first clone's launches failed 7 and 20 seconds after
  its boot. The rerun's new clones booted half a minute later, and while its
  UI tests passed, Screenr Dev failed to launch again 12 seconds after its
  clone's boot and 3 seconds after its registration, so the check failed after
  35 minutes ([#872](https://github.com/jubishop/screenr/issues/872)).
- **App crashes:** a UI test whose app crashed fails with only "<app>
  crashed", and the crash log XCTest attaches leaves out what the app wrote
  as it crashed, such as a Swift fatal error's message. So a failed test run
  prints each crash's test and its process's last output, which the result
  bundle's diagnostics keep: from its last Swift fatal error on, or else its
  last five lines. On 2026-12-13, Screenr Dev crashed at launch in a UI test
  on the second Mac with the fatal error that says why it could not start
  its API client, and the checkout's next run replaced the result bundle,
  the only copy of that message, before anyone read it
  ([#800](https://github.com/jubishop/screenr/issues/800)).
- **One run per checkout:** a second `bin/check-ios` run in the same
  checkout waits for the first, since it would replace the first's
  `ios/build/check/` and build output. On 2026-11-10, `bin/check --full`
  started its iOS step while a direct run was in its Simulator tests, and
  the direct run's 40 minutes were lost
  ([#657](https://github.com/jubishop/screenr/issues/657)). Before its check
  slot, each run takes `screenr-check-ios.lock` in the checkout's own Git
  directory, such as `.git/worktrees/<name>/` for a linked worktree, or in
  `ios/build/` outside Git, and holds it until it exits. While another run
  holds it, a run prints that it is waiting and checks again every 2
  seconds, holding no check or build slot. With `--reuse`, a run that waited
  then looks for a recorded pass again, so `bin/check --full` started during
  a direct run skips its iOS step when that run records a pass for the same
  files. Runs in other worktrees don't wait.
  `tests/test_check_ios.py` covers the wait and the reuse.
- **Slots:** at most three Simulators run `bin/check-ios` tests at once on a
  Mac, one per check slot. With five or more checks at once on 2026-10-14, the
  load average passed 200, and the UI tests' accessibility audits timed out
  ("Audit failed to complete in time") or measured contrast wrongly; three
  kept it below 30 ([#308](https://github.com/jubishop/screenr/issues/308)).
  Before its first step, each run takes one of three lock files,
  `/tmp/screenr-check-ios-slot-<n>.lock`, and holds it until it exits, even
  when stopped, since the system releases the lock with the process. While all
  three are taken, it prints that it is waiting and checks again every 2
  seconds, so parallel agents queue instead of failing. The slot covers the
  build as well as the Simulator tests, since building loads the Mac too. Just
  before its Simulator tests, a run also takes whatever other slots are free,
  without waiting, one per [clone](#parallel-simulator-tests). A reused pass
  skips the check without a slot, and a check on the [second
  Mac](#ios-checks-on-a-second-mac) holds none here. If audits still time out
  with three Simulators at once, lower `SLOTS` in `bin/check-ios`.
  `tests/test_check_ios.py` covers the wait and the extra slots. Load was not
  the only cause: on 2026-11-01, with another Simulator running UI tests at a
  load average of 7 to 15, an audit of all four checks on the Find screen
  timed out on both attempts in 3 of 30 runs, and in none of 10 runs alone.
  Auditing one check at a time passed 80 of 80, 20 of them with three
  Simulators at once ([iPhone app
  guide](../ios/README.md#add-a-feature-screen)).
- **Build slots:** some Macs limit heavy Xcode and Swift jobs Mac-wide with
  build-slot wrappers: `xcodebuild` and `swift` on `PATH` link to a script
  named `build-slots`, and a heavy call takes a slot first. In an unattended
  agent run it waits for one, naming the holders, and gives up after the
  wrapper's configured wait, `BUILD_SLOTS_WAIT_SECONDS`. There,
  `bin/check-ios` takes one build slot through the wrapper after resolving
  its packages, which needs none, and holds it until it exits
  ([#625](https://github.com/jubishop/screenr/issues/625)). A wait the
  wrapper gives up on fails the check before it builds. It waits holding its
  check slot and the package cache's shared lock. Nothing waits for that
  lock, and nothing that holds a build slot waits for a check slot, so they
  cannot deadlock. Its builds, Simulator boot, and tests run under that
  slot, so none waits for one within its time limit. Before, each of the
  three heavy steps took its own slot, so a check could wait three times,
  and fail as if a step hung, with its Simulator booted while its tests
  waited. `bin/_build_slot.py` hands the slot from the wrapper to the check.
  Where `xcodebuild` is the real tool, as in CI, the check takes no build
  slot. The check slots stay, since an interactive run never waits for a
  build slot and a Mac without the wrappers has none.
  `tests/test_check_ios.py` covers this with a simulated wrapper.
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
  `core.hooksPath`. The four
  knowledge hooks and `pre-push` call that checkout's `bin/knowledge-hook`.
  Project Starter manages `bin/hooks/pre-push`: it runs the document checks
  when a push changes Markdown, then that checkout's
  `bin/pre-push-application` with Git's arguments, standard input, and
  environment. So a branch's changes to the gate, `bin/pre-push-application`
  or `bin/_ios_check_records.py`, run for its own pushes, as its own
  `bin/check-ios` always has. A worktree whose branch predates the move to
  `bin/pre-push-application` runs no pre-push checks: its older
  `bin/knowledge-hook` rejects the event, says the knowledge hook failed, and
  lets Git push. Merge `origin/main` into it first. A
  new kind of hook still applies only once the checkout that
  `core.hooksPath` names has it.
- **Tests:** `tests/test_pre_push.py` pushes to a local remote, from the
  checkout and from linked worktrees, with a simulated `bin/check-ios` that
  records passes and a stand-in for the managed hook. It covers the
  refusal without a pass and the push after one.
  `tests/test_check_ios.py` covers the records and the check's
  environment.

### Parallel Simulator tests

**Decision — 2026-12-03:** `bin/check-ios` runs its Simulator tests on up to
three clones of its Simulator at once, one per free check slot, rather than
one at a time, which took about 50 minutes and grew with each test. Slots
count Simulators, so a Mac still runs at most three at once, the load that
kept audits passing in [#308](https://github.com/jubishop/screenr/issues/308)
([#716](https://github.com/jubishop/screenr/issues/716)).

- **Workers:** just before its Simulator tests, a check takes the free
  [slots](#ios-checks-before-a-push) it finds, without waiting, up to three
  with the one it holds, and passes `-parallel-testing-worker-count` with
  that many. With every other slot in use, it says so and runs them one at
  a time on its own Simulator, as before, and so does a check with
  `--simulator`. `--workers <count>` sets a lower most, which a check on the
  [second Mac](#ios-checks-on-a-second-mac) passes along, up to
  `SECOND_MAC_WORKERS`, which is three: the lane shares the Mac mini with
  PodHaven's, and three clones passed there
  [beside a PodHaven run](#beside-a-podhaven-run-on-the-second-mac) as well
  as alone ([#723](https://github.com/jubishop/screenr/issues/723)).
- **Clones:** xcodebuild makes the clones from the check's Simulator, which
  the check leaves shut down, names them `Clone <n> of <Simulator>`, in
  Xcode's device set for testing (`xcrun simctl --set testing`), boots
  them, and deletes them once the tests end. It gives each clone whole test
  classes, longest first, so the run takes at least as long as the longest
  class, `FeedTests`, about 9 minutes. The clones keep the keyboard setting
  the [template](#application-check-slots) carries. A check that stops
  during its tests deletes the clones xcodebuild left, and one stopped with
  `SIGKILL` leaves them for the next check to delete with its Simulator.
- **Pushes and text sizes:** a UI test asks for a push or a text size in a
  folder of the Simulator relay named for the Simulator it runs on, from
  `SIMULATOR_UDID`, and the check sends the push to that clone, or sets its
  text size, through the testing device set. A test that sets the text size
  restores the size it found, since the clone runs later test classes too.
- **Load:** booting the clones at once pushes the load average far past
  where audits failed in #308, briefly: in the runs below it peaked at 585
  on the user's Mac and at 675 on the second Mac with three clones, and fell
  below 30 within about 8 minutes, while the tests that ran meanwhile passed,
  audits included. Four clones on the second Mac peaked at 1,006 and stayed
  above 200 for about 12 minutes, for 3.4 minutes saved, so the most stays
  three. Every 5-minute camera sample of the second Mac's Scrypted stayed
  `ok` throughout.

Full runs on 2026-12-03, timing the Simulator tests; one Simulator is the
check's own, running them one at a time, and more are clones:

| Mac | Simulators | Minutes | Load average peak | Failures |
| --- | --- | --- | --- | --- |
| User's | 1 | 48.5 | 106 | none |
| User's | 2 | 26.1 | 345 | 3 push tests, from the relay's first form |
| User's | 3 | 17.3 | 585 | none |
| Second | 1 | 52.3 | 131 | none |
| Second | 2 | 27.2 | 584 | 3 push tests, from the relay's first form |
| Second | 3 | 20.1 | 675 | none |
| Second | 4 | 16.7 | 1,006 | none |

The user's Mac's load includes its other sessions' work, such as another
check's Simulator during the one-at-a-time run. The relay's first form sent
each push to its clone in the default device set, where `simctl push` finds
no clone ("Invalid device"); sending through the testing set fixed it.

#### Beside a PodHaven run on the second Mac

On 2026-12-10, [#723](https://github.com/jubishop/screenr/issues/723) ran
one `bin/check-ios` on three clones beside one PodHaven `bin/test-all` on the
second Mac, twice, from 16:51 to 17:21 and 17:22 to 17:53 PST, as
jubishop/home-infra#220 measured two lanes: fresh checkouts of both `main`s,
each in the desktop session under `nice -n 10`, under one hold of the host's
scheduled-jobs lock.

- **Screenr:** both checks passed with no warnings, all 972 Simulator tests,
  129 of them UI tests, in 22.2 and 23.9 minutes, against 20.1 alone; the
  whole checks took 24.7 and 26.3 minutes.
- **PodHaven:** the second run passed, cold, in 30.4 minutes against 19.6
  for that morning's cold nightly run there; its tooling tests, which ran
  beside the clones' boot, took 21.4 minutes against 13.4. The first run's
  2,871 app tests passed too, but its checkout was under `/private/tmp`,
  which Xcode named by its `/tmp` link, so PodHaven's warning check didn't
  recognize its three approved Sentry deprecation warnings and failed the
  run at 29.3 minutes (jubishop/podhaven#1251). The second ran from a path
  without a symbolic link.
- **Load:** booting the clones pushed the load average to 599 and 709, above
  200 for about 6 minutes each time and below 30 within 5 to 8 minutes of
  the peak.
- **Cameras:** all 12 of the home-health monitor's 5-minute Scrypted samples
  from 16:56 to 17:51 had all five cameras `ok`, including those at 16:56 and
  17:31, at load averages of about 400 and 560.

So a check on the second Mac sends three workers, as one there alone would.

### iOS checks on a second Mac

**Decision — 2026-11-10:** `bin/check-ios` sends a check to a second Mac
whenever that Mac's lane is free, not only when every slot here is in use, to
take load off this Mac, whose load comes from all its sessions. Checks there
are somewhat slower, which the owner accepted
([#629](https://github.com/jubishop/screenr/issues/629)). The second Mac is
the Mac mini that the private jubishop/home-infra repository keeps as a test
host, which PodHaven's `bin/test-all` uses the same way; its
`memory/mac-mini.md` covers the host's toolchain and scheduled jobs.

The Git config value `screenr.testHost` names the host as an SSH
destination, such as `mac-mini`. Set it in the primary checkout with
`git config screenr.testHost mac-mini`, so every worktree shares it; the
repository is public, so the destination stays out of it. With no value set,
`bin/check-ios` runs here as it always has.

- **What goes there:** a check whose [iOS files](#ios-checks-before-a-push)
  and own scripts, `bin/check-ios` and the `bin/_*.py` modules, match
  `HEAD`, since only a commit can be sent there, and only a pass on `HEAD`'s
  iOS files is recorded. A check with uncommitted changes to them, or with
  `--simulator`, which names a Simulator here, stays here.
- **Choosing a lane:** once it holds its checkout, a check takes the second
  Mac's lane when it is free, otherwise a free [slot](#ios-checks-before-a-push)
  here, and otherwise waits for whichever frees first, saying who holds the
  lane and then each new holder. While it waits, it tries the lane every 30
  seconds and the slots every 2. It says which Mac it uses, and why when it
  stays here.
- **Lanes:** the host runs one Screenr check at a time, beside one PodHaven
  run, which a measurement of the two together allowed on 2026-12-03
  (jubishop/home-infra#220), as home-infra's page records. That check ran its
  Simulator tests one at a time; since a second measurement on 2026-12-10,
  checks there run them on three clones, as
  [parallel Simulator tests](#parallel-simulator-tests) says. The check runs
  under home-infra's lane lock helper on the host, which takes Screenr's lane
  and the host's scheduled-jobs lock, shared with PodHaven's lane, both
  without waiting. So another Screenr check there, or a host job that holds
  that lock or waits for it, such as its Xcode updates and nightly test runs,
  is a busy lane, and no host job starts under a check. The helper records a
  line naming the check, which a check that finds the lane busy prints, as it
  does a job's.
- **The lane:** the check pushes its commit to a mirror on the host,
  `~/Library/Caches/screenr/check-ios-lanes/mirror.git`, and runs
  `bin/_ios_lane_host.py` there over SSH. That checks the commit out in the
  lane's own worktree, `check-ios-lanes/lane-1`, removing every untracked and
  ignored file except the build output in `ios/build`, which every checkout
  keeps between checks. It then runs that checkout's `bin/check-ios` in the
  host's desktop session under `nice`, as the host's nightly test runs do, so
  the Simulator relay runs there beside the UI tests. The mirror keeps the
  newest 20 commits pushed to it, and the lane only its latest check's files,
  so the host's disk use stays bounded.
- **Results:** the output streams back as the check runs, with the lane's
  paths shown as this checkout's, and the logs and result bundles come back
  into this checkout's `ios/build/check`. A pass there is recorded here for
  the same iOS files and Xcode, so the pre-push hook and `bin/testflight`
  accept it; the host refuses to run with another Xcode than this Mac's. A
  failure there fails the check, as one here would.
- **Falling back:** the check stays here, saying why, when the host is
  unreachable, has no one logged in at its desktop, as after a restart that
  FileVault holds at its login window, refuses commands in its desktop
  session, runs another Xcode, lacks the lane lock helper, which home-infra's
  `bin/deploy-mac-mini` installs, or can't take the commit. It comes back here
  when the connection fails during its run or the run ends without a result.
- **Long runs:** SSH keepalives end the client when the host stops
  answering, and the check writes a heartbeat to the session every 15
  seconds. When the session's input ends, as when the check stops, or the
  heartbeat stops for 2 minutes, the host stops its check, and the helper
  then frees the lane.
- **Tests:** `tests/test_check_ios_second_mac.py` covers the lane and each
  fallback with a fake `ssh` that runs the host's side on this Mac.

### iOS release gate

`bin/testflight` runs `bin/check-ios --reuse` in the terminal on the clean
commit it releases, before archiving, and stops when it fails. A version
change that the command commits passes the same check before its push. The
check skips itself when the same iOS files passed with the same Xcode in the
last 7 days, such as before the push that brought them to `main`, and
otherwise runs in full.

### TestFlight releases

`bin/testflight`, or its alias `bin/shipit`, builds the iPhone app on the
owner's Mac, brings it to TestFlight testers, and submits it for Beta App
Review. Its tester flags manage [testers by email](#testers-by-email)
instead. It follows the
[release decision](ios-app.md#ci-checks-and-local-testflight-releases--2026-10-13),
the [local iOS checks decision](ios-app.md#local-ios-checks-instead-of-ios-ci--2026-10-14),
the [tooling decision](ios-app.md#in-house-release-tooling-without-fastlane--2026-10-13),
and the [shared release behavior decision](ios-app.md#release-commands-shared-with-podhaven--2026-11-09),
which keeps it in step with PodHaven's command. The owner or an agent runs it
from a clean checkout of `main`:

```sh
git switch main
git pull --ff-only
bin/testflight
```

It needs `npm ci`, Xcode 27 with an iOS 27 Simulator runtime, Git access to
push tags and version changes to `origin`, `sentry-cli` with an auth token,
the `sentry` CLI and `gh` signed in, the `llm` CLI unless `--notes` gives the
notes, and the
[App Store Connect API key](running-screenr.md#app-store-connect) in
`ASC_KEY_PATH`, `ASC_KEY_ID`, and `ASC_ISSUER_ID`. One run takes about as
long as an archive plus Apple's processing, often 15 to 30 minutes, plus
`bin/check-ios` when no recorded pass covers the commit.

1. **Lock:** one release runs at a time across all checkouts of the clone,
   since two would pick the same build number. A lock file in the clone's
   Git directory names the running process. A second run stops at once, and
   a lock whose process has ended, left by a killed run, is taken over.
2. **Checks:** it fetches `main` and the tags. `gh`, `sentry-cli`, and the
   `sentry` CLI must be installed and signed in; `--distribute-only` needs
   only `gh`. `HEAD` must be `origin/main`'s commit, with no changed or
   untracked files; a linked worktree can check that commit out detached. A
   commit that already has a release tag resumes instead; see **Recovery**.
3. **Notes:** it settles [What to Test](#what-to-test) before it changes
   anything.
4. **Version:** the marketing version is `MARKETING_VERSION` in
   `ios/Config/Version.xcconfig`. App Store versions have zero or one dot,
   such as 1.0, and TestFlight versions two, such as 1.0.1. When the file
   holds an App Store version, the command first commits that file alone
   with the first TestFlight version (1.0 becomes 1.0.1, and 2 becomes
   2.0.1), runs the [release gate](#ios-release-gate) on it, and pushes it
   straight to `main`. The commit, `🔧 chore(ios): Set the iPhone app version
   to 1.0.1`, ends with `Screenr-Deploy: skip` and its reason, so
   [main branch delivery](#main-branch-delivery) does not redeploy production
   for it. The build number is the highest `ios-v<version>b<build>` tag's
   build plus one, starting at 1, and reaches Xcode as
   `CURRENT_PROJECT_VERSION`. Build numbers keep counting across versions.
5. **Beta App Review:** Apple reviews one build of a version at a time.
   Before the gate, the command looks in App Store Connect for another
   unexpired build of the version that waits for or is in review. After the
   gate, it expires an older one that still only waits, so that the new build
   replaces its submission. Testers lose that build, which never passed
   review. When Apple is already reviewing the older build, the command keeps
   that review and moves to the next patch version instead, such as 1.0.1 to
   1.0.2, with the same kind of commit and push. Two such builds, or a newer
   one, stop the command.
6. **Archive:** `xcodebuild archive` builds the Release configuration without
   the Xcode interface, through `bin/ios-packages`, against the Mac's
   [shared package cache](../ios/README.md#package-cache).
   `-allowProvisioningUpdates` with the API key signs it automatically for
   team `34TKMKM889`. Its last build phase uploads the
   [symbols to Sentry](../ios/README.md#symbols) and waits for Sentry to
   process them, and `SCREENR_REQUIRE_SENTRY_SYMBOLS=YES` makes that phase
   fail the archive when it cannot.
7. **Upload:** it first checks that `HEAD` is still the gated commit and that
   no files changed during the archive. It reads the UUIDs of the app's
   binary and every extension's with `dwarfdump --uuid` and stops unless
   Sentry's debug files for `screenr-ios` list each one as a `dbg` file with
   the `debug` feature: without DWARF, crash frames lack files, lines, and
   local function names. Then `xcodebuild -exportArchive` with
   `ios/Config/ExportOptions.plist` (`app-store-connect` method, `upload`
   destination) sends the build to App Store Connect.
8. **Tag:** it tags the commit `ios-v<version>b<build>`, with the What to
   Test notes as the whole tag message. It creates the Sentry release
   `com.artisanalsoftware.Screenr@<version>+<build>`, the name the app
   reports, and lists on it the commits since the previous release tag with
   `sentry release set-commits --from`, or the recent ones with `--local`
   when there is none, so an issue resolved in a commit regresses only in
   builds that contain it. Then it pushes the tag to `origin` and creates its
   GitHub release with `gh release create --verify-tag`, titled with the tag
   and with the tag message as its notes.
9. **Distribute:** `scripts/app-store-connect.ts` calls the App Store Connect
   API. It checks every 30 seconds whether Apple has processed the build,
   including TestFlight's own processing for external testers, for up to two
   hours; `SCREENR_TESTFLIGHT_TIMEOUT_SECONDS` sets another wait in whole
   seconds. It sets What to Test for the app's primary locale and adds
   the build to the external group "Public testers", creating the group
   without a public link if it is missing. For a few minutes after
   processing, Apple answers 404 to adding the build to a group, as if it did
   not exist, so the script retries that every 30 seconds for up to 15
   minutes. The internal group "Screenr team"
   has access to every build, so its testers get each build once it is
   processed; if that setting is off, the script adds the build to it too.
   Then it repeats step 5's review check and submits the build for Beta App
   Review. It stops unless the build then waits for review, is in review, or
   is approved or in testing.

When Apple starts reviewing an older build of the version after the upload,
the uploaded build keeps its version and tag without a submission. The
command then moves to the next patch version and uploads another build with
the same notes. A run moves to a next patch version at most once.

#### What to Test

The notes cover the changes since the build that testers in "Public testers"
have: the newest unexpired build that App Store Connect lists in testing
there. A build that waits for review, or expired before approval, never
reached them, so its changes stay in the next notes. The command finds that
build's `ios-v*b<build>` tag, which must be an ancestor of `HEAD`. It gives
`llm -s` a prompt and the full messages of the commits since that tag that
touch `ios/`, `src/server/`, or `src/app/api/`, leaving out the version file
and the Markdown directly in `ios/`. `llm` drafts one or two casual sentences
for testers. With no such commits, the notes say "Behind-the-scenes changes
only; nothing new to test."

In a terminal, the command shows the draft and asks whether to use it (`y`
or Enter), edit it in `$VISUAL` or `$EDITOR` (`e`), or stop with nothing
changed (`n`). Saving empty notes also stops. Without a terminal, it uses the
draft. `--notes "What to try"` replaces the draft. With no build in testing,
or without exactly one tag for it that is an ancestor of `HEAD`, the command
stops before it changes anything; pass `--notes`.

Notes have 1 to 4,000 characters. Every emoji is dropped, from drafts,
edits, and `--notes` alike: App Store Connect refused 1.0 (5)'s notes over a
`✨` ([#554](https://github.com/jubishop/screenr/issues/554)).

#### Beta App Review and the public link

External testers get a build only after Beta App Review approves it. Apple
approved 1.0 (3) as soon as it was submitted on 2026-11-05, after approving
1.0 (2) of the same version, so a later build of an approved version may not
wait for review ([#502](https://github.com/jubishop/screenr/issues/502)). The
first build of a new version, such as 1.0.1, may wait longer. The script
never enables the group's public link.
[#250](https://github.com/jubishop/screenr/issues/250) submitted the first
external build and turned the link on through the API on 2026-11-04. It
stays on beside the App Store
([App Store Connect records](running-screenr.md#app-store-connect)).

#### Testers by email

Besides the public link, the owner can add friends to "Public testers" by
email, and they get every build
([App Store listing decision](ios-app.md#app-store-listing--2026-11-09));
internal testers would need App Store Connect team accounts
([#562](https://github.com/jubishop/screenr/issues/562)). The tester flags
change or list that group without a release. They need only the API key,
take no release lock, and may repeat:

```sh
bin/testflight --add-tester friend@example.com
bin/testflight --remove-tester friend@example.com
bin/testflight --testers
```

- **Add:** a new tester is created in the group, and Apple emails them
  TestFlight's invitation. A tester the team already has, such as a PodHaven
  tester, joins the group instead. When App Store Connect then lists the
  tester as `NOT_INVITED` or `REVOKED`, the command sends the invitation
  itself.
- **Remove:** the tester leaves the group but stays on the team, in any other
  app's groups. Apple may keep listing a removed tester as `REVOKED`.
- **List:** each tester's name, email, TestFlight state, and whether they
  joined by email or through the public link, which leaves some without an
  email.

Emails match without regard to case. Adding someone already in the group, or
removing someone who isn't, changes nothing, except that an add sends a
missing invitation; a tester listed as `REVOKED` counts as gone. The command
reads each change back from App Store Connect and stops when the group
disagrees. Without the external group it stops too; a release creates the
group.

#### Recovery

A failure before the upload leaves no tag behind, so rerun the command. That
includes a debug file missing from Sentry: the rerun archives and checks
again. A version change that it could not check or push stays committed, and
the rerun checks and pushes it. After the upload, the build number is used
and the tag exists. Running `bin/testflight` again on that commit resumes: it
lists the release's commits in Sentry again, pushes the tag if `origin` lacks
it, creates the tag's GitHub release unless one exists, then repeats the
processing wait, notes, groups, and review submission. The tag message gives
the notes unless `--notes` replaces them. `bin/testflight --distribute-only`
resumes the newest tag the same way from any checkout, without building,
except that it lists no commits in Sentry, since `sentry` reads them up to
`HEAD`. When Apple is reviewing an older build of that tag's version, it
stops and asks for a normal run, which can move to the next patch version.

Each release keeps its archive and its `archive.log` and `upload.log` files
in `ios/build/release/<tag>/`, which Git ignores. After each upload, the
script removes all but the newest three tags' directories there
([#381](https://github.com/jubishop/screenr/issues/381)): retrying needs none
of them, and the archive already uploaded its symbols to Sentry.

**Signing requests:** App Store Connect accepts ES256 JWTs with the key ID,
the issuer ID, and the `appstoreconnect-v1` audience, expiring within 20
minutes. The script signs a new 15-minute token for each request with
`src/server/apple-jwt.ts`, the same signer as the APNs sender and Sign in
with Apple, which reads the `.p8` file as PEM. Its tests,
`tests/app/testflight.test.ts` and `tests/app/app-store-connect.test.ts`,
fake Git, `llm`, `sentry-cli`, `sentry`, `gh`, `dwarfdump`, `bin/check-ios`,
`bin/ios-packages`, and Xcode in `tests/app/testflight-fixture.ts`, and the
App Store Connect API in
`tests/app/app-store-connect-fixture.ts`. `tests/test_upload_ios_symbols.py`
covers the symbol upload.

### App Store updates

Screenr 1.0 has been on the App Store since 2026-12-17
([#564](https://github.com/jubishop/screenr/issues/564)). Until Screenr
adopts Project Starter's `bin/appstore`
([#897](https://github.com/jubishop/screenr/issues/897)), an update repeats
#564's steps by hand: build the next one-dot version as its version and build
step says, reseed the demo circle, upload the listing with
`bin/app-store-listing`, submit the version set to release manually, and
after approval release it through the API's
`appStoreVersionReleaseRequests`. The next `bin/testflight` then moves `main`
to that version's first TestFlight version.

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
| `static` | `bin/check`, with its shell lint for `.envrc`, `bin/`, and `bin/hooks/`, then `bin/check-application --part static`: shell lint for `ops/` and `.agents/scripts/`, fish syntax checks for `bin/`, Python tests in parallel processes, formatting, and typechecking. Then every Python test again, on the [host's Python](#host-python), the application's minimum. |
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
`bin/check-application --part static`, 183 of them in
`tests/test_check_ios.py`, 37 in `tests/test_check_ios_second_mac.py`, 33 in
`tests/test_sentry_cli_helpers.py`, and 27 in `tests/test_deploy.py`. Since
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
- **fish:** the runner image has no fish, which the
  [Sentry triage commands](#sentry-triage-commands)' syntax checks and tests
  need. The `static` job installs the static x86_64 Linux build of fish's
  newest release, about 3 MB, from the project's GitHub release assets
  rather than from APT, so it takes nothing from the Ubuntu mirror. It
  checks the download against the SHA-256 digest that GitHub's release API
  records for the asset, and prints the version. Taking the newest release
  on every run follows the
  [toolchain policy](foundation/engineering-policy.md#runtime-and-toolchain-versions).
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
`bin/_ios_lane_host.py`: `bin/check-ios` runs that on the
[second Mac](#ios-checks-on-a-second-mac)'s `/usr/bin/python3`, macOS's
Python 3.9. `tests/test_check_ios_second_mac.py` runs it on the local
`/usr/bin/python3`, also 3.9 on a Mac but newer on CI's runner, so it parses
it at 3.9 too. The other checks run newer Pythons, on the runner image and the Mac, so an API or
syntax newer than 3.12, such as 3.13's `copy.replace`, would pass them and fail
only in production or for someone on the minimum. In the receiver, deployments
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
nonfunctional changes do not require a deployment. Decide from the complete
difference between current `main` and the last successful production release,
including earlier commits in the push. Do not skip if any undeployed change
affects runtime behavior, dependencies, assets, migrations, configuration, or
operations. When uncertain, deploy. This is an assessment of behavior, not a
file-extension rule, with one exception: a commit that changes only Markdown
outside the [deploy kit](deployment.md#deploy-kit) needs no deployment and no
trailers, as [skipping a deployment](vps-service/README.md#skipping-a-deployment)
describes, because the release holds none of the repository's Markdown.

To skip only the release upload and deployment for any other commit, put these
trailers at the end of the main commit message, after a blank line:

```text
Screenr-Deploy: skip
Screenr-Deploy-Reason: Instructions only; production contains all material changes through <deployed SHA>.
```

Replace the example reason with the actual assessment and deployed revision.
Every line of that final paragraph must be a `Key: value` trailer, such as
`Co-Authored-By:`, so put a reference such as `Refs #12` in an earlier
paragraph. Any other line there can stop Git from reading the paragraph's
trailers, and the run then deploys; `git interpret-trailers --parse` shows
what it reads.
The workflow reads the trailers on the push's final commit, then finds the
newest successful `production` deployment in GitHub. It skips only when every
commit after that deployment, including the final one, changes only Markdown or
carries valid skip trailers. Otherwise it deploys, so a skipped push still
delivers an earlier change whose own deployment was refused or failed. Missing,
duplicate, or conflicting trailers on any of those commits keep deployment
enabled. So does any doubt: an unreadable deployment history, no successful
deployment, a deployed revision outside the pushed history, or an incomplete
checkout. Full CI still runs. Never use `[skip ci]` for this purpose. A manual
**Run workflow** on `main` runs checks, packages, and deploys current main even
if its commit has a skip trailer.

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
([#565](https://github.com/jubishop/screenr/issues/565)). Project skills live
in `.agents/skills/`, and `.claude/skills` links to that folder so any agent
harness finds them.

Run the `analyze-sentry-issue` skill with a Sentry issue URL, a short ID such
as `SCREENR-IOS-2` or `SCREENR-SERVER-1`, or a numeric ID, to diagnose one
error issue from `screenr-ios` or `screenr-server`
([#566](https://github.com/jubishop/screenr/issues/566)). With no reference,
it lists the unresolved error issues in both projects with their GitHub
tracking state and asks which to analyze. It reads the tracking issue's
history, then the Sentry events, the matching errors in the other project by
request ID, and, for a server issue, the production journal over SSH,
read-only, by request ID and time window. It writes sanitized findings, a
Sentry record, a proposed resolution, and closeout steps between
`<!-- analyze-sentry-issue-findings:start -->` and
`<!-- analyze-sentry-issue-findings:end -->` in the tracking issue, creating
one with `create-issue` when none exists, and sets the issue's priority from
the findings. It changes no code and no Sentry status. An issue holding
`<!-- fix-issue-prerequisite: analyze-sentry-issue <numeric-id> -->` from
`github-actions[bot]` makes `fix-issue` run the skill first. The repository is
public, so the findings never hold member IDs, request IDs, what members acted
on, error messages, or journal lines.

The skill finds a tracking issue by its `<!-- sentry-issue:<numeric-id> -->`
marker or a Sentry link in its body, and trusts only issues that the intake's
`github-actions` bot or the owner opened, as the intake does.

Run the `analyze-sentry-feedback` skill with a Sentry feedback URL, the slug
`screenr-ios:<numeric-id>`, or a numeric ID, to diagnose one feedback item
from the iPhone app's [feedback form](../ios/README.md#feedback)
([#567](https://github.com/jubishop/screenr/issues/567)). With no reference,
it lists the unresolved feedback with its GitHub tracking state and asks
which to analyze. It reads the tracking issue's history, then the feedback,
its screenshots and log tails, the reporter's build against fixes shipped
since, the member's Sentry errors near the report, and, for requests that the
log tails show failing, the production journal by request ID. It writes
sanitized findings, a Sentry record, a proposed resolution, and closeout steps
between `<!-- analyze-sentry-feedback-findings:start -->` and
`<!-- analyze-sentry-feedback-findings:end -->` in the tracking issue, which
it finds by the `<!-- sentry-feedback:screenr-ios:<numeric-id> -->` marker or
the feedback link that `bin/sentry-intake` writes, creating one with
`create-issue` when none exists. It sets the issue's priority from the
findings, and puts the owner's choice on a request for something new, or a
report of intended behavior, under the body's `## Open questions` heading,
which labels the issue `decision-needed`. It changes no code and no Sentry
status; the closeout resolves the feedback once the issue's work is done. An
issue holding
`<!-- fix-issue-prerequisite: analyze-sentry-feedback screenr-ios:<numeric-id> -->`
from `github-actions[bot]` makes `fix-issue` run the skill first. The
findings never quote or closely reword what members write, name anyone,
describe screenshots beyond the screen shown, or paste log lines. Unlike
PodHaven's skill, it does not symbolicate MetricKit reports, which the app
sends to Sentry, where its uploaded symbols resolve them, and it reads the log
tails with a small summary of its own rather than PodHaven's log analysis
script, since each of Screenr's tails holds at most 256 KB of fixed messages
and typed fields.

The Sentry helpers in `.agents/scripts/sentry-cli/`, adapted from PodHaven's,
serve both skills; `summarize_log_tails.py` reads feedback's log tails around
the time it was sent, and `summarize_metrickit_diagnostic.py` summarizes the
raw diagnostic that a MetricKit event attaches, with the functions of
Screenr's frames from the build's dSYM in Sentry
([#635](https://github.com/jubishop/screenr/issues/635)). They need the
installed, authenticated `sentry` CLI, `gh`, Xcode's `atos` for those
functions, and for the journal the owner's SSH access. Each Python helper's
`--help` gives its output, and their
[README](../.agents/scripts/sentry-cli/README.md) gives the Bash helpers'.
`tests/test_sentry_cli_helpers.py` runs them against fake `sentry`, `gh`,
`ssh`, and `atos` commands, synthetic log tails, and synthetic MetricKit
diagnostics, and the `static` part of `bin/check-application` runs those tests
and ShellCheck on the Bash helpers.

**Decision — 2026-11-09:** once a tracking issue's work is done, the
closeout resolves its Sentry issue plainly, with `sentry issue resolve`, not
in a commit or the next release as PodHaven does. Settled by the agent that
implemented [#566](https://github.com/jubishop/screenr/issues/566) as routine;
the user may override it.

**Updated — 2026-12-20:** the closeout resolves a `screenr-ios` issue whose
fix ships in the iPhone app in the commit that lands the fix on `main`, with
`close_sentry_issue.sh --commit`, so builds without the fix stop reopening it
([#908](https://github.com/jubishop/screenr/issues/908)). Server issues, and
work that no app build ships, such as a server fix or a stale-build
closeout, stay resolved plainly. Settled by the agent that implemented #908
from Sentry's source, as that issue directed; the user may override it. It
replaces the earlier reason that Screenr's app releases name no commits.

**Why:** any event reopens a plainly resolved issue. An issue resolved in a
commit reopens on no event until a release lists the commit. Then Sentry
records it resolved in that release, as it does at once when a release
already lists the commit, and only an event from that release or a newer one
reopens it. Since [#619](https://github.com/jubishop/screenr/issues/619),
`bin/testflight` lists each app build's commits on its Sentry release, from
1.0.1 (9) on. The server's releases name none, since Sentry creates them from
the events that name them
([#614](https://github.com/jubishop/screenr/issues/614)), so a commit
resolution would hide every server recurrence.

Sentry orders the app's releases by semantic version, not by date: for a
project whose recent releases name a package, as every
`com.artisanalsoftware.Screenr@<version>+<build>` does, it compares major,
minor, patch, and pre-release, then the numeric build. Its semantic-version
sort of `screenr-ios`'s releases puts 1.0.1 (9) above 1.0 (10). From build
10 on, that order is build order, since each App Store update takes the next
one-dot version and each TestFlight version adds a patch to it, as
[App Store updates](#app-store-updates) and step 4 of
[TestFlight releases](#testflight-releases) say. So for a fix that a later
build first lists, every build that contains it can reopen the issue and no
earlier one can. A version that sorted below an earlier build's would hide
regressions from it.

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

**Tradeoff:** an issue whose fixing commit no release lists stays resolved,
as after `bin/testflight --distribute-only` sends a build without listing its
commits, since the next build lists only those after that build's tag
([jubishop/project-starter#148](https://github.com/jubishop/project-starter/issues/148)).
Fixes resolved plainly before this update still reopen from builds that
predate them, and the next analysis closes those as stale builds.
`--commit` refuses a commit before build 10's tag: Sentry lists no earlier
commit but those on 1.0.1 (9), which sorts above 1.0 (10), so resolving in
one would hide regressions from builds that contain the fix.

### Daily Sentry intake

`.github/workflows/sentry-intake.yml` runs `bin/sentry-intake` daily at 14:00
UTC, and on demand with `gh workflow run sentry-intake.yml`, so every
unresolved Sentry item has a tracking issue
([#569](https://github.com/jubishop/screenr/issues/569)). It adapts PodHaven's
`bin/check-sentry-feedback` and `bin/check-sentry-issues` as one Python
script that calls Sentry's REST API directly, so CI installs no Sentry CLI.
It reads Sentry with the read-only `SENTRY_AUTH_TOKEN` secret of the `sentry`
environment, which accepts only `main`, so a workflow run from any other
branch can't read it; its own environment keeps the daily runs out of
`production`'s deployment history
([#603](https://github.com/jubishop/screenr/issues/603)). The job needs only
`contents: read` and `issues: write`.

It reads the unresolved feedback in `screenr-ios` and the unresolved error
issues, `is:unresolved !issue.category:feedback` as the skills list them, in
`screenr-ios` and `screenr-server`, with activity in the last 90 days. It
reads every page of all three lists before it writes anything, and fails on
any Sentry error or unexpected response, so it never acts on a partial list.
An archived error is not unresolved, so one accepted as expected behavior
stays out. For each item it finds the tracking issues with the skills'
[`find_tracking_issues.py`](../.agents/scripts/sentry-cli/README.md#tracking-issues),
which trusts only issues that the intake's `github-actions` bot or the owner
opened:

- **New feedback:** `Triage Sentry feedback <short ID>`, with the contents
  that the
  [feedback decision](ios-app.md#public-repository-with-feedback-issues-that-link-to-sentry--2026-10-13)
  sets. Feedback never recurs: its issue, open or closed, stays its record.
- **New error:** `Triage Sentry issue <short ID>`, whose body holds only the
  `<!-- sentry-issue:<numeric-id> -->` marker, the short ID linked to Sentry,
  and a note that event details stay in Sentry, as in PodHaven.
- **Recurring error:** when every trusted issue that tracked an unresolved
  error is closed, `Triage recurrence of Sentry issue <short ID>`, which also
  names the earlier issues. It never reopens them.
- **Labels:** a new issue gets `investigation`, `area: ios` or
  `area: server` by project, `sentry-feedback` or `sentry-issue`, and `p2`.
  An issue that already tracks the item gains a missing `sentry-feedback` or
  `sentry-issue` label and keeps its priority, which the analysis sets.
- **Instructions:** a new issue, and an open tracking issue without the
  skill's findings block, gets one comment with a
  `<!-- snissue:<numeric-id> -->` or
  `<!-- sfeedback:screenr-ios:<numeric-id> -->` marker, the
  `fix-issue-prerequisite` marker for
  `analyze-sentry-issue <numeric-id>` or
  `analyze-sentry-feedback screenr-ios:<numeric-id>`, and how to run
  `bin/snissue` or `bin/snfeedback` for the item. The first marker keeps a
  rerun from adding it twice, and only a copy from the bot or the owner
  counts. An analyzed issue gets none, including an older error issue whose
  `## Sentry closeout` predates the marker. Neither does a closed issue,
  although PodHaven comments on a closed feedback issue.

A rerun files nothing and adds nothing for items already tracked. A run that
fails partway keeps what it wrote, and the next run adds the comment that a
filed issue is missing. `bin/sentry-intake --dry-run` reads the same lists,
issues, and comments, prints what it would file, label, and comment on, and
writes nothing to GitHub. Locally it needs an authenticated `gh` and a
`SENTRY_AUTH_TOKEN`, such as `sentry auth token` prints.
`tests/test_sentry_intake.py` runs it against fake Sentry and GitHub
boundaries: both kinds of issue and their comments, recurrence, labels,
trust, reruns, partial lists, and that no member or error text reaches
GitHub or the log.

### Sentry triage commands

Run `bin/snissue` to pick an unresolved error issue from `screenr-ios` or
`screenr-server`, or `bin/snfeedback` to pick unresolved feedback from
`screenr-ios`, and analyze it
([#568](https://github.com/jubishop/screenr/issues/568)). Both list the
newest items first, with activity within the last 90 days, Sentry's
retention, and use `fzf` when installed and a numbered prompt otherwise. They
are fish scripts, adapted from PodHaven's, so they need fish. Listing needs
the authenticated `sentry` and `gh` commands, `jq`, and Python; analysis
needs Claude Code (`claude`).

`bin/snissue` shows each issue's short ID, numeric ID, title, level, event
and user counts, and the state of the GitHub issue that tracks it. A Sentry
issue URL, a short ID such as `SCREENR-IOS-2` or `SCREENR-SERVER-1`, or a
numeric ID skips the picker. The pick, or the reference, runs
`claude --dangerously-skip-permissions "/analyze-sentry-issue <reference>"`
from the checkout root. `bin/snfeedback` shows each item's short ID, slug,
message, contact, and tracking state, and runs
`/analyze-sentry-feedback screenr-ios:<numeric-id>` the same way. The
contact is Sentry's contact email, which the app's
[feedback form](../ios/README.md#feedback) never sends, so it reads
`no contact`. A feedback URL, the slug `screenr-ios:<numeric-id>`, or a
numeric ID skips its picker. When nothing is unresolved, each says so and
exits. With `--list`, each prints its rows and exits, for the analysis skills
to offer: without colors, `fzf`, or `claude`, with full issue references such
as `jubishop/screenr#42`, and without the contact.

A tracking state is `#n intake`, `#n analyzed` once the issue holds the
skill's complete findings block, `#n closed`, or `untracked`. Titles and
messages appear only in the terminal: the commands write no file and nothing
to GitHub. Each fails rather than show a partial list, when a Sentry list
says it has more than 1,000 rows or a Sentry or GitHub response cannot be
read.

Unlike PodHaven's commands, which match tracking issues with their own `jq`,
these run the skills' [`find_tracking_issues.py`](../.agents/scripts/sentry-cli/README.md#tracking-issues)
with `--states`. That keeps one implementation of the markers, the Sentry
links, the findings block, and the rule that trusts only issues the intake's
`github-actions` bot or the owner opened, so the pickers, the skills, and the
intake agree. The rest, from reference parsing to the launch, follows
PodHaven's, so fixes can move between the two.

`tests/test_snissue.py` and `tests/test_snfeedback.py`, ported from
PodHaven's, run the commands with fake `sentry`, `gh`, `fzf`, and `claude`:
reference parsing, listing and matching, the list mode, the numbered
prompt, and the launch. The `static` part of `bin/check-application` checks the syntax of
every fish script in `bin/` and runs those tests, and CI installs fish for
them, as [CI dependency sources](#ci-dependency-sources) describes.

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
