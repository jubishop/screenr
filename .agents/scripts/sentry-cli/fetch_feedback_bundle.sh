#!/bin/bash
# Fetch feedback issue, event, activity, notes, and attachments via `sentry` CLI.
#
# Usage:
#   fetch_feedback_bundle.sh <slug-or-url> --out DIR
#   The slug is screenr-ios:<numeric-id>. DIR must not already exist; use a
#   fresh path for each fetch. Every attachment downloads into DIR/attachments.
#   Prints the submission time, release, sign-in state, event, attachments, and
#   the member's message, or "Message: unavailable", never Sentry's paraphrase.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${SCRIPT_DIR}/lib.sh"

# Only the iPhone app sends feedback.
FEEDBACK_PROJECT="screenr-ios"
SLUG=""
OUT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Error: --out DIR requires a fresh output directory path." >&2
        exit 1
      fi
      OUT="$2"
      shift 2
      ;;
    -h | --help)
      sed -n '1,9p' "$0"
      exit 0
      ;;
    *)
      if [[ -z "$SLUG" ]]; then
        SLUG="$1"
        shift
      else
        echo "Unexpected argument: $1" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "$SLUG" || -z "$OUT" ]]; then
  echo "Usage: fetch_feedback_bundle.sh <slug-or-url> --out DIR" >&2
  exit 1
fi

while [[ "$OUT" == */ && "$OUT" != "/" ]]; do
  OUT="${OUT%/}"
done

if [[ -e "$OUT" || -L "$OUT" ]]; then
  echo "Error: output directory must not already exist; choose a fresh path: $OUT" >&2
  exit 1
fi

require_sentry_auth
mkdir -p -- "$(dirname -- "$OUT")"
mkdir -- "$OUT"

ISSUE_ID="$(python3 -I - "$SLUG" <<'PY'
import re
import sys
import urllib.parse

ref = urllib.parse.unquote(sys.argv[1].strip())
slug_match = re.search(r"feedbackSlug=(?P<slug>[^&]+)", ref, re.IGNORECASE)
if slug_match:
    ref = urllib.parse.unquote(slug_match.group("slug"))
issue_match = re.search(r"/issues/(?P<id>\d+)(?:/|$|\?)", ref)
if issue_match:
    print(issue_match.group("id"))
    raise SystemExit
if ":" in ref:
    _, numeric = ref.split(":", 1)
    if numeric.isdigit():
        print(numeric)
        raise SystemExit
print(ref)
PY
)"
if [[ ! "$ISSUE_ID" =~ ^[0-9]+$ ]]; then
  echo "Error: expected a feedback URL, ${FEEDBACK_PROJECT}:<numeric-id>, or a numeric ID: $SLUG" >&2
  exit 1
fi

sentry_cmd issue view "$ISSUE_ID" --json >"${OUT}/issue.json"

IFS=$'\t' read -r ISSUE_ORG ISSUE_PROJECT < <(
  python3 -I - "${OUT}/issue.json" <<'PY'
import json
import sys

issue = json.load(open(sys.argv[1]))
print(issue.get("org", ""), (issue.get("project") or {}).get("slug", ""), sep="\t")
PY
)
if [[ "$ISSUE_ORG" != "$SENTRY_ORG" || "$ISSUE_PROJECT" != "$FEEDBACK_PROJECT" ]]; then
  echo "Error: ${ISSUE_ID} is not ${FEEDBACK_PROJECT} feedback (${ISSUE_ORG}/${ISSUE_PROJECT})." >&2
  exit 1
fi

sentry_cmd issue events "$ISSUE_ID" --full --json --limit 1 >"${OUT}/events.json"

EVENT_COUNT="$(python3 -I - "${OUT}/events.json" <<'PY'
import json
import sys

try:
    payload = json.load(open(sys.argv[1]))
except (OSError, ValueError) as error:
    raise SystemExit(f"Error: unable to read native issue events: {error}")
if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
    raise SystemExit("Error: expected native issue events to contain a data list")
print(len(payload["data"]))
PY
)"

