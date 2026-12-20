#!/bin/bash
# Close a Screenr Sentry error issue or feedback item once its tracking work
# is done, then read it back and fail unless Sentry recorded the closure.
#
# Usage:
#   close_sentry_issue.sh ISSUE_ID [--archive | --commit SHA]
#
#   ISSUE_ID      The numeric Sentry issue ID, in screenr-ios or screenr-server.
#   --archive     The error is accepted as expected behavior: archive it until
#                 it escalates, so the daily intake ignores it.
#   --commit SHA  A screenr-ios fix ships in the iPhone app: resolve the issue
#                 in SHA, the full SHA of the commit on main that lands it,
#                 after build 10's tag. Until a TestFlight build lists SHA on
#                 its Sentry release, no event reopens the issue; after, only
#                 events from that build or a newer one do. When a release
#                 already lists SHA, Sentry resolves the issue in that release
#                 instead, to the same effect. A resolved issue is reopened
#                 first, since Sentry skips resolving it again.
#
# Otherwise it resolves the issue plainly, so any later event reopens it: for
# screenr-server, whose releases name no commits, and for work that no app
# build ships, such as a server fix or a stale-build closeout. An issue
# already resolved, in SHA with --commit, or with --archive already archived
# until it escalates, gets only the readback.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

USAGE="Usage: close_sentry_issue.sh ISSUE_ID [--archive | --commit SHA]"
# The GitHub repository whose commits the app's Sentry releases list, named
# as Sentry's GitHub integration names it.
REPOSITORY="jubishop/screenr"
# Sentry's release order is build order from build 10 on. No release lists a
# commit before build 9's, and 1.0.1 (9) sorts above 1.0 (10), so resolving
# in an earlier commit would hide regressions from builds that contain it.
ORDERED_FROM="ios-v1.0b10"
ISSUE_ID=""
ARCHIVE=0
COMMIT=""

usage_error() {
  echo "Error: $1" >&2
  echo "$USAGE" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --archive)
      ARCHIVE=1
      shift
      ;;
    --commit)
      [[ $# -ge 2 && -z "$COMMIT" ]] || usage_error "give --commit one commit SHA."
      COMMIT="$2"
      shift 2
      ;;
    -h | --help)
      print_help
      exit 0
      ;;
    -*)
      usage_error "unknown argument: $1"
      ;;
    *)
      [[ -z "$ISSUE_ID" ]] || usage_error "give one issue ID."
      ISSUE_ID="$1"
      shift
      ;;
  esac
done

[[ "$ISSUE_ID" =~ ^[0-9]+$ ]] || usage_error "give the numeric Sentry issue ID."
[[ "$ARCHIVE" == 0 || -z "$COMMIT" ]] || usage_error "give --archive or --commit, not both."
[[ -z "$COMMIT" || "$COMMIT" =~ ^[0-9a-f]{40}$ ]] ||
  usage_error "give --commit the commit's full 40-character SHA in lowercase."

require_sentry_auth
ISSUE="${SENTRY_ORG}/${ISSUE_ID}"

# Prints the issue's status, its substatus or "-", its project, and the
# commit and the release it is resolved in, each or "none".
read_issue() {
  local issue_json
  issue_json="$(sentry_cmd issue view "$ISSUE" --fresh --json --fields id,status,substatus,project.slug,statusDetails)" || {
    echo "Error: could not read Sentry issue ${ISSUE_ID}." >&2
    return 1
  }
  python3 -I -c '
import json, sys
try:
    issue = json.loads(sys.argv[1])
    details = issue.get("statusDetails") or {}
    commit = (details.get("inCommit") or {}).get("id") or "none"
    print(issue["status"], issue.get("substatus") or "-", issue["project"]["slug"], commit,
          details.get("inRelease") or "none")
except (ValueError, KeyError, TypeError, AttributeError):
    sys.exit("Error: Sentry returned unreadable data for the issue.")
' "$issue_json"
}

# Succeeds when the issue's newest status change resolved it in COMMIT: the
# commit resolution, or the release resolution that Sentry records for it once
# a release lists COMMIT.
last_resolved_in_commit() {
  local activities result=0
  activities="$(mktemp)" || return
  sentry_api_json "organizations/${SENTRY_ORG}/issues/${ISSUE_ID}/activities/" activity "$activities" &&
    python3 -I -c '
import json, sys
changes = {"set_resolved", "set_resolved_in_release", "set_resolved_in_commit", "set_resolved_by_age",
           "set_unresolved", "set_regression", "set_ignored"}
with open(sys.argv[1]) as stream:
    rows = json.load(stream)["activity"]
latest = next((row for row in rows if row.get("type") in changes), {})
commit = (latest.get("data") or {}).get("commit") or {}
sys.exit(latest.get("type") not in {"set_resolved_in_commit", "set_resolved_in_release"}
         or commit.get("id") != sys.argv[2])
' "$activities" "$COMMIT" || result=1
  rm -f "$activities"
  return "$result"
}

