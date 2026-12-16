---
name: process-test-waits
description: Tests that start a process wait for its own ready line or exit, browser expects wait for a page's poll, a browser journey that times out on a starved Mac is traced to its page loads, and application tests wait for the database and their own work, and the iPhone app's Swift tests set time limits, with a bound only a hang reaches, and check production deadlines, delays, and fresh timestamps without timing them, because test-database setup, checkpoints, and load from parallel checks stalled them for many seconds.
type: reference
---

# Waiting for processes in tests

When a test starts a process, such as the browser harness, wait for a signal
from the process: a line on its output that says it is ready, or its exit.
Bound the wait only to end a hang, with a few minutes. Never poll against a
deadline sized for an idle machine. The same holds for a wait on the
database, its connection pool, or work in the test's own process, such as a
printed line or a request to its own server.

**Why:** A process that set up a test database stalled for many seconds in
parallel agent runs. `prepareTestDatabase` in `scripts/checkout.ts` dropped
removed checkouts' databases, and each `DROP DATABASE` forces a PostgreSQL
checkpoint and waits for it. Until
[#447](https://github.com/jubishop/screenr/issues/447) it dropped them while
holding a machine-wide lock, so every other checkout's start waited as well.
After it, the setup that claimed them still waited for them, until
[#462](https://github.com/jubishop/screenr/issues/462) left the drops to a
detached process. On 2026-11-01 the PostgreSQL log recorded 658
forced checkpoints. Of these, 69 took over 2 seconds, and the longest took 18
seconds. Two of them, of 16.9 and 10.5 seconds, came in the four minutes
before the browser-build test's harness was reported silent for over 10
seconds ([#427](https://github.com/jubishop/screenr/issues/427)). Load average
alone did not explain the stall. At load averages from 298 to 358, the
harness finished each of 16 runs within 1.7 seconds.

Load alone can still stretch a short process tenfold. On 2026-11-09, while
`bin/check` ran in the same checkout, a deploy harness case that takes half a
second idle ran past its 5-second bound
([#552](https://github.com/jubishop/screenr/issues/552)). Holding each `sh`
start for 6 seconds reproduced the error; the case passes that way under the
shared Python bound below. The same day, a nested Playwright run in
`tests/app/browser-script-guard.test.ts` that took 1.25 seconds at a load
average near 80 ran past its 20-second bound at one near 100
([#615](https://github.com/jubishop/screenr/issues/615)). At a load average
of 130 to 170, a cold title page's third catalog request reached the fake
TMDB server only after the server had answered one of the others 100 ms
after it arrived, so a test that counted open requests saw 2 of 3
([#624](https://github.com/jubishop/screenr/issues/624)). That evening, at
load averages of 200 to 585, a reader's page in
`tests/browser/standalone-comments.spec.ts` had not shown another member's
deletion within the suite's 10-second `expect` timeout
([#626](https://github.com/jubishop/screenr/issues/626)). An open page learns
of such a change only through its 3-second poll, which skips while a read is
pending. Holding each of the reader's screen reads for 8 seconds after
fetching it reproduced the failure. Stretching the poll past any test's
length showed 23 more tests in 18 browser spec files that waited on it under
the same bound.

A Swift Testing time limit is a wait too. On 2026-12-03, at a load average
near 570, ScreenrKit's tests that take milliseconds idle took a median of 77
seconds, and 290 failed their suites' one-minute limits
([#721](https://github.com/jubishop/screenr/issues/721)). The run then hung,
since Swift Testing waits for a test its limit cancels to end: two tests'
waits on a fake returned when cancelled, and each test then sent a request
into a gate it would open only later. Stopping the test process for 62
seconds reproduced the hang. Once those waits threw `CancellationError` and
the limits were five minutes, all 821 tests passed with the same stop.

A browser test's own timeout bounds its whole journey, and page loads slow
the most on a CPU-starved Mac. On 2026-12-13, in a full browser run at load
averages of 140 to 303, the reactions journey in
`tests/browser/reactions.spec.ts`, about 7 seconds idle, ran out of its 90
seconds after 143 of its 214 steps
([#826](https://github.com/jubishop/screenr/issues/826)). Its page loads
took 11 to 14 seconds each, against about 0.1 idle, half of it waiting for
the server's HTML, and a click after one took up to 9.4. At that pace the
whole journey takes about 250 seconds. Load average alone predicts none of
this: the journey took 6.7 to 7.0 seconds at load averages of 247 to 272
that Simulator boots caused. Stopping its browser, server, and test runner
for 97% of every second stretched it to 78 to 102 seconds, and one such run
ran out of the old 90 seconds at its last step. At 98.5% it took 2.1 and 2.3
minutes, within the 300 seconds it now has.

**Evidence:** Dropping an empty database at 17:10 PST waited 6.0 seconds for
a checkpoint that synced 73,941 files. Holding each harness start for 11
seconds reproduced #427's failure, with its empty logs. Holding only the
failed build's start for 6 seconds made the old test report a failed build
that kept serving. The test now waits for the harness's `Browser fixture:`
line and the fake Next's ready line, then fetches `/login` once. It passed
with every start held for 20 seconds, in 25 separate runs at load averages
from 28 to 411, and in 18 runs six at a time at load averages from 5 to 7.

The application tests' waits on the database and their own work used bounds
of 1 to 10 seconds until
[#637](https://github.com/jubishop/screenr/issues/637). On 2026-11-09,
holding what each waited for just past its bound, for 2 to 12 seconds,
failed it in all 12 cases tried: statements such as a leftover query, the
unread count, or a migration run's first one; a broken connection's error
event; the pool's `remove` event; and replies from the test's own servers.
Each passes under the shared bound below with the same hold.

A check that times production work, not a wait, breaks the same way. Until
[#646](https://github.com/jubishop/screenr/issues/646), four application
tests required a title list or a locked write to return within 4 to 9.5
seconds, and three required a timestamp the work had just written to be less
than 10 seconds or a minute old. On 2026-11-10, holding database statements,
fake catalog replies, or a read of the result for 3 to 61 seconds failed all
seven. With the same holds, each passes the checks below, and each still fails
when its deadline grows or its timestamp is left stale. Until
[#652](https://github.com/jubishop/screenr/issues/652), eight more required a
backoff, lease, expiry, or timestamp to fall in a window around the time
after the work. On 2026-12-13, holding the read of the result for 5 or 65
seconds failed seven of them; the eighth's window outlasted a test's timeout.
Held 5 or 65 seconds both before and after the work, all eight pass the checks
below, and each fails when its delay or timestamp is off by 1 second to 1
minute.

The iOS check tests in Python waited 5 to 60 seconds for a fake step to start
or end or for a push's outcome, and required fake `bin/check-ios` runs that a
limit stopped to end within 30 or 40 seconds, until
[#663](https://github.com/jubishop/screenr/issues/663). On
2026-12-13, at load averages from 60 to 129, two second-Mac tests failed at
the 30-second wait. Holding each simulated Xcode tool's start for 5 seconds
failed 20 of the 74 tests in `tests/test_check_ios.py` and
`tests/test_check_ios_second_mac.py`, each at such a bound. With the same
hold, all 74 pass the checks below.

**How to apply:**

- Have the process, or the fake it starts, print a line when it is ready.
  Wait for that line or the exit, whichever comes first, as
  `tests/app/browser-build.test.ts` does.
- Give a failure that must come promptly its own signal. The test reports a
  failed build that keeps serving as soon as the harness announces its
  fixture, not after a deadline.
- A nested test runner's per-test timeout is a wait too. Size it to end a
  hang, and check promptness by asserting that no test timed out, as
  `tests/app/browser-script-guard.test.ts` does.
- In the iPhone app's Swift tests, pass `.hang` from
  `ios/ScreenrKit/Tests/ScreenrKitTests/Support/TestWaits.swift` to every
  `.timeLimit`, and `TestWaits.hang` to a `Task.sleep` that bounds a wait.
  `tests/test_ios_test_waits.py` refuses any other. Build a ScreenrKit
  fake's wait, such as `waitForRequests`, on `Mutex.wait` from the same file,
  which throws `CancellationError` once the test is cancelled, so a test whose
  limit fires stops there; that check refuses any other continuation but a
  fake's held reply. Open the fake's gate or release its hold in a `defer`.
- A browser `expect` is a wait too. `playwright.config.ts` sets its timeout
  to 60 seconds, which ends only a hang. The deletion test passes under it
  with its reader's reads held as above. Don't give an `expect` a shorter
  `timeout` when what it waits for depends on the machine's speed, such as
  another page's poll.
- A browser test's own timeout bounds its whole journey. When one runs out
  on a loaded Mac, compare its trace's page loads, and the steps after them,
  with an idle run's before blaming a step. When page loads slowed the whole
  journey, the CPU was starved, and the lasting fix is fewer parallel checks,
  as the
  [application check slot](../docs/development-workflow.md#application-check-slots)
  allows ([#831](https://github.com/jubishop/screenr/issues/831)). A larger
  limit, sized from the slow stretch's pace as the reactions journey's 300
  seconds are, covers only that journey and delays the report of a real hang.
- To show that requests run together, have the fake server hold every reply
  until all of them are open at once, rather than counting overlap against
  reply delays. Turn off client timeouts that would drop a held request, and
  bound the hold only to end a hang, as the cold title page test in
  `tests/app/catalog.test.ts` does.
- Wait for the `close` event, not `exit`, before you assert on a process's
  output. `exit` can come before the output streams end.
- In the Python tests, pass `HANG_SECONDS` from `tests/_process_waits.py` as
  the `timeout` of every process wait, such as `subprocess.run` or
  `communicate`, and as every poll's deadline, a fake's too, which gets the
  name in a line before its text, as the fakes in `tests/test_check_ios.py`
  do. Fail a poll at once when the process it waits on exits first, as
  `wait_until()` there does. To show a limit stopped a run, check the run's own
  line, such as "did not finish within 0.5 seconds, so bin/check-ios stopped
  it", and that its processes ended, not how long it took.
  `tests/test_process_waits.py` refuses any other timeout, any elapsed time,
  and any other deadline unless its `DELIBERATE` set lists it.
- In the application tests, pass `hang` from `tests/app/process-waits.ts`,
  the same 180 seconds in milliseconds, as the `timeout` of every process
  call, such as `execFile` or `spawnSync`, and bound every other wait on a
  process with it, such as a deadline for its output or a request to its
  server. `tests/app/process-waits.test.ts` refuses any other `timeout` on a
  process call. End a bound's timer once its race settles, as the worker stop
  test in `tests/app/email.test.ts` does: a pending timer of that length held
  the file open for three minutes after its tests passed. Keep a bound tight
  only when the test checks it on purpose, and say why beside it. List such a
  bound in that check's `deliberate` set, as the 1-second bound on the
  stalled health check in `tests/app/operations.test.ts` and the 2-second
  bound on a stopping worker in `tests/app/email.test.ts` are.
- Bound the application tests' waits on the database and their own work
  with `hang` too: a poll of the pool or of printed lines, as `idle()` in
  `tests/app/social-fixture.ts` and `until()` in
  `tests/app/failure-fixture.ts` do, a timer raced against work, a
  `node:test` `timeout`, and a request's timeout, such as
  `request.setTimeout`, `AbortSignal.timeout`, or Playwright's request
  context. `tests/app/process-waits.test.ts` refuses any other bound on a
  timer raced in `Promise.race`, the `timeout` of `test()`, `t.test()`, or a
  hook, and those three request timeouts. It can't tell a poll's deadline
  from a timestamp, and it doesn't read a request's own options, such as
  `http.get`'s `timeout`, so give those `hang` by hand.
- `npm test` and `test:coverage` give each application test and hook
  `testTimeout` from `tests/app/process-waits.ts`, 30 seconds above `hang`,
  so a wait with no bound still fails its test by name, and
  `tests/app/exit-guard.ts` ends a file that its tests leave open
  ([#647](https://github.com/jubishop/screenr/issues/647),
  [hung tests and open files](../docs/testing.md#hung-tests-and-open-files)).
  Still bound each wait with `hang`: its failure says what hung, where the
  timeout says only which test did.
- A wait that a hook repeats before every test would wait out `hang` again
  for each remaining test once what it waits for hangs, such as a client a
  test never released. After one such wait fails, or a test times out while
  what it waits for is busy, fail the later ones at once while the hang
  lasts, as `idle()` does, and skip a final wait on it, as `useDatabase()`
  skips `db.end()`, so one hang costs its file one bound, not one per test.
- Don't time a production deadline. Show what it cut off, or read the limit
  it sets. `catalogClock()` in `tests/app/catalog-clock.ts` runs the refresh
  budget and request timeouts of a title list or title page on a clock that
  only the test advances, and the shared write lock test in
  `tests/app/invitations.test.ts` reads the `lock_timeout` its transaction
  sets. Polls under that clock keep their own time, since `Date.now` reads it.
  The database's `now()` runs on past that clock, so expire a cache entry
  that code checks against `Date.now`, such as cached viewing options, before
  the clock began, as at the epoch. Moving the clock times out every request
  whose timeout has passed, so move it only once each request the test
  expects answered has stored its answer or was never sent
  ([#851](https://github.com/jubishop/screenr/issues/851)). Start it in the
  `beforeEach` of every application test file whose process reads a fake
  catalog, as `tests/app/title-viewing.test.ts` does. On 2026-12-15, holding
  each fake catalog reply for 10 seconds failed 80 tests in 8 files that
  didn't ([#855](https://github.com/jubishop/screenr/issues/855)). It can't
  reach a child process, such as the review seed command's. When the test
  checks none of the child's deadlines, load the module that
  `hangRequestTimeouts` in `tests/app/catalog-clock.ts` names into the child
  with `--import`, directly or through `NODE_OPTIONS`, which gives each
  request timeout there `hang`. The
  same hold failed the two tests that read a fake catalog from a child, at 8
  seconds, until they did
  ([#881](https://github.com/jubishop/screenr/issues/881)).
- When a test lets a production time limit stop a fake and checks what the
  fake printed or recorded first, such as its process ID, start the limit's
  clock only once the fake has done so, and keep the limit from stopping any
  other call that runs under it.
  On 2026-11-27, during `bin/check --full`, a 3-second `bin/check-ios` limit
  that counted a fake's start stopped it before it printed
  ([#694](https://github.com/jubishop/screenr/issues/694)). The hung step,
  tool call, and push tests in `tests/test_check_ios.py` now hold the check's
  limits until the hung fake writes its process IDs, and a tool call's until
  the file names that call's process
  ([#704](https://github.com/jubishop/screenr/issues/704)). They hold each
  hung fake past the limit before it starts, so a clock that counts the start
  fails them every time.
- Don't require a timestamp to be recent. Read `databaseTime()` from
  `tests/app/social-fixture.ts` before the work, and check that the work's
  timestamp is no earlier, as `tests/app/availability.test.ts` and
  `tests/app/push-devices.test.ts` do. Check a delay the work sets, such as a
  backoff or a lease, as lying between that read and `now()` at the check,
  each plus the delay, as the backoff tests in `tests/app/email.test.ts` do,
  and a JavaScript timestamp against `Date.now()` read before and after the
  work, as the Sentry envelope test in `tests/app/sentry-reports.test.ts`
  does. To show that a pass skips a job during its wait, lengthen the stored
  wait first rather than racing it.
- To show that one operation doesn't wait for another, hold what it would
  wait for, such as the write lock or a provider's reply, until the race ends,
  and race the operation against `hang`. One that wrongly waited would not
  finish before the release, as `whileLocked()` in
  `tests/app/invitations.test.ts` shows. Stop what a helper starts, such as a
  worker loop, in a `finally`, so a failed wait still lets its file finish.