if [[ "$EVENT_COUNT" == "0" ]]; then
  sentry_api_json "organizations/${SENTRY_ORG}/issues/${ISSUE_ID}/events/?full=true&limit=1" \
    events "${OUT}/events_raw.json"
  python3 -I - "${OUT}/events_raw.json" "${OUT}/events.json" <<'PY'
import json
import sys

rows = json.load(open(sys.argv[1]))
json.dump({"data": rows}, open(sys.argv[2], "w"), indent=2)
open(sys.argv[2], "a").write("\n")
PY
fi

EVENT_ID="$(python3 -I - "$OUT" <<'PY'
import json
from pathlib import Path
import re
import sys

out = Path(sys.argv[1])
payload = json.loads((out / "events.json").read_text())
events = payload["data"]
if not events:
    raise SystemExit("Error: No representative events available for this feedback.")
for event in events:
    if not isinstance(event, dict) or not isinstance(event.get("id"), str):
        raise SystemExit("Error: expected a feedback event with an ID")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", event["id"]):
        raise SystemExit("Error: unsafe event ID in Sentry response")
for event in events:
    (out / f"event_{event['id']}.json").write_text(json.dumps(event, indent=2) + "\n")
print(events[0]["id"])
PY
)"

if ! sentry_api_json "organizations/${SENTRY_ORG}/issues/${ISSUE_ID}/activities/" \
  activity "${OUT}/activities.json"; then
  echo "Warning: feedback activities unavailable; no activity file was saved." >&2
fi
if ! sentry_api_json "organizations/${SENTRY_ORG}/issues/${ISSUE_ID}/notes/" \
  notes "${OUT}/notes.json"; then
  echo "Warning: feedback notes unavailable; no notes file was saved." >&2
fi

sentry_api_json "projects/${SENTRY_ORG}/${FEEDBACK_PROJECT}/events/${EVENT_ID}/attachments/" \
  attachments "${OUT}/attachments.json"

# Triage reads every attachment, the screenshots and the log tails, so download them all.
ATTACHMENT_COUNT="$(python3 -I -c 'import json, sys; print(len(json.load(open(sys.argv[1]))))' \
  "${OUT}/attachments.json")"
if [[ "$ATTACHMENT_COUNT" != "0" ]]; then
  bash "${SCRIPT_DIR}/download_event_attachments.sh" --event "$EVENT_ID" \
    --issue-json "${OUT}/issue.json" --dir "${OUT}/attachments" --all >/dev/null
fi

python3 -I - "$OUT" "$ISSUE_ID" "$FEEDBACK_PROJECT" <<'PY'
import json
from pathlib import Path
import sys

out, issue_id, project = sys.argv[1], sys.argv[2], sys.argv[3]
issue = json.load(open(f"{out}/issue.json"))
events = json.load(open(f"{out}/events.json")).get("data", [])
attachments = json.load(open(f"{out}/attachments.json"))
event = events[0] if events else {}
# Sentry's title, summary, and category tags only paraphrase the member's message.
message = ((issue.get("metadata") or {}).get("message")
           or ((event.get("contexts") or {}).get("feedback") or {}).get("message"))
print(f"Feedback {project}:{issue_id} — {issue.get('shortId')}")
print(f"  Submitted: {event.get('dateCreated', issue.get('lastSeen'))}")
tags = {tag["key"]: tag["value"] for tag in event.get("tags", [])}
print(f"  Release: {tags.get('release', 'unknown')}  Env: {tags.get('environment', 'unknown')}")
# The app sets the Sentry user only while a member is signed in; the ID stays out of the summary.
print(f"  Member: {'signed in' if (event.get('user') or {}).get('id') else 'signed out'}")
print(f"  Event: {event.get('id', 'none')}")
print(f"  Attachments: {', '.join(row['name'] for row in attachments) or 'none'}")
for filename, label in (("activities.json", "Activities"), ("notes.json", "Notes")):
    path = Path(out) / filename
    if not path.exists():
        print(f"  {label}: unavailable")
        continue
    payload = json.loads(path.read_text())
    rows = payload["activity"] if filename == "activities.json" else payload
    print(f"  {label}: {len(rows)}")
print(f"  Output: {out}")
print()
if message:
    print("Message:")
    print("\n".join(f"> {line}" if line else ">" for line in str(message).splitlines()))
else:
    print("Message: unavailable")
PY