# Prints how GitHub compares COMMIT with the ref $1: ahead, behind, identical,
# or diverged.
compare_with() {
  gh api "repos/${REPOSITORY}/compare/$1...${COMMIT}" --jq .status || {
    echo "Error: GitHub could not compare commit ${COMMIT} with $1." >&2
    return 1
  }
}

# Succeeds when the status, substatus, commit, and release show the closure
# this run makes, and says what that closure is in CLOSURE.
closed() {
  if [[ "$ARCHIVE" == 1 ]]; then
    CLOSURE="archived until it escalates"
    [[ "$1" == ignored && "$2" == archived_until_escalating ]]
  elif [[ -z "$COMMIT" ]]; then
    CLOSURE=resolved
    [[ "$1" == resolved ]]
  elif [[ "$1" == resolved && "$3" == "$COMMIT" ]]; then
    CLOSURE="resolved in commit ${COMMIT:0:12}"
  else
    CLOSURE="resolved in release $4, which lists commit ${COMMIT:0:12}"
    [[ "$1" == resolved && "$4" != none ]] && last_resolved_in_commit
  fi
}

STATE="$(read_issue)"
read -r STATUS SUBSTATUS PROJECT IN_COMMIT IN_RELEASE <<<"$STATE"
screenr_project "$PROJECT" || {
  echo "Error: Sentry issue ${ISSUE_ID} is not a Screenr issue: its project is ${PROJECT}." >&2
  exit 1
}
if [[ -n "$COMMIT" && "$PROJECT" != screenr-ios ]]; then
  echo "Error: Sentry issue ${ISSUE_ID} is in ${PROJECT}, and ${PROJECT}'s releases name no commits: resolve it without --commit." >&2
  exit 1
fi

if closed "$STATUS" "$SUBSTATUS" "$IN_COMMIT" "$IN_RELEASE"; then
  echo "Sentry issue ${ISSUE_ID} was already ${CLOSURE}."
  exit 0
fi

if [[ "$ARCHIVE" == 1 ]]; then
  sentry_cmd issue archive "$ISSUE" --until auto >/dev/null
elif [[ -n "$COMMIT" ]]; then
  # A commit off main, such as a squash-merged branch's, never reaches a
  # release, so the issue would never reopen.
  COMPARISON="$(compare_with main)" || exit 1
  if [[ "$COMPARISON" != behind && "$COMPARISON" != identical ]]; then
    echo "Error: commit ${COMMIT} is not on main (GitHub compares it as ${COMPARISON}); give the commit that lands the fix on main." >&2
    exit 1
  fi
  COMPARISON="$(compare_with "$ORDERED_FROM")" || exit 1
  if [[ "$COMPARISON" != ahead && "$COMPARISON" != identical ]]; then
    echo "Error: commit ${COMMIT} predates build 10's tag ${ORDERED_FROM}, before which Sentry's release order isn't build order, so resolving in it would hide regressions: resolve the issue without --commit." >&2
    exit 1
  fi
  if [[ "$STATUS" == resolved ]]; then
    sentry_cmd issue unresolve "$ISSUE" >/dev/null
  fi
  sentry_cmd issue resolve "$ISSUE" --in "@commit:${REPOSITORY}@${COMMIT}" >/dev/null || {
    echo "Error: Sentry did not resolve issue ${ISSUE_ID} in commit ${COMMIT}. Sentry learns a commit from GitHub's push of it, so retry once that has reached Sentry." >&2
    exit 1
  }
else
  sentry_cmd issue resolve "$ISSUE" >/dev/null
fi

STATE="$(read_issue)"
read -r STATUS SUBSTATUS _ IN_COMMIT IN_RELEASE <<<"$STATE"
if ! closed "$STATUS" "$SUBSTATUS" "$IN_COMMIT" "$IN_RELEASE"; then
  DETAIL="${STATUS} (${SUBSTATUS})"
  [[ -z "$COMMIT" ]] || DETAIL+=", commit ${IN_COMMIT}, release ${IN_RELEASE}"
  echo "Error: Sentry did not record the closure: issue ${ISSUE_ID} reads status ${DETAIL}." >&2
  exit 1
fi
echo "Sentry issue ${ISSUE_ID} is ${CLOSURE}."
