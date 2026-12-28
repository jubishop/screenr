---
name: browser-test-waits
description: Browser tests must wait for a write's saved element, not its text or draft, before another page that must show the write loads.
type: reference
---

# Waiting for writes in browser tests

The browser suite went with the web app
([decision](../../docs/product-brief.md#iphone-only-without-a-web-app--2026-12-27)).
[Process test waits](../process-test-waits.md) covers the tests that remain.

After a browser test submits a write, wait for its saved element, such as the
new comment's `[data-comment-id]`, before another member loads a page that
must show the write.

**Why:** Two behaviors turn a missed wait into a timeout:

- A text match such as `getByText(body)` also finds the draft in the
  composer. React keeps a controlled textarea's default value equal to its
  value, which gives the textarea a text node that Playwright's text match
  reads. The draft stays until the save responds, so the check passes before
  the save finishes.
- A feed or conversation page that loads before another member's write holds
  that write behind New activity. Actions such as `getAttribute` and `click`
  have no timeout of their own in this suite, so a lookup of the held comment
  waits until Playwright's 90-second test timeout, which then reports the
  test timeout rather than the missing comment.

**Evidence:** On 2026-11-01 the invited-friends journey timed out at line
151, waiting for Cam's comment on Alice's page, in a full browser run on a
loaded Mac ([#410](https://github.com/jubishop/screenr/issues/410)). The test
posted the comment and loaded Ben's and Alice's pages without waiting for the
save. Run alone at load averages from 71 to 157 on 18 cores, Cam's save
finished 47 to 66 ms before Alice's page request in 6 runs. Holding the save
for 1.5 seconds reproduced the timeout, with Alice's page showing New activity
(1). The journey now waits for the saved comment, and passed with the same
hold. Load itself did not slow the journey much: it took 17 to 23 seconds in
14 separate runs at load averages from 18 to 316, about 12 of them in four
`expect` waits for the three-second poll.

**How to apply:** Assert the saved element with `expect(...).toBeVisible()`,
as `tests/browser/invited-friends.spec.ts` does after each post, before
another page loads and expects the write. Waiting on a later poll with
`expect` is fine: it retries within the suite's `expect` timeout, which only
ends a hang. Don't pass a shorter `timeout` to such a wait. A 10-second bound
once ran out on a loaded Mac before a reader's poll showed another member's
deletion ([#626](https://github.com/jubishop/screenr/issues/626),
[process test waits](../process-test-waits.md)).

## Slow polls and journeys

On 2026-11-09, at load averages of 200 to 585, a reader's page in
`tests/browser/standalone-comments.spec.ts` had not shown another member's
deletion within the suite's 10-second `expect` timeout
([#626](https://github.com/jubishop/screenr/issues/626)). An open page learns
of such a change only through its 3-second poll, which skips while a read is
pending. Holding each of the reader's screen reads for 8 seconds after
fetching it reproduced the failure. Stretching the poll past any test's
length showed 23 more tests in 18 browser spec files that waited on it under
the same bound.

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

**How to apply:**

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
  [application check slot](../../docs/development-workflow.md#application-check-slots)
  allows ([#831](https://github.com/jubishop/screenr/issues/831)). A larger
  limit, sized from the slow stretch's pace as the reactions journey's 300
  seconds are, covers only that journey and delays the report of a real hang.
