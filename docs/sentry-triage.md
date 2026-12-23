---
status: current
---

# Sentry triage in Screenr

Screenr's own knowledge for the ios-app bundle's `analyze-sentry-issue` and
`analyze-sentry-feedback` skills, which read this page beside their own steps.
Load only the sections relevant to the item being diagnosed. The
[intake and helpers](../.agents/scripts/sentry-cli/README.md) are the
bundle's, except the two Screenr keeps beside them: `summarize_log_tails.py`
and `fetch_server_journal.py`.

`screenr-ios` is the iPhone app, and `screenr-server` the web and worker
services. The app writes `screenshot-<n>.jpg` files and log tails to its
[feedback](../ios/README.md#feedback), and the owner's home instructions name
the production host.

## Builds and known fixes

- **App:** each event names its build as the release
  `com.artisanalsoftware.Screenr@<version>+<build>`, with the build as its
  dist. Build `<build>` of version `<version>` is the commit tagged
  `ios-v<version>b<build>`, such as `ios-v1.0b4`
  ([TestFlight releases](development-workflow.md#testflight-releases)).
  Builds after 1.0 (10) also carry that commit in their `git-commit-hash`
  tag.
- **Server:** each event's release is the full Git revision the sending
  release was built from. Events sent before
  [issue #614](https://github.com/jubishop/screenr/issues/614) shipped name
  none: releases live on the host as `/opt/screenr/releases/<revision>`, and
  `readlink /opt/screenr/current` names the active one. For an event older
  than the kept releases, read the `deploy` job logs of the `check` runs on
  `main` before it: the job also succeeds when it skips a deployment.

## Request IDs across the app and the server

The app sends a `Screenr-Request-Id` with every API call, and the server
answers with the same ID, or its own when the app's is malformed. The ID
appears as:

- the `request_id` tag of an app error captured with its request, and of the
  app's `http` breadcrumbs and `http.client` transactions;
- the `request_id` tag of a `screenr-server` event, and `requestId` in its
  failure context;
- `requestId` in the server's journal line for that failure.

Pass `--tag request_id` to `search_related_errors.py`, and search both
projects for a request's errors with `--query 'request_id:<id>'` over a
window around the event. For feedback, also search for the log tails' failed
calls, with `--query 'request_id:[<id>,<id>]'`, since the search near a
submission finds only the member's own errors. The [iPhone app's Sentry
settings](../ios/README.md#sentry) and the [server's failure
reports](deployment.md#failure-reports-in-sentry) describe what each side
sends. Distribute `request_id`, and for a server issue `event`, with
`--tag` when it could tell occurrences apart, and search earlier tracking
issues by the server's `event` too.

A crash comes with no reason, by design, since the reason could hold member
content. Work from its type, signal, stacks, and breadcrumbs.

App events carry the Sentry user only while a member is signed in, as an
opaque Screenr user ID; the `user` tag then counts members, and signed-out
events have none. To see what else one member's app reported near the event,
search errors with `--query 'user.id:<id>'`, and the app's Sentry logs, which
hold warnings and above from Release builds:

```bash
sentry explore artisanal-software/screenr-ios --dataset logs \
  --field timestamp --field severity --field message --field request_id \
  --query 'user.id:<id>' --period '<start>Z..<end>Z' --limit 100 --json
```

Start with 10 minutes on either side of the event and widen to 30 when that
is too sparse. A result far from the event time means correlation failed.
Report the correlation key, period, and relevant timeline in Pacific Time.

## Log tails

Feedback attaches a log tail for each process that has logged, such as
`app.ndjson` and `notifications.ndjson`. Summarize them around the submission
time:

```bash
python3 -I .agents/scripts/sentry-cli/summarize_log_tails.py \
  --at <submission-time> <dir>/bundle/attachments/*.ndjson
```

The app logs `Sending feedback` as it gathers the tails; when that line is
missing or far from the submission, or a tail ends long before it, say so and
weigh the timeline less. Tails keep info and above, up to 256 KB each, so
successful polls, logged at debug, never appear, and a busy session may have
lost the problem's start; widen a sparse window with `--before 30`.
[Logging](../ios/README.md#logging) describes the lines.

## Server journal

For a `screenr-server` issue, and for feedback whose log tails show calls
that got a 5xx answer or none, read the journal around each representative
event or call. A 4xx answer is the server's designed response, which the
journal doesn't record as a failure; trace it in the route's code instead.
The journal keeps every failure line, while Sentry gets each kind of failure
at most once an hour; a report with `folded` in its failure context counts
the failures folded since the kind's last report, and its time is when that
hour ended.

```bash
python3 -I .agents/scripts/sentry-cli/fetch_server_journal.py \
  --host root@YOUR_SSH_HOST --since <start>Z --until <end>Z \
  --request-id <id> --out <dir>/journal-<event-id>.txt
```

Use a window of 10 minutes on either side of the event, or the whole hour
before a folded report. Read the output file for the lines around a failure,
such as Next's `⨯` line or Better Auth's own line. The
[failure logs](deployment.md#failure-logs) describe each event and its
fields. When the helper says the window has lost a unit's earlier lines,
report that its journal no longer reaches the event, not that no failures
happened.

Add a line to the feedback's Sentry record, `- **Server failures:**`, with
the journal's `event` names and counts near the report, "None", or why the
journal was not read.

## MetricKit diagnostics

Builds that contain
[#631](https://github.com/jubishop/screenr/issues/631), from 1.0.1 (7) on,
attach iOS's raw diagnostic to a MetricKit event. For an older build's hang,
rebuild the tree from the event's `rawStacktrace` frames, whose
`parentIndex` values still match: Sentry trims a frame list over 250, keeping
the first 50 and the last 200, and a `parentIndex` beyond the list shows the
cut. When an event from a build with the change lists no raw diagnostic,
record that the diagnostic failed to arrive.

## Checks and test reports

The deployment runbook confirms server reporting by sending a test failure,
`Error: sentry check`, tagged `event:sentry check` and
`request_id:sentry-check`
([failure reports](deployment.md#failure-reports-in-sentry)). An issue whose
events are all such checks is not a defect: record that, with the times of
the checks, and close it as `track-sentry-findings` closes a stale build's
issue. A test feedback report names an environment such as
`issue-<n>-verification` and an SDK such as `screenr-issue-<n>`, which the app
never sends.

## Tracking

- Relabel `investigation` when the findings define work: `bug` for a defect
  to fix, `improvement`, such as for diagnostics to add, or `feature`. Add any
  other `area:` label the findings implicate.
- Compare the iPhone app with the web client where they should behave alike.
- Proposed diagnostics stay within the privacy rules of
  [Sentry](../ios/README.md#sentry) and [logging](../ios/README.md#logging)
  for the app, which may also deliver evidence as a line in the log tails,
  and of [failure logs](deployment.md#failure-logs) for the server, which may
  also deliver it to the journal.
- Write the production host as `root@YOUR_SSH_HOST`. Also keep out of GitHub
  launch IDs, request IDs, and journal and log lines.

### Closeout

The mode that `close_sentry_issue.py` needs depends on where the fix ships,
under the [closeout decision](development-workflow.md#sentry-closeout). Write
the one that fits into the issue's closeout in place of the skills' list:

- **`--commit`:** only for a `screenr-ios` issue whose fix ships in the
  iPhone app, with the full SHA of the commit that lands it on `main`.
- **`--resolve`:** for a `screenr-server` issue, and for a `screenr-ios` one
  that no app build fixes, such as a server fix or a stale-build recurrence.
- **`--archive`:** when the error is accepted as expected behavior.
