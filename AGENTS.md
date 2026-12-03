<!-- project-starter:begin -->
Project Starter manages this block; add project rules after it. Project rules
take precedence over this block and the foundation pages wherever they differ.

- Keep durable guidance and non-derivable context in [memory](memory/README.md),
  and designs, decisions, and research in [docs](docs/README.md). Before
  non-trivial work or writing memory, search with `bin/knowledge search "term"`
  or `bin/knowledge query "question" --no-rerank`, then read results with
  `bin/knowledge get <path> -l 80`. Markdown sources are authoritative.
- If configured QMD fails, follow `~/AGENTS.md` for a failed knowledge search,
  repairing it as
  [search failures](docs/foundation/knowledge-search.md#search-failures)
  describes.
- Follow the [engineering policy](docs/foundation/engineering-policy.md):
  fewer dependencies, red-green tests for behavior changes, cohesive files and
  pages, checkout-isolated validation, and the latest stable toolchains.
- Run [checks](docs/foundation/engineering-policy.md#checks) by change:
  `bin/check --documents-only` for text, the relevant checks while editing
  code, and `bin/check --full` before merging or releasing production code
  unless an enforced CI gate runs it. Reuse passing results.
- Keep accepted decisions separate from proposals, and keep generated caches
  out of Git. Keep secrets out of public repositories only; a private one may
  commit them.
- Run `bin/setup` after cloning, `bin/doctor` to diagnose setup, and
  `bin/qmd-index` after uncommitted knowledge edits. Managed files listed in
  `.project-starter.json` change only through Project Starter or a recorded
  override with its reason.
<!-- project-starter:end -->

## Project

Track TODOs and bugs in GitHub issues. Label each issue when you create it,
and relabel it when its scope changes:

- Exactly one type: `bug`, `feature`, `improvement`, `documentation`, or
  `investigation`.
- Each affected area: `area: ui` (web client), `area: ios` (native iPhone
  app), `area: server`, `area: ops` (hosting, deployment, backups,
  monitoring), or `area: tooling` (tests, CI, development scripts).
  Documentation-only issues may omit an area.
- `security`, `privacy`, `accessibility`, or `performance` when that concern is
  central to the issue.
- `decision-needed` while the issue waits on the user's product or policy
  choice. Put the pending choice under the body's `## Open questions`
  heading, which the label follows; never add or remove the label by hand.
- `sentry-feedback` or `sentry-issue` when the issue tracks a Sentry feedback
  item or error issue. The daily Sentry intake and the analysis skills add
  them; see [Sentry triage](docs/development-workflow.md#sentry-triage).

Label descriptions in the repository define each label. Use only existing
labels, and change the label set only with the user's approval.

The native iPhone app lives in `ios/`. For work there, also follow
[`ios/AGENTS.md`](ios/AGENTS.md).

Keep the web and iPhone interfaces at parity: carry an interface change on
either one to the other unless a native iOS interaction works better. See
[interface parity](docs/ios-app.md#system-look-with-screenr-colors-and-logo--2026-10-13).

Use the latest Node.js LTS release, with a minimum of Node 24, for
application commands, CI, and production. See the
[runtime decision](docs/development-workflow.md#node-runtime).

## Checks and Deployment

`bin/check --full` runs
[`bin/check-application`](docs/development-workflow.md#checks), which on a
Mac also runs `bin/check-ios` when `ios/` changed. CI runs the same checks,
except iOS, in parallel jobs. Require successful full CI before merge and deployment, and
follow the
[validation policy](docs/development-workflow.md#local-and-ci-validation).

Run `bin/check-ios` before every push that changes `ios/`; a pre-push hook
enforces it, so never use `--no-verify`. See
[iOS checks before a push](docs/development-workflow.md#ios-checks-before-a-push).

Keep remote CI under 10 minutes of wall-clock time, both for pull request
checks and for checks plus deployment on `main`. A change that pushes a run
over must cut it back in the same change, or file an issue at once. See
[CI jobs](docs/development-workflow.md#ci-jobs).

Each push to `main` deploys after CI unless every commit since the last
deployment carries the skip trailers of the
[release workflow](docs/development-workflow.md#main-branch-delivery). Add
them to a nonfunctional change only after checking every change since the
last successful release, and keep CI running. The iPhone release commands may push
their own version-file bump to `main` directly, under the
[shared release behavior decision](docs/ios-app.md#release-commands-shared-with-podhaven--2026-11-09).

## Testing

For browser tests unrelated to signup or friendship, prepare authenticated
users and relationships through isolated fixtures or existing APIs. Keep
dedicated browser coverage for the complete signup and friendship journeys.
See the [browser setup decision](docs/development-workflow.md#browser-test-setup).

Put repeated rule checks in application or database tests when the browser
adds no distinct evidence. Preserve coverage for each moved case and retain
browser-specific behavior and complete user journeys. Follow the
[coverage placement decision](docs/development-workflow.md#test-coverage-placement).

What only a real device shows rests on Apple's and other vendors'
documentation, never an owner device check; see
[no manual testing by the owner](docs/development-workflow.md#no-manual-testing-by-the-owner).

## Product Context

Screenr is a social app for TV and movies. Read
[`docs/product-brief.md`](docs/product-brief.md) before product work and
[`docs/application-stack.md`](docs/application-stack.md) for the selected
core stack. Screenr rolls out continuously with no first-release gate; the
user invites people when they choose.

Record each accepted interview decision as
[recording decisions](docs/README.md#recording-decisions) describes; an
interview recommendation is not an accepted decision.

This is a public repository: keep credentials, private records, and local
environment files out of Git.
