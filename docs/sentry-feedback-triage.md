---
status: current
---

# Sentry feedback triage in Screenr

What the `analyze-sentry-feedback` skill needs to know about Screenr beyond
[Sentry triage](sentry-triage.md). Add `--tag request_id` to the skill's search
near the submission.

## Log tails

[Feedback](../ios/README.md#feedback) attaches a log tail for each process that
has logged, such as `app.ndjson` and `notifications.ndjson`. Summarize them
around the submission time, and find their failed calls' errors, the server's
included:

```bash
python3 -I .agents/scripts/sentry-cli/summarize_log_tails.py \
  --at <submission-time> --search <dir>/failed-calls.json \
  <dir>/bundle/attachments/*.ndjson
```

This search and the skill's replace
[Sentry triage's](sentry-triage.md#related-errors-and-logs), since `app.ndjson`
holds every line that Sentry's logs do. Make those only when it is missing or
doesn't cover the time of the problem, or for a signed-out report, since the
skill's search is then release-wide. Take their IDs from `.user.id` and
`.contexts.trace.trace_id` in the event's JSON.

The app logs `Sending feedback` as it gathers the tails, so weigh the
timeline less when that line is missing or far from the submission. Tails
keep info and above, up to 256 KB each, so successful polls, logged at debug,
never appear, and a busy session may have lost the problem's start; widen a
sparse window with `--before 30`.
[Logging](../ios/README.md#logging) describes the lines.

The summary marks a launch that started with
[problem reports turned off](../ios/README.md#sentry). That app sends only
feedback, without breadcrumbs, so searches find none of its own errors.

## Server failures

Add a line to the feedback's Sentry record, `- **Server failures:**`, with the
`event` names and counts from the
[server journal](sentry-triage.md#server-journal) near the report, "None", or
why the journal was not read.

## Test reports

A test feedback report names an environment such as `issue-<n>-verification`
and an SDK such as `screenr-issue-<n>`, which the app never sends.
