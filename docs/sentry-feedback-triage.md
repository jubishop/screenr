---
status: current
---

# Sentry feedback triage in Screenr

What the `analyze-sentry-feedback` skill needs to know about Screenr beyond
[Sentry triage](sentry-triage.md).

## Log tails

Besides `screenshot-<n>.jpg` files, [feedback](../ios/README.md#feedback)
attaches a log tail for each process that has logged, such as `app.ndjson` and
`notifications.ndjson`. Summarize them around the submission time, and find
their failed calls' errors in both projects, the server's included, which the
search near a submission misses:

```bash
python3 -I .agents/scripts/sentry-cli/summarize_log_tails.py \
  --at <submission-time> --search <dir>/failed-calls.json \
  <dir>/bundle/attachments/*.ndjson
```

The app logs `Sending feedback` as it gathers the tails, so weigh the
timeline less when that line is missing or far from the submission. Tails
keep info and above, up to 256 KB each, so successful polls, logged at debug,
never appear, and a busy session may have lost the problem's start; widen a
sparse window with `--before 30`.
[Logging](../ios/README.md#logging) describes the lines.

## Server failures

Add a line to the feedback's Sentry record, `- **Server failures:**`, with the
`event` names and counts from the
[server journal](sentry-triage.md#server-journal) near the report, "None", or
why the journal was not read.

## Test reports

A test feedback report names an environment such as `issue-<n>-verification`
and an SDK such as `screenr-issue-<n>`, which the app never sends.
