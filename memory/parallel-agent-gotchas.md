---
name: parallel-agent-gotchas
description: Validated pitfalls when several coding agents work on Screenr at once on the owner's Mac, especially concurrent iOS checks, hooks, shared processes, CI, and merging.
type: reference
---

# Parallel agent gotchas

These come from the 2026-10-13 and 2026-10-14 orchestration of the native
iPhone app ([#206](https://github.com/jubishop/screenr/issues/206)), when up
to 12 agents worked in separate worktrees on the owner's Mac.

## Limit concurrent iOS checks

`bin/check-ios` limits itself: each run waits for one of the Mac-wide
validation slots that Screenr shares with the other iOS apps, or runs on the
second Mac when one of its lanes is free, and says that it is waiting. Run it
directly. [iOS checks before a push](../docs/development-workflow.md#ios-checks-before-a-push)
says what overloaded runs did to accessibility audits and what to change if
audits time out again.

Where `xcodebuild` is a build-slot wrapper, a check also takes one Mac build
slot after its format check and holds it to the end. In an unattended run,
the wrapper's "waiting for one of ... build slots" lines mean the check is
queued, not hung; no step's time limit counts that wait.

Load is not the only cause of audit timeouts: the order of the checks and
where a screen is scrolled decide them too
([#571](https://github.com/jubishop/screenr/issues/571),
[#630](https://github.com/jubishop/screenr/issues/630),
[#668](https://github.com/jubishop/screenr/issues/668)).
[Add a feature screen](../ios/README.md#add-a-feature-screen) says how to
audit a screen so that neither does. When an audit still times out:

- Check that Simulator's `testmanagerd`, and shut the Simulator down if it is
  still busy, rather than rerunning beside it. On 2026-11-09 one kept using
  about 450% CPU after its test ended, and the load average passed 200.
- `sample` on the spinning `testmanagerd` showed each stuck contrast audit
  thread in AccessibilityAudit's
  `-[AXAuditContrastDetectionManager _topColorsForImageData:optimized:]`,
  counting colors through a hash table.
- When a change makes a fixed layout hang, move the element a few points
  instead of skipping the check.

## Hooks start in the primary checkout

`core.hooksPath` points at the primary checkout's `bin/hooks`, so Git runs
that checkout's hook files for every worktree, and each hook then runs the
worktree's own code
([hook location](../docs/development-workflow.md#ios-checks-before-a-push)).

Fast-forward the primary checkout to `main` before relying on a new kind of
hook, which Git looks for only in `core.hooksPath`. To try a hook change,
push from a scratch repository with its own hooks, as
`tests/test_pre_push.py` does. Never repoint `core.hooksPath` from a
worktree: worktrees share the clone's configuration, so it would change the
hooks of every agent's pushes.

## Shared processes and files

- **Project Starter syncs:** before a Starter release or fleet sync, find
  other sessions with `ListAgents`, message them, and wait for their syncs to
  finish, so two syncs never touch the same adopters at once.
- **Process kills:** never use broad kills such as `pkill -f xcodebuild` or
  `killall Simulator`. One did, and it killed other agents' test runs. Stop
  `bin/check-ios` itself, by its PID, rather than `xcodebuild`.
- **Simulators:** each check clones its own Simulator from a shared
  `ios-app-template` one and deletes the clone, so never delete either by
  hand.
- **Package cache:** every checkout's `bin/ios-packages` shares the resolved
  Swift packages in `~/Library/Caches/screenr-ios-packages`, under locks
  ([package cache](../ios/README.md#package-cache),
  [#381](https://github.com/jubishop/screenr/issues/381)). Never delete it
  by hand: a command over its size bound deletes it once nothing uses it.
  Run hand-run `xcodebuild` and `swift` commands through `bin/ios-packages`.
- **Scratch files:** keep scratch files in the agent's own worktree.
  Agents that shared an orchestrator scratch directory overwrote each other's
  `pr-body.md`.
- **Test databases:** each checkout derives its own test databases
  ([#345](https://github.com/jubishop/screenr/issues/345)). Leave
  `TEST_DATABASE_URL` unset: one shared between agents' checkouts makes their
  test files reset each other's tables. On 2026-10-31 that caused a
  `deadlock detected` failure in `tests/app/catalog.test.ts`.
- **Lock table:** every checkout's test databases also share the server's
  lock table. On 2026-11-01, at PostgreSQL's default
  `max_locks_per_transaction` of 64, a one-off statement that tried to create
  3,000 tables in one transaction filled it, and test resets running at the
  same moment failed with `out of shared memory`. Run an experiment that locks
  thousands of objects at once on a throwaway server, not the shared one.
  [Local setup](../docs/running-screenr.md#local-setup) now sets the server
  to 256 ([lock table decision](../docs/development-workflow.md#local-postgresql-lock-table),
  [#480](https://github.com/jubishop/screenr/issues/480)).

## CI and merging

Remote CI is the Linux split workflow in `.github/workflows/check.yml`:
`static`, `app`, and `release`, with the `check` job as their one result. A
normal run takes a few minutes, well under the 10-minute limit
([CI jobs](../docs/development-workflow.md#ci-jobs)). There is no iOS CI
([decision](../docs/ios-app.md#local-ios-checks-instead-of-ios-ci--2026-10-14)).

A repository ruleset on `main` blocks merging a pull request until `check`
passes; the branch need not be up to date
([ruleset](../docs/development-workflow.md#required-check-on-main--2026-11-01)).
`check` reports for every pull request, a Markdown-only one included. The
owner's account bypasses the ruleset so that text and checked development
code can still be pushed directly. Never merge past it with
`gh pr merge --admin` or the web page's bypass option: wait for `check`, or
fix what failed.

iOS pull requests merged without updating their branches leave a combined
tree that no check saw, even when their files don't overlap. After merging
several that way, run one `bin/check-ios` on `main` in a detached worktree and
fix any failure at once.

When `@dependabot rebase` stalls, `gh pr update-branch <pr> --rebase`
restarts the pull request's CI.

## Allowing notifications in a Simulator

`simctl privacy` has no notifications service, so allow them in a fresh
Simulator at Springboard's prompt, as `allowNotifications()` in
`ios/ScreenrUITests/PushQueries.swift` does. On 2026-11-05, beside another
Simulator running UI tests at load averages of 40 to 190, the prompt came 3
to 33 seconds after the bell in 8 runs, and later than 30 seconds, but within
77, in 2 more, so a single short query may find no alert yet.

On 2026-12-27, in two `bin/check-ios` runs whose parallel tests started a new
Simulator clone with `PushTests`, the prompt came 177 and 182 seconds after
the bell, at load averages near 300 and 30. In the first, `simctl push` hung
in the same minutes. The helper then waited 120 seconds, and the unanswered
prompt failed every later test on the clone
([#1115](https://github.com/jubishop/screenr/issues/1115)). The prompt
belongs to SpringBoard, so it outlives relaunches and even the app's removal,
and no app under it becomes active. Once iOS has the request, the prompt
still comes after the app that asked is gone.

So `allowNotifications()` waits 8 minutes, which ends only a hang, and then
fails its test by naming the prompt. Every later launch first answers a
prompt that came late, as `answerLatePrompt()` does. iOS ignores a tap on the
prompt while it fades in, so both tap again if it stays.

On 2026-12-29, iOS never reported the permission to an app that otherwise ran
well, and the test waited 10 minutes
([#1146](https://github.com/jubishop/screenr/issues/1146)). iOS's log was
gone, but a stopped `usernotificationsd` looks the same: the app launches, asks,
and gets no answer, and neither does the next launch. An answer came 2 seconds
after the service was killed, since launchd starts it again. So a launch with
iOS's own push side waits a minute for the report, then restarts the service
and launches again, as `awaitPermission(log:)` does. On a Simulator that just
started, the first report took 22 seconds, and later ones 1.

To hold a prompt back, stop the Simulator's `usernotificationsd` with
`kill -STOP` once the app has read the permission, and later send
`kill -CONT`. `xcrun simctl spawn <udid> launchctl list` gives its process
ID. Held for 185 seconds this way, the prompt failed all 7 tests of a run with
the 120-second wait.

[Push content](../ios/README.md#push-content) says what runs the notification
extension in a Simulator.
