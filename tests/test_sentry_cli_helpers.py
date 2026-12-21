"""Verify the Sentry analysis skills' helpers against fake sentry, gh, ssh, and atos commands, synthetic log
tails, and synthetic MetricKit diagnostics."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import uuid

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
HELPERS = ROOT / ".agents/scripts/sentry-cli"

FAKE_SENTRY = r'''
import json
import os
import sys

args = sys.argv[1:]
with open(os.environ["FAKE_CALL_LOG"], "a") as stream:
    stream.write(json.dumps(["sentry", *args]) + "\n")

if args[:2] == ["auth", "status"]:
    raise SystemExit(int(os.environ.get("FAKE_SENTRY_AUTH_EXIT", "0")))

# FAKE_SENTRY_STATUS_FILE holds the issue's status, then its substatus, the commit and the release it is resolved
# in, and the commit its newest status change resolved it in, each "-" or left off for none. Resolve, unresolve,
# and archive set it unless FAKE_SENTRY_CLOSE_LOST is 1, and FAKE_SENTRY_CLOSE_EXIT fails them instead. A commit
# resolution names FAKE_SENTRY_COMMIT_RELEASE, the release that lists the commit, in place of the commit.
status_file = os.environ.get("FAKE_SENTRY_STATUS_FILE")
state = ["unresolved", "ongoing", "-", "-", "-"]
if status_file:
    with open(status_file) as stream:
        state = (stream.read().split() + ["-"] * 4)[:5]

if args[:2] in (["issue", "resolve"], ["issue", "unresolve"], ["issue", "archive"]):
    if os.environ.get("FAKE_SENTRY_CLOSE_EXIT", "0") != "0":
        print("synthetic closure failure", file=sys.stderr)
        raise SystemExit(int(os.environ["FAKE_SENTRY_CLOSE_EXIT"]))
    if status_file and os.environ.get("FAKE_SENTRY_CLOSE_LOST") != "1":
        spec = args[args.index("--in") + 1] if "--in" in args else ""
        if args[1] == "unresolve":
            state = "unresolved"
        elif args[1] == "archive":
            state = "ignored archived_until_escalating"
        elif spec.startswith("@commit:jubishop/screenr@"):
            commit = spec.rpartition("@")[2]
            release = os.environ.get("FAKE_SENTRY_COMMIT_RELEASE")
            state = f"resolved - - {release} {commit}" if release else f"resolved - {commit} - {commit}"
        else:
            state = "resolved"
        with open(status_file, "w") as stream:
            stream.write(state)
    raise SystemExit(0)

if args[:2] == ["issue", "view"]:
    project = os.environ.get("FAKE_SENTRY_PROJECT", "screenr-ios")
    status, substatus, commit, release, _ = [None if field == "-" else field for field in state]
    details = {"inCommit": {"id": commit, "repository": {"name": "jubishop/screenr"}}} if commit else {}
    if release:
        details["inRelease"] = release
    # FAKE_SENTRY_ISSUE_MESSAGE sets the feedback message that Sentry keeps in the issue's metadata.
    metadata = {"message": os.environ["FAKE_SENTRY_ISSUE_MESSAGE"]} if "FAKE_SENTRY_ISSUE_MESSAGE" in os.environ else {}
    print(json.dumps({
        "id": "123",
        "shortId": "SCREENR-IOS-ABC",
        "title": "Example failure",
        "metadata": metadata,
        "status": status,
        "substatus": substatus,
        "statusDetails": details,
        "level": "error",
        "count": "3",
        "userCount": 2,
        "firstSeen": "2025-01-02T03:04:05Z",
        "lastSeen": "2025-01-03T03:04:05Z",
        "org": os.environ.get("FAKE_SENTRY_ORG", "artisanal-software"),
        "project": {"slug": project},
    }))
    raise SystemExit(0)

if args[:2] == ["issue", "events"]:
    if os.environ.get("FAKE_SENTRY_EMPTY_EVENTS") == "1":
        print('{"data": []}')
    else:
        # FAKE_SENTRY_EVENT_MESSAGE sets the event's feedback context, and FAKE_SENTRY_EVENT_USER its signed-in user.
        event = {
            "id": os.environ.get("FAKE_SENTRY_EVENT_ID", "event-1"),
            "dateCreated": "2025-01-03T03:04:05Z",
            "title": "Example failure",
            "entries": [{"type": "exception", "data": {"values": [{"type": "ExampleError", "value": "failed"}]}}],
            "tags": [{"key": "release", "value": "example-release"}, {"key": "request_id", "value": "request-1"}],
            "user": {"id": os.environ["FAKE_SENTRY_EVENT_USER"]} if "FAKE_SENTRY_EVENT_USER" in os.environ else None,
        }
        if "FAKE_SENTRY_EVENT_MESSAGE" in os.environ:
            event["contexts"] = {"feedback": {"message": os.environ["FAKE_SENTRY_EVENT_MESSAGE"]}}
        print(json.dumps({"data": [event]}))
    raise SystemExit(0)

if args and args[0] == "api":
    endpoint = args[1]
    if "/attachments/attachment-1/" in endpoint:
        # FAKE_SENTRY_DOWNLOAD_EXIT fails the attachment's download.
        if os.environ.get("FAKE_SENTRY_DOWNLOAD_EXIT"):
            print("synthetic download failure", file=sys.stderr)
            raise SystemExit(int(os.environ["FAKE_SENTRY_DOWNLOAD_EXIT"]))
        sys.stdout.buffer.write(bytes.fromhex(os.environ["FAKE_SENTRY_RAW_HEX"]))
        raise SystemExit(0)
    if "/attachments/attachment-2/" in endpoint:
        print("escape")
        raise SystemExit(0)
    if "/files/dsyms/?id=" in endpoint:
        if os.environ.get("FAKE_SENTRY_DSYM_EXIT"):
            print("synthetic download failure", file=sys.stderr)
            raise SystemExit(int(os.environ["FAKE_SENTRY_DSYM_EXIT"]))
        sys.stdout.buffer.write(bytes.fromhex(os.environ.get("FAKE_SENTRY_DSYM_HEX", "cffaedfe")) + b"synthetic dSYM")
        raise SystemExit(0)
    if "/files/dsyms/?debug_id=" in endpoint:
        # FAKE_SENTRY_DSYMS lists the debug files for every UUID, or as an object, those for each UUID it names.
        body = json.loads(os.environ.get("FAKE_SENTRY_DSYMS", "[]"))
        if isinstance(body, dict):
            body = body.get(endpoint.split("?debug_id=", 1)[1], [])
    elif endpoint.endswith("/attachments/"):
        body = [
            {"id": "attachment-1", "name": "app.ndjson", "size": 4},
            {"id": "attachment-2", "name": "../../escape.txt", "size": 6},
        ]
    elif "/tags/user/" in endpoint:
        body = [{"value": None, "count": 3}]
    elif "/tags/" in endpoint:
        body = [{"value": "example", "count": 3}]
    elif "/events/?" in endpoint:
        body = [{"id": os.environ.get("FAKE_SENTRY_EVENT_ID", "event-1"),
                 "tags": [{"key": "release", "value": "example-release"}],
                 "contexts": {"feedback": {"message": "Example feedback"}}}]
    elif endpoint.endswith("/activities/"):
        body = {"activity": [{"id": "activity-1", "type": "set_unresolved"}]}
        # FAKE_SENTRY_RESOLVED_IN sets that change's type, such as the release resolution that Sentry records
        # once a release lists the commit.
        if state[4] != "-":
            body["activity"][:0] = [{"id": "activity-3", "type": "note"},
                                    {"id": "activity-2",
                                     "type": os.environ.get("FAKE_SENTRY_RESOLVED_IN", "set_resolved_in_commit"),
                                     "data": {"commit": {"id": state[4]}}}]
    elif endpoint.endswith("/notes/"):
        body = [{"id": "note-1", "text": "Example note"}]
    else:
        raise SystemExit(f"unsupported fake API endpoint: {endpoint}")
    response = {"status": 200, "statusText": "OK", "body": body}
    if os.environ.get("FAKE_SENTRY_API_MATCH", "unlikely") in endpoint:
        mode = os.environ.get("FAKE_SENTRY_API_MODE")
        if mode == "empty":
            response["body"] = {"activity": []} if "/activities/" in endpoint else []
        elif mode == "http":
            response = {"status": 403, "statusText": "Forbidden", "body": {"detail": "denied"}}
        elif mode == "json":
            print("not json")
            raise SystemExit(0)
        elif mode == "type":
            response["body"] = "unexpected"
        elif mode == "row":
            response["body"] = ["unexpected"]
        elif mode == "fields":
            response["body"] = [{}]
        elif mode == "bare":
            response = body
        elif mode == "status":
            response["status"] = "200"
        elif mode == "missing_body":
            del response["body"]
        elif mode == "exit":
            print("synthetic CLI failure", file=sys.stderr)
            print(json.dumps(response))
            raise SystemExit(1)
        elif mode == "exit_echo":
            print(f"synthetic CLI failure for {endpoint}", file=sys.stderr)
            raise SystemExit(1)
    print(json.dumps(response))
    raise SystemExit(0)

if args and args[0] == "explore":
    # FAKE_SENTRY_EXPLORE_ROWS replaces the matching events.
    rows = [{"project": "screenr-server", "issue": "SCREENR-SERVER-ABC", "title": "Example failure",
             "timestamp": "2025-01-03T03:04:05Z", "request_id": "request-1", "user.id": "user-1"}]
    if "FAKE_SENTRY_EXPLORE_ROWS" in os.environ:
        rows = json.loads(os.environ["FAKE_SENTRY_EXPLORE_ROWS"])
    print(json.dumps({"data": rows}))
    raise SystemExit(0)

print(f"unsupported fake sentry command: {args}", file=sys.stderr)
raise SystemExit(2)
'''

# Records its arguments, then prints FAKE_GH_OUTPUT, or the value of the first key of the JSON object
# FAKE_GH_OUTPUTS that an argument contains, and exits with FAKE_GH_EXIT.
FAKE_GH = r'''
import json
import os
import sys

with open(os.environ["FAKE_CALL_LOG"], "a") as stream:
    stream.write(json.dumps(["gh", *sys.argv[1:]]) + "\n")
outputs = json.loads(os.environ.get("FAKE_GH_OUTPUTS", "{}"))
print(next((output for key, output in outputs.items() if any(key in argument for argument in sys.argv[1:])),
           os.environ.get("FAKE_GH_OUTPUT", "[]")))
if os.environ.get("FAKE_GH_EXIT", "0") != "0":
    print("synthetic gh failure", file=sys.stderr)
raise SystemExit(int(os.environ.get("FAKE_GH_EXIT", "0")))
'''

# Records its arguments, then prints FAKE_SSH_OUTPUT and exits with FAKE_SSH_EXIT.
FAKE_SSH = r'''
import json
import os
import sys

with open(os.environ["FAKE_CALL_LOG"], "a") as stream:
    stream.write(json.dumps(["ssh", *sys.argv[1:]]) + "\n")
sys.stdout.write(os.environ.get("FAKE_SSH_OUTPUT", ""))
if os.environ.get("FAKE_SSH_EXIT", "0") != "0":
    print("Permission denied (publickey).", file=sys.stderr)
raise SystemExit(int(os.environ.get("FAKE_SSH_EXIT", "0")))
'''

# Records its arguments and the offsets it reads, checks that -o names the downloaded Mach-O file, then
# answers each offset with its answer in FAKE_ATOS_FUNCTIONS, or repeats it, as atos does with one outside the binary.
FAKE_ATOS = r'''
import json
import os
import sys

offsets = sys.stdin.read().split()
with open(os.environ["FAKE_CALL_LOG"], "a") as stream:
    stream.write(json.dumps(["atos", *sys.argv[1:], *offsets]) + "\n")
with open(sys.argv[sys.argv.index("-o") + 1], "rb") as stream:
    if stream.read() != bytes.fromhex("cffaedfe") + b"synthetic dSYM":
        raise SystemExit("atos: not the downloaded debug file")
functions = json.loads(os.environ.get("FAKE_ATOS_FUNCTIONS", "{}"))
for offset in offsets:
    print(functions.get(offset, offset))
'''

ACTIONS_BOT = {"__typename": "Bot", "login": "github-actions"}
OWNER = {"__typename": "User", "login": "jubishop"}
STRANGER = {"__typename": "User", "login": "stranger"}
FINDINGS = ("<!-- analyze-sentry-issue-findings:start -->\n## Findings\n"
            "<!-- analyze-sentry-issue-findings:end -->\n")
# A fixing commit's full SHA, the closeout's request to resolve an issue in it, and a release that lists it.
FIX = "0123456789abcdef0123456789abcdef01234567"
RESOLVE_IN_FIX = ["issue", "resolve", "artisanal-software/123", "--in", f"@commit:jubishop/screenr@{FIX}"]
RELEASE = "com.artisanalsoftware.Screenr@1.0.1+11"
# Screenr's namespace keeps more days than the main journal, with the worker's lines from before it moved there.
JOURNAL = (
    "--- screenr-web ---\n"
    "2026-10-20T19:59:59.000001+00:00 host node[1]: Ready in 120ms\n"
    "--- screenr-worker ---\n"
    "2026-11-08T19:59:59.000001+00:00 host node[2]: Worker started\n"
    "--- window ---\n"
    '2026-11-08T20:14:40.000001+00:00 host node[1]: {"event":"request failed","action":"screen",'
    '"status":500,"requestId":"request-1","error":"DatabaseError","code":"57P01"}\n'
    '2026-11-08T20:14:41.000001+00:00 host node[1]: ⨯ {"error":"DatabaseError","code":"57P01"}\n'
    '2026-11-08T20:14:42.000001+00:00 host node[1]: {"event":"request failed","action":"notifications",'
    '"status":500,"requestId":"request-2","error":"DatabaseError","code":"57P01"}\n'
    '2026-11-08T20:14:43.000001+00:00 host node[2]: {"event":"worker failed","failures":1}\n'
    "2026-11-08T20:14:44.000001+00:00 host node[2]: Started screenr-worker.service\n"
)


class SentryHelperTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="screenr sentry helpers ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.call_log = self.root / "calls.jsonl"
        self.tools = self.root / "tools"
        self.tools.mkdir()
        for name, body in (("sentry", FAKE_SENTRY), ("gh", FAKE_GH), ("ssh", FAKE_SSH), ("atos", FAKE_ATOS)):
            path = self.tools / name
            path.write_text("#!" + sys.executable + "\n" + body)
            path.chmod(0o755)

    def run_helper(self, name: str, *arguments: str,
                   extra_environment: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        environment = {key: value for key, value in os.environ.items() if not key.startswith("FAKE_")}
        environment.update(
            PATH=f"{self.tools}{os.pathsep}{environment.get('PATH', '')}",
            SENTRY_BIN=str(self.tools / "sentry"),
            FAKE_CALL_LOG=str(self.call_log),
            FAKE_SENTRY_RAW_HEX=b' {"message":"one"}\r\n{"message":"two"}\n'.hex(),
        )
        environment.pop("GH_REPO", None)
        environment.update(extra_environment or {})
        command = ["bash"] if name.endswith(".sh") else [sys.executable, "-I"]
        return subprocess.run([*command, str(HELPERS / name), *arguments], cwd=ROOT, env=environment,
                              capture_output=True, text=True, check=False, timeout=HANG_SECONDS)

    def calls(self, tool: str | None = None) -> list[list[str]]:
        if not self.call_log.exists():
            return []
        calls = [json.loads(line) for line in self.call_log.read_text().splitlines()]
        return [call[1:] for call in calls if tool is None or call[0] == tool]

    def write_issue_json(self, project: str = "screenr-ios") -> Path:
        path = self.root / "issue.json"
        path.write_text(json.dumps({"org": "artisanal-software", "project": {"slug": project}}))
        return path


class IssueBundleTests(SentryHelperTests):
    def test_issue_fetch_uses_recorded_lifetime_and_writes_an_event(self) -> None:
        output = self.root / "issue-output"

        result = self.run_helper("fetch_issue_bundle.sh", "SCREENR-IOS-ABC", "--out", str(output),
                                 "--events", "2")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((output / "event_event-1.json").is_file())
        self.assertIn("environment: example (3)", result.stdout)
        self.assertIn("ExampleError: failed  release=example-release  request_id=request-1", result.stdout)
        self.assertEqual(json.loads((output / "tags_environment.json").read_text()),
                         [{"value": "example", "count": 3}])
        event_call = next(call for call in self.calls("sentry") if call[:2] == ["issue", "events"])
        self.assertEqual(event_call[event_call.index("--period") + 1], ">=2025-01-02T03:04:05Z")

    def test_issue_url_resolves_to_its_numeric_id(self) -> None:
        result = self.run_helper("fetch_issue_bundle.sh", "https://artisanal-software.sentry.io/issues/123/?project=1",
                                 "--out", str(self.root / "issue-output"))

        self.assertEqual(result.returncode, 0, result.stderr)
        view = next(call for call in self.calls("sentry") if call[:2] == ["issue", "view"])
        self.assertEqual(view[2], "123")

    def test_app_issue_reads_build_and_device_tags_and_shows_unset_users(self) -> None:
        output = self.root / "issue-output"

        result = self.run_helper("fetch_issue_bundle.sh", "123", "--out", str(output))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sorted(path.name for path in output.glob("tags_*.json")),
                         ["tags_device.json", "tags_environment.json", "tags_os.json", "tags_release.json",
                          "tags_user.json"])
        self.assertEqual(json.loads((output / "tags_user.json").read_text()), [{"value": None, "count": 3}])
        self.assertIn("user: (not set) (3)", result.stdout)
        self.assertNotIn("unavailable", result.stdout + result.stderr)

    def test_server_issue_reads_release_event_and_request_tags(self) -> None:
        output = self.root / "issue-output"

        result = self.run_helper("fetch_issue_bundle.sh", "123", "--out", str(output),
                                 extra_environment={"FAKE_SENTRY_PROJECT": "screenr-server"})

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sorted(path.name for path in output.glob("tags_*.json")),
                         ["tags_environment.json", "tags_event.json", "tags_release.json",
                          "tags_request_id.json"])
        self.assertIn("Project: screenr-server", result.stdout)

    def test_issue_fetch_rejects_an_empty_event_result(self) -> None:
        result = self.run_helper("fetch_issue_bundle.sh", "SCREENR-IOS-ABC", "--out", str(self.root / "issue-output"),
                                 extra_environment={"FAKE_SENTRY_EMPTY_EVENTS": "1"})

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No representative events", result.stderr)

    def test_issue_fetch_rejects_an_issue_outside_screenr(self) -> None:
        for index, environment in enumerate(({"FAKE_SENTRY_PROJECT": "podhaven"}, {"FAKE_SENTRY_ORG": "other"})):
            with self.subTest(environment=environment):
                self.call_log.unlink(missing_ok=True)
                result = self.run_helper("fetch_issue_bundle.sh", "PODHAVEN-ABC",
                                         "--out", str(self.root / f"issue-{index}"), extra_environment=environment)

                self.assertNotEqual(result.returncode, 0)
                self.assertIn("is not a Screenr issue", result.stderr)
                self.assertFalse(any(call[:2] == ["issue", "events"] for call in self.calls("sentry")))

    def test_issue_fetch_rejects_a_nonempty_output_directory(self) -> None:
        output = self.root / "issue-output"
        output.mkdir()
        (output / "stale.json").write_text("{}")

        result = self.run_helper("fetch_issue_bundle.sh", "SCREENR-IOS-ABC", "--out", str(output))

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must be empty", result.stderr)
        self.assertEqual(self.calls(), [])

    def test_issue_fetch_rejects_an_unsafe_event_id(self) -> None:
        result = self.run_helper("fetch_issue_bundle.sh", "SCREENR-IOS-ABC", "--out", str(self.root / "issue-output"),
                                 extra_environment={"FAKE_SENTRY_EVENT_ID": "../../escape"})

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unsafe event ID", result.stderr)
        self.assertFalse((self.root / "escape.json").exists())

    def test_issue_fetch_passes_optional_span_depth(self) -> None:
        result = self.run_helper("fetch_issue_bundle.sh", "SCREENR-IOS-ABC", "--out", str(self.root / "issue-output"),
                                 "--spans", "all")

        self.assertEqual(result.returncode, 0, result.stderr)
        view_call = next(call for call in self.calls("sentry") if call[:2] == ["issue", "view"])
        self.assertEqual(view_call[view_call.index("--spans") + 1], "all")

    def test_authentication_failure_stops_before_requests(self) -> None:
        result = self.run_helper("fetch_issue_bundle.sh", "123", "--out", str(self.root / "issue"),
                                 extra_environment={"FAKE_SENTRY_AUTH_EXIT": "1"})

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("auth required", result.stderr)
        self.assertEqual(self.calls(), [["auth", "status"]])

    def test_missing_cli_stops_without_a_download_fallback(self) -> None:
        environment = {key: value for key, value in os.environ.items() if key != "SENTRY_BIN"}
        environment["PATH"] = "/usr/bin:/bin"
        result = subprocess.run(
            ["bash", str(HELPERS / "fetch_issue_bundle.sh"), "SCREENR-IOS-ABC", "--out", str(self.root / "issue")],
            cwd=ROOT, env=environment, capture_output=True, text=True, check=False, timeout=HANG_SECONDS)

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("sentry CLI is required", result.stderr)
        self.assertNotIn("npx", result.stderr)


class FeedbackAndAttachmentTests(SentryHelperTests):
    def test_feedback_fetch_preserves_native_and_fallback_events(self) -> None:
        for fallback in (False, True):
            with self.subTest(fallback=fallback):
                output = self.root / f"feedback-{fallback}"
                result = self.run_helper("fetch_feedback_bundle.sh", "screenr-ios:123", "--out", str(output),
                                         extra_environment={"FAKE_SENTRY_EMPTY_EVENTS": str(int(fallback))})
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("Feedback screenr-ios:123", result.stdout)
                self.assertIn("Attachments: app.ndjson, ../../escape.txt", result.stdout)
                self.assertIn("Event: event-1", result.stdout)
                event = json.loads((output / "event_event-1.json").read_text())
                self.assertEqual(event["id"], "event-1")
                if fallback:
                    self.assertEqual(event["contexts"]["feedback"]["message"], "Example feedback")
                    self.assertIn("Release: example-release", result.stdout)
                self.assertEqual(json.loads((output / "activities.json").read_text()),
                                 {"activity": [{"id": "activity-1", "type": "set_unresolved"}]})
                self.assertEqual(json.loads((output / "notes.json").read_text()),
                                 [{"id": "note-1", "text": "Example note"}])
        attachment_calls = [call for call in self.calls("sentry") if call[0] == "api" and "/attachments/" in call[1]]
        self.assertTrue(attachment_calls)
        for call in attachment_calls:
            self.assertTrue(call[1].startswith("projects/artisanal-software/screenr-ios/events/event-1/"))

    def test_feedback_fetch_downloads_every_attachment(self) -> None:
        output = self.root / "feedback"
        result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(output))

        self.assertEqual(result.returncode, 0, result.stderr)
        attachments = output / "attachments"
        self.assertEqual(sorted(path.name for path in attachments.iterdir()),
                         ["app.ndjson", "attachment-2-escape.txt"])
        self.assertEqual((attachments / "app.ndjson").read_bytes(), b' {"message":"one"}\r\n{"message":"two"}\n')
        self.assertFalse((self.root / "escape.txt").exists())
        self.assertNotIn("Downloaded", result.stdout)

        output = self.root / "no-attachments"
        result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(output),
                                 extra_environment={"FAKE_SENTRY_API_MATCH": "/attachments/",
                                                    "FAKE_SENTRY_API_MODE": "empty"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Attachments: none", result.stdout)
        self.assertFalse((output / "attachments").exists())

    def test_feedback_fetch_fails_before_its_summary_when_a_download_fails(self) -> None:
        output = self.root / "feedback"
        result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(output),
                                 extra_environment={"FAKE_SENTRY_DOWNLOAD_EXIT": "1"})

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic download failure", result.stderr)
        self.assertNotIn("Message", result.stdout)
        self.assertTrue((output / "attachments" / ".incomplete").exists())

    def test_feedback_summary_quotes_the_members_message_never_sentrys_title(self) -> None:
        for case, environment, expected in (
            ("metadata", {"FAKE_SENTRY_ISSUE_MESSAGE": "From metadata", "FAKE_SENTRY_EVENT_MESSAGE": "From event"},
             "Message:\n> From metadata\n"),
            ("event", {"FAKE_SENTRY_EVENT_MESSAGE": "From event\n\nsecond line"},
             "Message:\n> From event\n>\n> second line\n"),
            ("neither", {}, "Message: unavailable\n"),
        ):
            with self.subTest(case=case):
                result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(self.root / case),
                                         extra_environment=environment)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue(result.stdout.endswith(expected), result.stdout)
                self.assertNotIn("Example failure", result.stdout)

    def test_feedback_summary_says_whether_the_member_was_signed_in_without_their_id(self) -> None:
        for case, environment, expected in (
            ("signed-in", {"FAKE_SENTRY_EVENT_USER": "user-42"}, "  Member: signed in\n"),
            ("signed-out", {}, "  Member: signed out\n"),
        ):
            with self.subTest(case=case):
                result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(self.root / case),
                                         extra_environment=environment)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(expected, result.stdout)
                self.assertNotIn("user-42", result.stdout)

    def test_feedback_reference_forms_resolve_to_the_numeric_id(self) -> None:
        for index, reference in enumerate((
                "123", "screenr-ios:123",
                "https://artisanal-software.sentry.io/feedback/?feedbackSlug=screenr-ios%3A123&project=1",
                "https://artisanal-software.sentry.io/issues/123/")):
            with self.subTest(reference=reference):
                self.call_log.unlink(missing_ok=True)
                result = self.run_helper("fetch_feedback_bundle.sh", reference,
                                         "--out", str(self.root / f"feedback-{index}"))
                self.assertEqual(result.returncode, 0, result.stderr)
                view = next(call for call in self.calls("sentry") if call[:2] == ["issue", "view"])
                self.assertEqual(view[2], "123")

    def test_feedback_fetch_rejects_other_projects_and_unreadable_references(self) -> None:
        result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(self.root / "server"),
                                 extra_environment={"FAKE_SENTRY_PROJECT": "screenr-server"})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("is not screenr-ios feedback", result.stderr)
        self.assertFalse(any(call[:2] == ["issue", "events"] for call in self.calls("sentry")))

        self.call_log.unlink(missing_ok=True)
        result = self.run_helper("fetch_feedback_bundle.sh", "SCREENR-IOS-ABC", "--out", str(self.root / "short"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("expected a feedback URL", result.stderr)
        self.assertFalse(any(call[:2] == ["issue", "view"] for call in self.calls("sentry")))

    def test_feedback_fallback_rejects_no_events(self) -> None:
        result = self.run_helper("fetch_feedback_bundle.sh", "123", "--out", str(self.root / "feedback"),
                                 extra_environment={"FAKE_SENTRY_EMPTY_EVENTS": "1", "FAKE_SENTRY_API_MATCH": "/events/",
                                                    "FAKE_SENTRY_API_MODE": "empty"})

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No representative events", result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_attachment_command_lists_only_by_default(self) -> None:
        result = self.run_helper("download_event_attachments.sh", "--event", "event-1",
                                 "--issue-json", str(self.write_issue_json("screenr-server")))

        self.assertEqual(result.returncode, 0, result.stderr)
        api_calls = [call for call in self.calls("sentry") if call[0] == "api"]
        self.assertEqual(api_calls, [["api", "projects/artisanal-software/screenr-server/events/event-1/attachments/",
                                      "--json"]])
        self.assertIn("app.ndjson", result.stdout)
        self.assertIn("2 attachment(s)", result.stdout)

    def test_attachment_command_rejects_issues_outside_screenr(self) -> None:
        result = self.run_helper("download_event_attachments.sh", "--event", "event-1",
                                 "--issue-json", str(self.write_issue_json("podhaven")))

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("is not for Screenr", result.stderr)
        self.assertFalse(any(call[0] == "api" for call in self.calls("sentry")))

    def test_attachment_command_downloads_only_explicit_names(self) -> None:
        output = self.root / "attachments"
        result = self.run_helper("download_event_attachments.sh", "--event", "event-1",
                                 "--issue-json", str(self.write_issue_json()), "--dir", str(output),
                                 "--name", "app.ndjson")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((output / "app.ndjson").read_bytes(), b' {"message":"one"}\r\n{"message":"two"}\n')
        self.assertEqual([path.name for path in output.iterdir()], ["app.ndjson"])

    def test_attachment_command_contains_hostile_filenames(self) -> None:
        output = self.root / "attachments"
        result = self.run_helper("download_event_attachments.sh", "--event", "event-1",
                                 "--issue-json", str(self.write_issue_json()), "--dir", str(output), "--all")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.root / "escape.txt").exists())
        self.assertEqual(sorted(path.name for path in output.iterdir()), ["app.ndjson", "attachment-2-escape.txt"])

    def test_required_api_responses_fail_clearly(self) -> None:
        cases = (
            ("http", "HTTP 403"), ("json", "invalid JSON"),
            ("type", "expected"), ("row", "expected"),
            ("fields", "expected"), ("bare", "envelope"),
            ("status", "status"), ("missing_body", "body"), ("exit", "CLI"),
        )
        for target in ("attachments", "events"):
            for mode, diagnostic in cases:
                with self.subTest(target=target, mode=mode):
                    output = self.root / f"bad-{target}-{mode}"
                    environment = {"FAKE_SENTRY_API_MATCH": f"/{target}/",
                                   "FAKE_SENTRY_API_MODE": mode, "FAKE_SENTRY_EMPTY_EVENTS": "1"}
                    if target == "attachments":
                        result = self.run_helper("download_event_attachments.sh", "--event", "event-1",
                                                 "--issue-json", str(self.write_issue_json()),
                                                 "--dir", str(output), "--all", extra_environment=environment)
                    else:
                        result = self.run_helper("fetch_feedback_bundle.sh", "screenr-ios:123", "--out", str(output),
                                                 extra_environment=environment)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(diagnostic, result.stderr)
                    self.assertNotIn("Traceback", result.stderr)
                    self.assertNotIn("0 attachment(s)", result.stdout)
                    self.assertFalse((output / "app.ndjson").exists())
                    self.assertFalse((output / "event_event-1.json").exists())

    def test_optional_evidence_failure_is_unavailable_not_empty(self) -> None:
        for target, script, filename in (
            ("tags/environment", "fetch_issue_bundle.sh", "tags_environment.json"),
            ("activities", "fetch_feedback_bundle.sh", "activities.json"),
            ("notes", "fetch_feedback_bundle.sh", "notes.json"),
        ):
            for mode in ("http", "json", "type", "row", "exit"):
                with self.subTest(target=target, mode=mode):
                    output = self.root / f"optional-{filename}-{mode}"
                    result = self.run_helper(script, "123", "--out", str(output),
                                             extra_environment={"FAKE_SENTRY_API_MATCH": f"/{target}/",
                                                                "FAKE_SENTRY_API_MODE": mode})
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertIn("unavailable", result.stderr)
                    self.assertIn("unavailable", result.stdout)
                    self.assertNotIn("Traceback", result.stderr)
                    self.assertFalse((output / filename).exists())

    def test_empty_api_lists_are_successful_evidence(self) -> None:
        for script, target, filename, expected in (
            ("fetch_issue_bundle.sh", "tags/environment", "tags_environment.json", []),
            ("fetch_feedback_bundle.sh", "activities", "activities.json", {"activity": []}),
            ("fetch_feedback_bundle.sh", "notes", "notes.json", []),
            ("fetch_feedback_bundle.sh", "attachments", "attachments.json", []),
        ):
            with self.subTest(target=target):
                output = self.root / filename
                result = self.run_helper(script, "123", "--out", str(output),
                                         extra_environment={"FAKE_SENTRY_API_MATCH": f"/{target}/",
                                                            "FAKE_SENTRY_API_MODE": "empty",
                                                            "FAKE_SENTRY_ISSUE_MESSAGE": "Example feedback"})
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads((output / filename).read_text()), expected)
                self.assertNotIn("unavailable", result.stdout + result.stderr)

        result = self.run_helper("download_event_attachments.sh", "--event", "event-1",
                                 "--issue-json", str(self.write_issue_json()),
                                 extra_environment={"FAKE_SENTRY_API_MATCH": "/attachments/",
                                                    "FAKE_SENTRY_API_MODE": "empty"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("0 attachment(s)", result.stdout)


class RelatedErrorSearchTests(SentryHelperTests):
    def test_search_covers_both_projects_and_summarizes_matching_events(self) -> None:
        output = self.root / "search.json"

        result = self.run_helper("search_related_errors.sh", "--period", "90d", "--query", "request_id:request-1",
                                 "--out", str(output), "--limit", "3")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(output.read_text())["data"][0]["issue"], "SCREENR-SERVER-ABC")
        self.assertIn("Matched 1 events", result.stdout)
        self.assertIn("screenr-server  SCREENR-SERVER-ABC  Example failure  request_id=request-1  user.id=user-1",
                      result.stdout)
        explore = next(call for call in self.calls("sentry") if call[:1] == ["explore"])
        self.assertEqual(explore[1:4], ["artisanal-software/", "--dataset", "errors"])
        for option, value in (("--query", "project:[screenr-ios,screenr-server] request_id:request-1"),
                              ("--period", "90d"), ("--limit", "3")):
            self.assertEqual(explore[explore.index(option) + 1], value)

    def test_search_requires_a_period_query_and_fresh_output_before_requests(self) -> None:
        output = self.root / "search.json"
        for arguments in (("--query", "request_id:request-1", "--out", str(output)),
                          ("--period", "90d", "--out", str(output)),
                          ("--period", "90d", "--query", "request_id:request-1")):
            with self.subTest(arguments=arguments):
                result = self.run_helper("search_related_errors.sh", *arguments)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Usage: search_related_errors.sh", result.stderr)
        output.write_text("{}")
        result = self.run_helper("search_related_errors.sh", "--period", "90d", "--query", "request_id:request-1",
                                 "--out", str(output))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must not already exist", result.stderr)
        self.assertEqual(output.read_text(), "{}")
        self.assertEqual(self.calls(), [])

    NARROW = "2026-11-09T23:40:00Z..2026-11-09T23:51:00Z"
    WIDE = "2026-11-09T23:20:00Z..2026-11-09T23:51:00Z"

    def feedback_bundle(self, user: str | None = "user-7", **tails: str) -> Path:
        """A fetch_feedback_bundle.sh directory for feedback sent at 2026-11-09T23:50:00.123Z."""
        bundle = self.root / "bundle"
        (bundle / "attachments").mkdir(parents=True)
        event = {"id": "event-1", "dateCreated": "2026-11-09T23:50:00.123000Z",
                 "tags": [{"key": "release", "value": "com.artisanalsoftware.Screenr@1.0+5"}],
                 "user": {"id": user} if user else None}
        (bundle / "events.json").write_text(json.dumps({"data": [event]}))
        for name, body in tails.items():
            (bundle / "attachments" / f"{name}.ndjson").write_text(body)
        return bundle

    def bundle_search(self, bundle: Path, rows: list[dict] | None = None) -> subprocess.CompletedProcess[str]:
        environment = {} if rows is None else {"FAKE_SENTRY_EXPLORE_ROWS": json.dumps(rows)}
        return self.run_helper("search_related_errors.sh", "--bundle", str(bundle),
                               "--out", str(self.root / "related.json"), extra_environment=environment)

    def searches(self) -> list[tuple[str, str]]:
        """Each explore call's query and period."""
        return [(call[call.index("--query") + 1], call[call.index("--period") + 1])
                for call in self.calls("sentry") if call[:1] == ["explore"]]

    def test_bundle_search_lists_the_members_errors_nearest_the_submission(self) -> None:
        rows = [{"project": "screenr-ios", "issue": "SCREENR-IOS-ABC", "title": "Earlier \x1b[2Jfailure",
                 "timestamp": "2026-11-09T23:47:55+00:00", "request_id": "request-2"},
                {"project": "screenr-ios", "issue": "SCREENR-IOS-DEF", "title": "Later failure",
                 "timestamp": "2026-11-09T23:49:30+00:00", "request_id": None}]

        result = self.bundle_search(self.feedback_bundle(), rows)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.searches(), [("project:[screenr-ios,screenr-server] user.id:user-7", self.NARROW)])
        self.assertIn("Feedback sent at 2026-11-09T23:50:00.123Z\n"
                      "Member's errors: user.id:user-7, the same member\n"
                      f"  Window: {self.NARROW}\n"
                      "  Matched 2 events, nearest the submission first:\n"
                      "    -0m30s  2026-11-09T23:49:30+00:00  screenr-ios  SCREENR-IOS-DEF  Later failure"
                      "  request_id=none\n"
                      "    -2m05s  2026-11-09T23:47:55+00:00  screenr-ios  SCREENR-IOS-ABC  Earlier ?[2Jfailure"
                      "  request_id=request-2\n"
                      "Failed calls' errors: the log tails record no failed API call in the wider window\n",
                      result.stdout)
        saved = json.loads((self.root / "related.json").read_text())
        self.assertEqual(saved["member"]["periods"], [self.NARROW])
        self.assertEqual([row["issue"] for row in saved["member"]["data"]], ["SCREENR-IOS-ABC", "SCREENR-IOS-DEF"])
        self.assertIsNone(saved["failed_calls"])

    def test_bundle_search_widens_an_empty_window(self) -> None:
        result = self.bundle_search(self.feedback_bundle(), rows=[])

        self.assertEqual(result.returncode, 0, result.stderr)
        query = "project:[screenr-ios,screenr-server] user.id:user-7"
        self.assertEqual(self.searches(), [(query, self.NARROW), (query, self.WIDE)])
        self.assertIn(f"  Window: {self.NARROW}, then {self.WIDE}\n  Matched 0 events\n", result.stdout)

    def test_bundle_search_covers_a_signed_out_release_and_the_tails_failed_calls(self) -> None:
        app = (request_line("2026-11-09T23:10:00.000Z", "request-0", status=500)
               + request_line("2026-11-09T23:25:00.000Z", "request-3", outcome="failed")
               + request_line("2026-11-09T23:30:00.000Z", "request-1", status=200)
               + request_line("2026-11-09T23:45:00.000Z", "request-2", status=503)
               + request_line("2026-11-09T23:46:00.000Z", "bad id] OR user.id:x", status=500)
               + request_line("2026-11-09T23:47:00.000Z", "request-2", status=503))
        notifications = request_line("2026-11-09T23:48:00.000Z", "request-5", status=404)

        result = self.bundle_search(self.feedback_bundle(user=None, app=app, notifications=notifications))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.searches(), [
            ("project:[screenr-ios,screenr-server] release:com.artisanalsoftware.Screenr@1.0+5", self.NARROW),
            ("project:[screenr-ios,screenr-server] request_id:[request-3,request-2,request-5]", self.WIDE)])
        self.assertIn("Member's errors: release:com.artisanalsoftware.Screenr@1.0+5, release-wide since the member "
                      "was signed out\n", result.stdout)
        self.assertIn("Failed calls' errors: request_id:[request-3,request-2,request-5]\n"
                      f"  Window: {self.WIDE}\n  Matched 1 events", result.stdout)
        self.assertIn("  Skipped 1 request ID that a search cannot hold\n", result.stdout)
        saved = json.loads((self.root / "related.json").read_text())
        self.assertEqual(saved["failed_calls"]["period"], self.WIDE)

    def test_bundle_search_holds_the_latest_failed_calls_that_fit_in_one_query(self) -> None:
        # A screen polls every 3 seconds without backing off, so an outage fills the tails with failed calls,
        # and Sentry refused a query of 200 request IDs.
        request_ids = [str(uuid.UUID(int=number)) for number in range(120)]
        app = "".join(request_line(f"2026-11-09T23:{29 + number // 6}:{number % 6 * 10:02d}.000Z", request_id,
                                   outcome="failed")
                      for number, request_id in enumerate(request_ids))

        result = self.bundle_search(self.feedback_bundle(app=app))

        self.assertEqual(result.returncode, 0, result.stderr)
        query = self.searches()[1][0]
        searched = query.removeprefix("project:[screenr-ios,screenr-server] request_id:[").removesuffix("]")
        self.assertLess(len(query), 4000)
        kept = searched.split(",")
        self.assertTrue(0 < len(kept) < len(request_ids))
        self.assertEqual(kept, request_ids[-len(kept):])
        left_out = len(request_ids) - len(kept)
        self.assertIn(f"  Left out the {left_out} earliest request IDs, which would make the search too long\n",
                      result.stdout)
        saved = json.loads((self.root / "related.json").read_text())
        self.assertEqual(saved["left_out_request_ids"], left_out)

    def test_bundle_search_rejects_bad_arguments_and_bundles_before_requests(self) -> None:
        bundle = self.feedback_bundle()
        for arguments, diagnostic in (
                (("--bundle", str(bundle), "--period", "90d", "--out", str(self.root / "a.json")), "drop --period"),
                (("--bundle", str(bundle)), "Usage: search_related_errors.sh"),
                (("--bundle", str(self.root / "missing"), "--out", str(self.root / "b.json")), "no feedback event")):
            with self.subTest(arguments=arguments):
                result = self.run_helper("search_related_errors.sh", *arguments)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
        (bundle / "events.json").write_text(json.dumps({"data": [{"dateCreated": "2026-11-09T23:50:00Z"}]}))
        result = self.bundle_search(bundle)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("neither a user ID nor a release", result.stderr)
        self.assertEqual(self.calls(), [])
        self.assertFalse((self.root / "related.json").exists())


class ServerJournalTests(SentryHelperTests):
    def journal(self, *arguments: str, output: Path | None = None, **environment: str):
        output = output or self.root / "journal.txt"
        return output, self.run_helper(
            "fetch_server_journal.py", "--host", "root@example.invalid", "--since", "2026-11-08T20:00:00Z",
            "--until", "2026-11-08T20:30:00Z", "--out", str(output), *arguments,
            extra_environment={"FAKE_SSH_OUTPUT": JOURNAL, **environment})

    def test_journal_window_is_saved_and_counted_without_printing_lines(self) -> None:
        output, result = self.journal("--request-id", "request-1")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(output.read_text(), JOURNAL.split("--- window ---\n", 1)[1])
        self.assertIn("Oldest kept screenr-web line: 2026-10-20T19:59:59.000001+00:00\n", result.stdout)
        self.assertIn("Oldest kept screenr-worker line: 2026-11-08T19:59:59.000001+00:00\n", result.stdout)
        self.assertNotIn("earlier", result.stdout)
        self.assertIn("Lines in window: 5; failure lines: 3", result.stdout)
        self.assertIn("    request failed: 2\n    worker failed: 1\n", result.stdout)
        self.assertIn("Failure lines for request request-1: 1\n    request failed: 1\n", result.stdout)
        self.assertNotIn("DatabaseError", result.stdout + result.stderr)

    def test_journal_reads_only_the_screenr_units_in_batch_mode(self) -> None:
        _, result = self.journal()

        self.assertEqual(result.returncode, 0, result.stderr)
        [call] = self.calls("ssh")
        self.assertEqual(call[:5], ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "root@example.invalid"])
        [remote] = call[5:]
        # Both log to Screenr's namespace; "+" adds the main journal, with their lines from before it. Each
        # unit's oldest line matches only its own lines, not systemd's messages about it.
        journal = "journalctl --namespace=+screenr-web --no-pager -q -o short-iso-precise"
        self.assertEqual(remote, f"echo '--- screenr-web ---'; {journal} _SYSTEMD_UNIT=screenr-web.service | head -n 1; "
                                 f"echo '--- screenr-worker ---'; {journal} _SYSTEMD_UNIT=screenr-worker.service "
                                 f"| head -n 1; echo '--- window ---'; {journal} -u screenr-web -u screenr-worker "
                                 "--since 2026-11-08T20:00:00Z --until 2026-11-08T20:30:00Z")

    def test_journal_says_which_units_lost_the_windows_earlier_lines(self) -> None:
        web = "--- screenr-web ---\n2026-10-20T19:59:59.000001+00:00 host node[1]: Ready\n"
        for index, (worker, lost) in enumerate((
                ("2026-11-08T20:10:00.000001+00:00 host node[2]: Worker started\n",
                 "Oldest kept screenr-worker line: 2026-11-08T20:10:00.000001+00:00\n"),
                ("", "Oldest kept screenr-worker line: none; the journal has no lines for it\n"))):
            with self.subTest(worker=worker):
                output, result = self.journal(output=self.root / f"journal-{index}.txt",
                                              FAKE_SSH_OUTPUT=f"{web}--- screenr-worker ---\n{worker}--- window ---\n")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(lost + "    The window starts before it, so its earlier screenr-worker lines are gone.\n",
                              result.stdout)
                self.assertNotIn("earlier screenr-web lines", result.stdout)
                self.assertIn("Lines in window: 0; failure lines: 0", result.stdout)
                self.assertEqual(output.read_text(), "")

    def test_journal_rejects_unsafe_values_before_connecting(self) -> None:
        cases = (
            ("--host", "-oProxyCommand=touch", "USER@HOST"),
            ("--host", "root@host;reboot", "USER@HOST"),
            ("--since", "2026-11-08 20:00:00", "UTC time"),
            ("--since", "2026-11-08T20:00:00Z;reboot", "UTC time"),
            ("--request-id", "request-1'; reboot; '", "request ID"),
        )
        for option, value, diagnostic in cases:
            with self.subTest(option=option, value=value):
                arguments = {"--host": "root@example.invalid", "--since": "2026-11-08T20:00:00Z",
                             "--until": "2026-11-08T20:30:00Z", "--out": str(self.root / "journal.txt")}
                arguments[option] = value
                result = self.run_helper("fetch_server_journal.py",
                                         *[f"{name}={given}" for name, given in arguments.items()])
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
        _, result = self.journal("--until", "2026-11-08T19:00:00Z")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--since must come before --until", result.stderr)
        self.assertEqual(self.calls("ssh"), [])

    def test_journal_keeps_an_existing_output_file(self) -> None:
        output = self.root / "journal.txt"
        output.write_text("earlier")

        _, result = self.journal(output=output)

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must not already exist", result.stderr)
        self.assertEqual(output.read_text(), "earlier")
        self.assertEqual(self.calls("ssh"), [])

    def test_journal_failures_stop_without_an_output_file(self) -> None:
        for index, (environment, diagnostic) in enumerate((
                ({"FAKE_SSH_EXIT": "255"}, "exit status 255"),
                ({"FAKE_SSH_OUTPUT": "partial reply\n"}, "no window separator"),
                ({"FAKE_SSH_OUTPUT": "garbled\n--- window ---\n"}, "no readable time"),
                ({"FAKE_SSH_OUTPUT": "--- screenr-web ---\ngarbled\n--- screenr-worker ---\n--- window ---\n"},
                 "no readable time"),
                ({"FAKE_SSH_OUTPUT": "--- screenr-web ---\n--- window ---\n"}, "no readable time"))):
            with self.subTest(environment=environment):
                output, result = self.journal(output=self.root / f"journal-{index}.txt", **environment)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse(output.exists())

    def test_help_gives_the_window_the_output_and_the_summary(self) -> None:
        result = self.run_helper("fetch_server_journal.py", "--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        for term in ("--host USER@HOST", "--since TIME", "--out FILE", "--request-id ID", "journalctl",
                     "must not exist", "oldest line", "never prints a journal line",
                     "docs/deployment.md#failure-logs"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


def log_line(time: str, message: str, level: str = "info", category: str = "app", launch: str = "launch-2",
             **fields: object) -> str:
    """One synthetic line of the app's log file, as ios/README.md#logging describes it."""
    return json.dumps({"time": time, "level": level, "category": category, "message": message,
                       "launch": launch, "fields": fields}, sort_keys=True) + "\n"


def request_line(time: str, request_id: str, level: str = "info", **outcome: object) -> str:
    return log_line(time, "Request finished", level, "api", method="GET", route="/api/screenr/screen",
                    request_id=request_id, duration_ms=120, **outcome)


class LogTailSummaryTests(SentryHelperTests):
    def summarize(self, files: dict[str, str], *arguments: str) -> subprocess.CompletedProcess[str]:
        paths = []
        for name, body in files.items():
            path = self.root / name
            path.write_text(body)
            paths.append(str(path))
        return self.run_helper("summarize_log_tails.py", *arguments, *paths)

    def test_summary_marks_the_feedback_launch_and_lists_the_window_and_its_failed_calls(self) -> None:
        tail = (log_line("2026-11-09T22:00:00.000Z", "Registered for pushes", launch="launch-1")
                + request_line("2026-11-09T23:40:30.000Z", "request-1", status=200)
                + request_line("2026-11-09T23:45:00.250Z", "request-2", "warning", status=503)
                + request_line("2026-11-09T23:46:00.000Z", "request-3", "warning", outcome="failed")
                + request_line("2026-11-09T23:47:00.000Z", "request-4", status=404)
                + log_line("2026-11-09T23:49:59.500Z", "Sending feedback", screenshots=1)
                + log_line("2026-11-09T23:52:00.000Z", "Registered for pushes"))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("app.ndjson: 7 lines, 0 unreadable\n", result.stdout)
        self.assertIn("its last line is 2 min after the feedback", result.stdout)
        self.assertIn("    launch-1  2026-11-09T22:00:00.000Z to 2026-11-09T22:00:00.000Z  1 lines\n", result.stdout)
        self.assertIn("    launch-2  2026-11-09T23:40:30.000Z to 2026-11-09T23:52:00.000Z  6 lines"
                      "  <- the feedback's launch\n", result.stdout)
        self.assertIn("Sending feedback: 2026-11-09T23:49:59.500Z, 0.5 s before the feedback", result.stdout)
        self.assertIn("Window 2026-11-09T23:40:00.000Z to 2026-11-09T23:51:00.000Z: 5 lines (info 3, warning 2)",
                      result.stdout)
        self.assertIn("    2026-11-09T23:45:00.250Z  warning  api  Request finished  duration_ms=120 method=GET "
                      "request_id=request-2 route=/api/screenr/screen status=503\n", result.stdout)
        window = result.stdout.split("  Window ", 1)[1]
        self.assertNotIn("22:00:00", window)
        self.assertNotIn("23:52:00", window)
        failures = window.split("Failed API calls in the window: 3\n", 1)[1]
        self.assertEqual(failures, (
            "    2026-11-09T23:45:00.250Z  GET /api/screenr/screen  status 503  request_id=request-2\n"
            "    2026-11-09T23:46:00.000Z  GET /api/screenr/screen  no answer  request_id=request-3\n"
            "    2026-11-09T23:47:00.000Z  GET /api/screenr/screen  status 404  request_id=request-4\n"))

    def test_summary_counts_unreadable_lines_and_neutralizes_control_characters(self) -> None:
        tail = ("not json\n[]\n" + json.dumps({"time": "yesterday", "message": "skipped line"}) + "\n\n"
                + log_line("2026-11-09T23:49:00.000Z", "Shown \x1b[2J", detail="x" * 300))

        result = self.summarize({"app.ndjson": tail}, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("app.ndjson: 1 lines, 3 unreadable", result.stdout)
        self.assertNotIn("\x1b", result.stdout)
        self.assertIn("Shown ?[2J", result.stdout)
        self.assertIn(f"detail={'x' * 200}…", result.stdout)
        self.assertNotIn("x" * 201, result.stdout)
        self.assertNotIn("not json", result.stdout)
        self.assertNotIn("skipped line", result.stdout)

    def test_summary_shows_each_file_and_how_far_an_old_tail_is_from_the_feedback(self) -> None:
        files = {"app.ndjson": log_line("2026-11-09T20:50:00.000Z", "Registered for pushes"),
                 "notifications.ndjson": ""}

        result = self.summarize(files, "--at", "2026-11-09T23:50:00Z")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("its last line is 3.0 h before the feedback", result.stdout)
        self.assertIn("Sending feedback: not in this log", result.stdout)
        self.assertIn("0 lines\n  Failed API calls in the window: 0\nnotifications.ndjson: 0 lines, 0 unreadable\n",
                      result.stdout)

        widened = self.summarize(files, "--at", "2026-11-09T23:50:00Z", "--before", "240")
        self.assertIn(": 1 lines (info 1)", widened.stdout)

    def test_summary_rejects_bad_times_and_missing_files(self) -> None:
        existing = self.root / "app.ndjson"
        existing.write_text("")
        for arguments, diagnostic in (
                (("--at", "2026-11-09 23:50:00", str(existing)), "expected a time with a zone"),
                (("--at", "2026-13-09T23:50:00Z", str(existing)), "expected a time with a zone"),
                (("--at", "2026-11-09T23:50:00Z", "--before", "-5", str(existing)), "expected minutes"),
                (("--at", "2026-11-09T23:50:00Z", str(self.root / "missing.ndjson")), "no such log tail")):
            with self.subTest(arguments=arguments):
                result = self.run_helper("summarize_log_tails.py", *arguments)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn("Traceback", result.stderr)

    def test_help_gives_the_tails_the_window_and_the_summary(self) -> None:
        result = self.run_helper("summarize_log_tails.py", "--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        for term in ("--at TIME", "--before MINUTES", "ios/README.md#logging", "how far its last line",
                     "Sending feedback", "4xx or 5xx", "control characters", "out of GitHub"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


SCREENR_UUID = "0A1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D"
KERNEL = "libsystem_kernel.dylib"
DEBUG_FILES = [{"id": "exe-1", "objectName": "Screenr", "data": {"type": "exe", "features": ["symtab", "unwind"]}},
               {"id": "../escape", "objectName": "Screenr", "data": {"type": "dbg", "features": ["debug"]}},
               {"id": "dsym-1", "objectName": "Screenr",
                "data": {"type": "dbg", "features": ["unwind", "symtab", "debug"]}}]
FUNCTIONS = {"0x2000": "main (in Screenr) (ScreenrApp.swift:0)",
             "0x4000": "FeedView.body.getter (in Screenr) (FeedView.swift:42)"}
# Device metadata that the summary must never print.
DEVICE = {"appVersion": "9.9", "appBuildVersion": "99", "deviceType": "iPhone99,9",
          "osVersion": "iPhone OS 99.0 (99A999)", "regionFormat": "ZZ", "platformArchitecture": "arm64e"}


def binary_uuid(binary: str) -> str:
    """A synthetic binary's UUID, in MetricKit's uppercase form."""
    return SCREENR_UUID if binary == "Screenr" else str(uuid.uuid5(uuid.NAMESPACE_URL, binary)).upper()


def mx_frame(binary: str, offset: int, samples: int | None, *callees: object) -> dict:
    """One frame of a synthetic call stack tree, in the format Apple documents for MXCallStackTree."""
    frame: dict = {"binaryUUID": binary_uuid(binary), "offsetIntoBinaryTextSegment": offset, "binaryName": binary,
                   "address": 0x1_0000_0000 + offset}
    if samples is not None:
        frame["sampleCount"] = samples
    if callees:
        frame["subFrames"] = list(callees)
    return frame


def unnamed(stack: tuple[bool, list], *binaries: str) -> tuple[bool, list]:
    """A copy of a synthetic call stack whose frames in the binaries given name only their UUID, as MetricKit
    sometimes sends Screenr's frames, and the kernel's."""
    def frame(original: dict) -> dict:
        copy = {key: value for key, value in original.items()
                if key != "subFrames" and not (key == "binaryName" and value in binaries)}
        if "subFrames" in original:
            copy["subFrames"] = [frame(callee) for callee in original["subFrames"]]
        return copy

    attributed, roots = stack
    return attributed, [frame(root) for root in roots]


def mx_diagnostic(*stacks: tuple[bool, list], per_thread: bool = True, **metadata: str) -> dict:
    """One synthetic diagnostic's jsonRepresentation(), as sentry-cocoa attaches it."""
    return {"diagnosticMetaData": {**DEVICE, **metadata},
            "callStackTree": {"callStackPerThread": per_thread,
                              "callStacks": [{"threadAttributed": attributed, "callStackRootFrames": roots}
                                             for attributed, roots in stacks]}}



def ios27_report(result: str, *stacks: tuple[bool, list], per_thread: bool = True, **measurements: object) -> dict:
    """One synthetic DiagnosticReport as sentry-cocoa 9.33.0 and later attach it on iOS 27: MetricKit's Codable
    form, with the result under a key such as hangDiagnostic, frames without names, and binaryInfo naming them."""
    names: dict[str, str] = {}

    def frame(legacy: dict) -> dict:
        names[legacy["binaryUUID"]] = legacy["binaryName"]
        converted = {key: value for key, value in legacy.items() if key not in ("binaryName", "subFrames")}
        return {**converted, "subFrames": [frame(callee) for callee in legacy.get("subFrames", [])]}

    threads = [{"threadAttributed": attributed, "rootFrames": [frame(root) for root in roots]}
               for attributed, roots in stacks]
    environment = {"applicationVersion": DEVICE["appVersion"], "applicationBuildVersion": DEVICE["appBuildVersion"],
                   "deviceType": DEVICE["deviceType"], "regionFormat": DEVICE["regionFormat"],
                   "osVersion": {"platform": "iOS", "number": "99.0", "buildNumber": "99A999"},
                   "platformArchitecture": "arm64e", "bundleIdentifier": "com.example.private",
                   "isTestFlightApp": False, "lowPowerModeEnabled": False, "signpostData": [], "states": []}
    return {"version": "2.0.0", "timeRange": {"begin": 786_000_000, "end": 786_000_060}, "environment": environment,
            result: {**measurements, "callStackTree": {
                "callStackPerThread": per_thread, "callStackThreads": threads,
                "binaryInfo": [{"uuid": identifier, "name": name} for identifier, name in names.items()]}}}

# A hang's main thread: Screenr's main calls UIKit, which spends 70 samples in a Screenr view, whose
# rendering calls back into it for 10, and 30 waiting in the run loop.
MAIN_THREAD = (True, [mx_frame("dyld", 0x1000, 100, mx_frame("Screenr", 0x2000, 100, mx_frame(
    "UIKitCore", 0x3000, 100,
    mx_frame("Screenr", 0x4000, 70, mx_frame("SwiftUI", 0x5000, 70, mx_frame("Screenr", 0x6000, 60),
                                             mx_frame("Screenr", 0x4000, 10))),
    mx_frame("CoreFoundation", 0x7000, 30, mx_frame("libsystem_kernel.dylib", 0x8000, 25)))))])
WAITING_THREAD = (False, [mx_frame("libsystem_pthread.dylib", 0x100, 40,
                                   mx_frame("libsystem_kernel.dylib", 0x200, 40))])
MAIN_SUMMARY = (
    "  Thread 0, attributed: 100 samples, 9 frames\n"
    "    Samples by binary, in its own frames and anywhere on the stack:\n"
    "      Screenr  70 own, 100 on the stack\n"
    "      libsystem_kernel.dylib  25 own, 25 on the stack\n"
    "      CoreFoundation  5 own, 30 on the stack\n"
    "      UIKitCore  0 own, 100 on the stack\n"
    "      dyld  0 own, 100 on the stack\n"
    "      SwiftUI  0 own, 70 on the stack\n"
    "    Heaviest path, outermost first, 6 frames:\n"
    "        0  dyld  0x1000  100\n"
    "        1  Screenr  0x2000  100{main}\n"
    "        2  UIKitCore  0x3000  100\n"
    "        3  Screenr  0x4000  70{body}\n"
    "        4  SwiftUI  0x5000  70\n"
    "        5  Screenr  0x6000  60\n"
    "    Screenr frames, 3 offsets, most samples on the stack first:\n"
    "      0x2000  100 on the stack, 0 own{main}\n"
    "      0x4000  70 on the stack, 10 own{body}\n"
    "      0x6000  60 on the stack, 60 own\n")
SYMBOLS = {"main": "  main (ScreenrApp.swift:0)", "body": "  FeedView.body.getter (FeedView.swift:42)"}
OFFSETS_ONLY = {"main": "", "body": ""}


class MetricKitDiagnosticTests(SentryHelperTests):
    def summarize(self, document: object, *arguments: str, name: str = "MXDiagnosticPayload.json",
                  **environment: str) -> subprocess.CompletedProcess[str]:
        path = self.root / name
        path.write_bytes(document if isinstance(document, bytes) else json.dumps(document).encode())
        environment = {"FAKE_SENTRY_DSYMS": json.dumps(DEBUG_FILES), "FAKE_ATOS_FUNCTIONS": json.dumps(FUNCTIONS),
                       **environment}
        return self.run_helper("summarize_metrickit_diagnostic.py", *arguments, str(path),
                               extra_environment=environment)

    def test_summary_shows_each_thread_its_heaviest_path_and_screenr_frames_with_symbols(self) -> None:
        result = self.summarize(mx_diagnostic(MAIN_THREAD, WAITING_THREAD, hangDuration="9.9 sec"))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, (
            "MXDiagnosticPayload.json: 1 diagnostic\n"
            "Symbols for Screenr 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d: Sentry's debug file dsym-1, a dSYM; "
            "atos placed 2 of 3 offsets\n"
            "Diagnostic 1 of 1, hang: 2 call stacks, one per thread\n"
            + MAIN_SUMMARY.format(**SYMBOLS) +
            "  Thread 1: 40 samples, 2 frames\n"
            "    Samples by binary, in its own frames and anywhere on the stack:\n"
            "      libsystem_kernel.dylib  40 own, 40 on the stack\n"
            "      libsystem_pthread.dylib  0 own, 40 on the stack\n"
            "    Heaviest path, outermost first, 2 frames:\n"
            "        0  libsystem_pthread.dylib  0x100  40\n"
            "        1  libsystem_kernel.dylib  0x200  40\n"
            "    Screenr frames: none\n"))
        endpoint = "projects/artisanal-software/screenr-ios/files/dsyms/"
        self.assertEqual(self.calls("sentry"), [
            ["api", f"{endpoint}?debug_id=0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "--json"],
            ["api", f"{endpoint}?id=dsym-1"]])
        [atos] = self.calls("atos")
        self.assertEqual(atos[0], "-o")
        self.assertEqual(atos[2:], ["-offset", "0x2000", "0x4000", "0x6000"])
        self.assertEqual(Path(atos[1]).name, "Screenr")
        self.assertFalse(Path(atos[1]).exists(), "the downloaded debug file outlived the run")
        for value in (*DEVICE.values(), "9.9 sec"):
            self.assertNotIn(value, result.stdout)

    def test_an_executable_symbolicates_when_sentry_holds_no_dsym(self) -> None:
        executable = {"id": 7, "data": {"type": "exe", "features": ["symtab"]}}
        result = self.summarize(mx_diagnostic(MAIN_THREAD), FAKE_SENTRY_DSYMS=json.dumps([executable]))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Sentry's debug file 7, an executable with only its symbol table; atos placed 2 of 3 offsets\n",
                      result.stdout)
        self.assertIn(MAIN_SUMMARY.format(**SYMBOLS), result.stdout)

    def test_an_offset_that_atos_answers_with_its_address_stays_unplaced(self) -> None:
        # atos answers an offset that no named function covers with its address: alone, or, from an executable
        # that marks where a nameless function starts, with its distance from that start.
        executable = [{"id": "exe-1", "data": {"type": "exe", "features": ["symtab"]}}]
        for answer, debug_files, source in (
                ("0x0000000100006000 (in Screenr)", DEBUG_FILES, "dsym-1, a dSYM"),
                ("0x0000000100006000 (in Screenr) + 24", executable,
                 "exe-1, an executable with only its symbol table")):
            with self.subTest(answer=answer):
                functions = {**FUNCTIONS, "0x6000": answer}
                result = self.summarize(mx_diagnostic(MAIN_THREAD), FAKE_SENTRY_DSYMS=json.dumps(debug_files),
                                        FAKE_ATOS_FUNCTIONS=json.dumps(functions))

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"Sentry's debug file {source}; atos placed 2 of 3 offsets\n", result.stdout)
                self.assertIn(MAIN_SUMMARY.format(**SYMBOLS), result.stdout)
                self.assertNotIn("0x0000000100006000", result.stdout)

    def test_absent_symbols_show_offsets_and_say_why(self) -> None:
        no_atos = self.root / "no-atos"
        no_atos.mkdir()
        cases = (
            ("no debug file", (), {"FAKE_SENTRY_DSYMS": "[]"}, "Sentry holds no debug file for it", 1),
            ("unsafe IDs only", (), {"FAKE_SENTRY_DSYMS": json.dumps(DEBUG_FILES[1:2])},
             "Sentry holds no debug file for it", 1),
            ("refused list", (), {"FAKE_SENTRY_API_MATCH": "/files/dsyms/", "FAKE_SENTRY_API_MODE": "http"},
             "Sentry's debug file list is unreadable: Sentry API returned HTTP 403", 1),
            ("garbled list", (), {"FAKE_SENTRY_API_MATCH": "/files/dsyms/", "FAKE_SENTRY_API_MODE": "json"},
             "Sentry's debug file list is not JSON", 1),
            ("failed list", (), {"FAKE_SENTRY_API_MATCH": "/files/dsyms/", "FAKE_SENTRY_API_MODE": "exit"},
             "listing Sentry's debug files failed with exit status 1: synthetic CLI failure", 1),
            ("failed download", (), {"FAKE_SENTRY_DSYM_EXIT": "3"},
             "downloading Sentry's debug file dsym-1 failed with exit status 3: synthetic download failure", 2),
            ("not Mach-O", (), {"FAKE_SENTRY_DSYM_HEX": b'{"'.hex()},
             "Sentry's debug file dsym-1 is not a Mach-O file", 2),
            ("no atos", (), {"PATH": str(no_atos)}, "atos is not on PATH; it comes with Xcode", 0),
            ("offline", ("--offline",), {}, "not looked up with --offline", 0),
        )
        for name, arguments, environment, reason, sentry_calls in cases:
            with self.subTest(name):
                self.call_log.unlink(missing_ok=True)
                result = self.summarize(mx_diagnostic(MAIN_THREAD), *arguments, **environment)

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"Symbols for Screenr 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d: unavailable, {reason}; "
                              "showing offsets only\n", result.stdout)
                self.assertIn(MAIN_SUMMARY.format(**OFFSETS_ONLY), result.stdout)
                self.assertEqual(len(self.calls("sentry")), sentry_calls)
                self.assertEqual(self.calls("atos"), [])
                self.assertNotIn("Traceback", result.stderr)

    def test_a_whole_payload_shows_each_diagnostic_and_stacks_that_mix_threads(self) -> None:
        document = {"timeStampBegin": "2026-11-09 23:00:00", "timeStampEnd": "2026-11-10 23:00:00",
                    "cpuExceptionDiagnostics": [mx_diagnostic(WAITING_THREAD, per_thread=False, totalCPUTime="9 min")],
                    "hangDiagnostics": [mx_diagnostic(MAIN_THREAD, hangDuration="9.9 sec")]}

        result = self.summarize(document)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith(
            "MXDiagnosticPayload.json: 2 diagnostics\n"
            "Symbols for Screenr 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d: Sentry's debug file dsym-1, a dSYM; "
            "atos placed 2 of 3 offsets\n"
            "Diagnostic 1 of 2, hang: 1 call stack, one per thread\n"
            + MAIN_SUMMARY.format(**SYMBOLS) +
            "Diagnostic 2 of 2, CPU exception: 1 call stack, all threads together\n"
            "  Call stack 0: 40 samples, 2 frames\n"), result.stdout)
        self.assertEqual(len(self.calls("atos")), 1)

    def test_an_ios_27_report_summarizes_like_the_diagnostic_earlier_sdks_attached(self) -> None:
        report = ios27_report("hangDiagnostic", MAIN_THREAD, WAITING_THREAD, hangDuration={"value": 9.9, "unit": "s"})

        result = self.summarize(report, name="DiagnosticReport.json")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, (
            "DiagnosticReport.json: 1 diagnostic\n"
            "Symbols for Screenr 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d: Sentry's debug file dsym-1, a dSYM; "
            "atos placed 2 of 3 offsets\n"
            "Diagnostic 1 of 1, hang: 2 call stacks, one per thread\n"
            + MAIN_SUMMARY.format(**SYMBOLS) +
            "  Thread 1: 40 samples, 2 frames\n"
            "    Samples by binary, in its own frames and anywhere on the stack:\n"
            "      libsystem_kernel.dylib  40 own, 40 on the stack\n"
            "      libsystem_pthread.dylib  0 own, 40 on the stack\n"
            "    Heaviest path, outermost first, 2 frames:\n"
            "        0  libsystem_pthread.dylib  0x100  40\n"
            "        1  libsystem_kernel.dylib  0x200  40\n"
            "    Screenr frames: none\n"))
        for value in (*DEVICE.values(), "99A999", "com.example.private"):
            self.assertNotIn(value, result.stdout)

    def test_an_ios_27_report_names_its_kind_from_its_result(self) -> None:
        for result_key, kind in (("cpuExceptionDiagnostic", "CPU exception"),
                                 ("memoryExceptionDiagnostic", "memoryException")):
            with self.subTest(kind=kind):
                report = ios27_report(result_key, WAITING_THREAD, per_thread=False)
                result = self.summarize(report, "--offline", name="DiagnosticReport.json")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"Diagnostic 1 of 1, {kind}: 1 call stack, all threads together\n"
                              "  Call stack 0: 40 samples, 2 frames\n", result.stdout)

    def test_an_ios_27_binary_name_is_neutralized_and_an_unnamed_binary_stays_unnamed(self) -> None:
        report = ios27_report("hangDiagnostic", (True, [mx_frame("Hostile\x1b[2J", 0x10, 5)]),
                              (False, [mx_frame("Lost", 0x20, 3)]))
        info = report["hangDiagnostic"]["callStackTree"]["binaryInfo"]
        info[:] = [entry for entry in info if entry["name"] != "Lost"] + ["not an entry", {"uuid": "bad", "name": "X"}]

        result = self.summarize(report, "--offline", name="DiagnosticReport.json")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("      Hostile?[2J  5 own, 5 on the stack\n", result.stdout)
        self.assertIn("      (no binary)  3 own, 3 on the stack\n", result.stdout)
        self.assertNotIn("\x1b", result.stdout)

    def test_screenr_frames_that_name_only_their_uuid_are_found_by_sentrys_debug_files(self) -> None:
        # Sentry holds Screenr's debug files but none for the kernel, whose frames stay unnamed.
        report = ios27_report("hangDiagnostic", MAIN_THREAD)
        info = report["hangDiagnostic"]["callStackTree"]["binaryInfo"]
        info[:] = [entry for entry in info if entry["name"] not in ("Screenr", KERNEL)]
        for name, document, kind in (
                ("MXDiagnosticPayload.json", mx_diagnostic(unnamed(MAIN_THREAD, "Screenr", KERNEL)), "unknown kind"),
                ("DiagnosticReport.json", report, "hang")):
            with self.subTest(name=name):
                self.call_log.unlink(missing_ok=True)
                result = self.summarize(document, name=name,
                                        FAKE_SENTRY_DSYMS=json.dumps({SCREENR_UUID.lower(): DEBUG_FILES}))

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, (
                    f"{name}: 1 diagnostic\n"
                    "Symbols for Screenr 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d, named by Sentry's debug files since "
                    "MetricKit named no binary: Sentry's debug file dsym-1, a dSYM; atos placed 2 of 3 offsets\n"
                    "Frames that name only a binary UUID: 1, in binaries Sentry holds no Screenr debug file for\n"
                    f"Diagnostic 1 of 1, {kind}: 1 call stack, one per thread\n"
                    + MAIN_SUMMARY.format(**SYMBOLS).replace(KERNEL, "(no binary)")))
                endpoint = "projects/artisanal-software/screenr-ios/files/dsyms/"
                kernel = binary_uuid(KERNEL).lower()
                self.assertCountEqual(self.calls("sentry"), [
                    ["api", f"{endpoint}?debug_id={kernel}", "--json"],
                    ["api", f"{endpoint}?debug_id=0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "--json"],
                    ["api", f"{endpoint}?id=dsym-1"]])
                self.assertNotIn(kernel, result.stdout.lower())

    def test_a_uuid_whose_debug_files_name_another_binary_stays_unnamed(self) -> None:
        share = [{"id": "share-1", "objectName": "ScreenrShare", "data": {"type": "dbg", "features": ["debug"]}}]

        result = self.summarize(mx_diagnostic(unnamed(MAIN_THREAD, "Screenr")), FAKE_SENTRY_DSYMS=json.dumps(share))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Symbols: no Screenr frame has both a binary UUID and an offset.\n"
                      "Frames that name only a binary UUID: 4, in binaries Sentry holds no Screenr debug file for\n",
                      result.stdout)
        self.assertIn("      (no binary)  70 own, 100 on the stack\n", result.stdout)
        self.assertIn("    Screenr frames: none\n", result.stdout)
        self.assertEqual(len(self.calls("sentry")), 1)
        self.assertEqual(self.calls("atos"), [])

    def test_a_frame_that_names_only_its_uuid_takes_the_name_another_frame_gives_it(self) -> None:
        document = {"hangDiagnostics": [mx_diagnostic(MAIN_THREAD),
                                        mx_diagnostic(unnamed(MAIN_THREAD, "Screenr", KERNEL))]}

        result = self.summarize(document)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, (
            "MXDiagnosticPayload.json: 2 diagnostics\n"
            "Symbols for Screenr 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d: Sentry's debug file dsym-1, a dSYM; "
            "atos placed 2 of 3 offsets\n"
            "Diagnostic 1 of 2, hang: 1 call stack, one per thread\n"
            + MAIN_SUMMARY.format(**SYMBOLS) +
            "Diagnostic 2 of 2, hang: 1 call stack, one per thread\n"
            + MAIN_SUMMARY.format(**SYMBOLS)))
        self.assertEqual(len(self.calls("sentry")), 2)

    def test_unmatched_frames_that_name_only_a_uuid_are_counted_without_their_uuids(self) -> None:
        no_sentry = self.root / "no-sentry"
        no_sentry.mkdir()
        cases = (
            (("--offline",), {}, "not looked up with --offline", 0),
            ((), {"SENTRY_BIN": "", "PATH": str(no_sentry)}, "the sentry CLI is not on PATH", 0),
            # A CLI error that repeats the request still hides the UUID.
            ((), {"FAKE_SENTRY_API_MATCH": "/files/dsyms/", "FAKE_SENTRY_API_MODE": "exit_echo"},
             "listing Sentry's debug files failed with exit status 1: synthetic CLI failure for "
             "projects/artisanal-software/screenr-ios/files/dsyms/?debug_id=UUID", 2),
        )
        for arguments, environment, reason, sentry_calls in cases:
            with self.subTest(reason=reason):
                self.call_log.unlink(missing_ok=True)
                result = self.summarize(mx_diagnostic(unnamed(MAIN_THREAD, "Screenr", KERNEL)), *arguments,
                                        **environment)

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("Symbols: no Screenr frame has both a binary UUID and an offset.\n"
                              f"Frames that name only a binary UUID: 5, unmatched, {reason}; "
                              "Screenr's frames may be among them\n", result.stdout)
                self.assertIn("      (no binary)  95 own, 100 on the stack\n", result.stdout)
                self.assertIn("    Screenr frames: none\n", result.stdout)
                self.assertEqual(len(self.calls("sentry")), sentry_calls)
                self.assertEqual(self.calls("atos"), [])
                for binary in ("Screenr", KERNEL):
                    self.assertNotIn(binary_uuid(binary).lower(), result.stdout.lower())

    def test_a_lone_diagnostic_names_its_kind_from_its_metadata(self) -> None:
        for metadata, kind in (({"writesCaused": "1 GB"}, "disk write exception"), ({}, "unknown kind")):
            with self.subTest(kind=kind):
                result = self.summarize(mx_diagnostic(WAITING_THREAD, **metadata))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"Diagnostic 1 of 1, {kind}: 1 call stack, one per thread\n", result.stdout)
                self.assertIn("Symbols: no Screenr frame has both a binary UUID and an offset.\n", result.stdout)
                self.assertEqual(self.calls(), [])

    def test_malformed_frames_are_counted_and_untrusted_names_neutralized(self) -> None:
        hostile = mx_frame("Hostile\x1b[2J", 0x10, 5)
        uncounted = mx_frame("Screenr", 0x20, None)
        document = mx_diagnostic((True, [mx_frame("dyld", 0x1, 5, hostile, uncounted, "not a frame",
                                                  {**mx_frame("Screenr", 0x30, 1), "subFrames": "bad"})]),
                                 (False, []), WAITING_THREAD)
        document["callStackTree"]["callStacks"][1] = "not a call stack"

        result = self.summarize(document, "--offline")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Diagnostic 1 of 1, unknown kind: 3 call stacks, one per thread\n"
                      "  Counted as 0 samples, frames without a sample count: 1\n"
                      "  Skipped unreadable call stacks: 1\n"
                      "  Skipped unreadable frames and their callees: 2\n"
                      "  Thread 0, attributed: 5 samples, 3 frames\n", result.stdout)
        self.assertIn("      Hostile?[2J  5 own, 5 on the stack\n", result.stdout)
        self.assertIn("      0x20  0 on the stack, 0 own\n", result.stdout)
        self.assertIn("  Thread 2: 40 samples, 2 frames\n", result.stdout)
        self.assertNotIn("\x1b", result.stdout)
        self.assertNotIn("0x30", result.stdout)

    def test_unreadable_files_stop_clearly_before_any_lookup(self) -> None:
        for document, diagnostic in (
                (b"not json", "is not readable JSON"),
                (b"\x80\x81 not UTF-8", "is not readable JSON"),
                (b"[" * 100_000, "is not readable JSON"),
                ([], "holds no MetricKit diagnostic"),
                ({"timeStampBegin": "2026-11-09 23:00:00"}, "holds no MetricKit diagnostic"),
                ({"hangDiagnostics": "bad"}, "has a hangDiagnostics that is not a list"),
                ({"hangDiagnostics": ["bad"]}, "has a diagnostic without a readable callStackTree"),
                ({"callStackTree": {"callStacks": "bad"}}, "has a diagnostic without a readable callStackTree"),
                ({"hangDiagnostic": "bad"}, "has a diagnostic without a readable callStackTree"),
                ({"hangDiagnostic": {"callStackTree": {"callStackThreads": "bad"}}},
                 "has a diagnostic without a readable callStackTree")):
            with self.subTest(document=repr(document)[:40]):
                result = self.summarize(document)
                self.assertEqual(result.returncode, 1)
                self.assertIn(diagnostic, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertEqual(result.stdout, "")
                self.assertEqual(self.calls(), [])

        result = self.run_helper("summarize_metrickit_diagnostic.py", str(self.root / "missing.json"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no such diagnostic", result.stderr)

    def test_help_gives_the_formats_and_the_output(self) -> None:
        result = self.run_helper("summarize_metrickit_diagnostic.py", "--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        for term in ("DiagnosticReport.json", "MXDiagnosticPayload.json", "attributed",
                     "offsetIntoBinaryTextSegment", "only by UUID", "<deduplicated_symbol>", "exits 1"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


class TrackingIssueTests(SentryHelperTests):
    def find(self, *arguments: str, issues: list[dict], **environment: str):
        pages = [{"data": {"repository": {"issues": {"nodes": issues[:2]}}}},
                 {"data": {"repository": {"issues": {"nodes": issues[2:]}}}}]
        return self.run_helper("find_tracking_issues.py", *arguments,
                               extra_environment={"FAKE_GH_OUTPUT": json.dumps(pages), **environment})

    def test_issue_matches_trusted_markers_and_links_and_reports_analysis(self) -> None:
        issues = [
            {"number": 1, "title": "Triage Sentry issue SCREENR-IOS-2", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-issue:123 -->\nIntake.", "author": ACTIONS_BOT},
            {"number": 2, "title": "Fix the hang", "state": "CLOSED", "stateReason": "COMPLETED",
             "body": "<!-- sentry-issue:123 -->\n" + FINDINGS, "author": OWNER},
            {"number": 3, "title": "Older analysis", "state": "CLOSED", "stateReason": "NOT_PLANNED",
             "body": "See https://artisanal-software.sentry.io/issues/123/.\n## Sentry closeout\n", "author": OWNER},
            {"number": 4, "title": "Another issue", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-issue:1234 -->\nhttps://artisanal-software.sentry.io/issues/1234/",
             "author": OWNER},
            {"number": 5, "title": "Planted", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-issue:123 -->\n" + FINDINGS, "author": STRANGER},
        ]

        result = self.find("--issue", "123", issues=issues)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, (
            "Tracking issues for Sentry issue 123 in jubishop/screenr:\n"
            "  #1  open  marker, not analyzed  Triage Sentry issue SCREENR-IOS-2\n"
            "  #2  closed (completed)  marker, analyzed  Fix the hang\n"
            "  #3  closed (not planned)  link only, analyzed before the marker  Older analysis\n"
            "Ignored #5, opened by stranger, who is neither the intake bot nor jubishop.\n"))
        [call] = self.calls("gh")
        self.assertEqual(call[:4], ["api", "graphql", "--paginate", "--slurp"])
        self.assertIn("owner=jubishop", call)
        self.assertIn("name=screenr", call)

    def test_feedback_matches_its_marker_and_intake_link(self) -> None:
        link = "https://artisanal-software.sentry.io/feedback/?feedbackSlug=screenr-ios%3A77&project=1"
        issues = [
            {"number": 7, "title": "Triage Sentry feedback SCREENR-IOS-1", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-feedback:screenr-ios:77 -->\n" + link, "author": ACTIONS_BOT},
            {"number": 8, "title": "Linked", "state": "OPEN", "stateReason": None,
             "body": f"- [SCREENR-IOS-1]({link})\n<!-- analyze-sentry-feedback-findings:start -->\n"
                     "<!-- analyze-sentry-feedback-findings:end -->", "author": OWNER},
            {"number": 9, "title": "Error issue", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-issue:77 -->", "author": OWNER},
            {"number": 10, "title": "Longer ID", "state": "OPEN", "stateReason": None,
             "body": link.replace("%3A77", "%3A778"), "author": OWNER},
        ]

        result = self.find("--feedback", "77", issues=issues)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("  #7  open  marker, not analyzed", result.stdout)
        self.assertIn("  #8  open  link only, analyzed", result.stdout)
        self.assertNotIn("#9", result.stdout)
        self.assertNotIn("#10", result.stdout)

    def test_repository_comes_from_gh_repo_and_its_owner_is_trusted(self) -> None:
        issues = [{"number": 1, "title": "Fork", "state": "OPEN", "stateReason": None,
                   "body": "<!-- sentry-issue:123 -->", "author": {"__typename": "User", "login": "Forker"}}]

        result = self.find("--issue", "123", issues=issues, GH_REPO="forker/screenr")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("in forker/screenr:\n  #1  open", result.stdout)

    def test_several_ids_share_one_issue_list(self) -> None:
        issues = [{"number": 1, "title": "First", "state": "OPEN", "stateReason": None,
                   "body": "<!-- sentry-issue:123 -->", "author": ACTIONS_BOT},
                  {"number": 2, "title": "Second", "state": "OPEN", "stateReason": None,
                   "body": "<!-- sentry-issue:456 -->", "author": ACTIONS_BOT}]

        result = self.find("--issue", "123", "456", "789", issues=issues)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, (
            "Tracking issues for Sentry issue 123 in jubishop/screenr:\n  #1  open  marker, not analyzed  First\n"
            "Tracking issues for Sentry issue 456 in jubishop/screenr:\n  #2  open  marker, not analyzed  Second\n"
            "Tracking issues for Sentry issue 789 in jubishop/screenr:\n  none\n"))
        self.assertEqual(len(self.calls("gh")), 1)

    def test_states_name_one_trusted_issue_per_id_as_the_pickers_show_it(self) -> None:
        def issue(number, state, body, author=OWNER):
            return {"number": number, "title": f"Issue {number}", "state": state,
                    "stateReason": "COMPLETED" if state == "CLOSED" else None, "body": body, "author": author}

        link = "https://artisanal-software.sentry.io/issues/{}/"
        issues = [
            # An open issue comes before a closed one, even an analyzed one.
            issue(1, "OPEN", "<!-- sentry-issue:11 -->", ACTIONS_BOT),
            issue(2, "CLOSED", "<!-- sentry-issue:11 -->\n" + FINDINGS),
            # Among open issues, the marker comes before a link alone.
            issue(3, "OPEN", link.format(22) + "\n" + FINDINGS),
            issue(4, "OPEN", "<!-- sentry-issue:22 -->\n" + FINDINGS, ACTIONS_BOT),
            # Then the newest, among closed issues too.
            issue(5, "CLOSED", "<!-- sentry-issue:33 -->"),
            issue(6, "CLOSED", "<!-- sentry-issue:33 -->"),
            issue(7, "CLOSED", link.format(33)),
            # An older closeout counts as analysis; half a findings block does not.
            issue(8, "OPEN", link.format(44) + "\n## Sentry closeout\n"),
            issue(9, "OPEN", "<!-- sentry-issue:55 -->\n<!-- analyze-sentry-issue-findings:start -->"),
            # A stranger's marker tracks nothing.
            issue(10, "OPEN", "<!-- sentry-issue:66 -->\n" + FINDINGS, STRANGER),
        ]

        result = self.find("--states", "--issue", "11", "22", "33", "44", "55", "66", "77", issues=issues)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "11\t#1 intake\n22\t#4 analyzed\n33\t#6 closed\n44\t#8 analyzed\n"
                                        "55\t#9 intake\n66\tuntracked\n77\tuntracked\n")
        self.assertEqual(len(self.calls("gh")), 1)

    def test_feedback_states_match_the_marker_and_intake_link(self) -> None:
        link = "https://artisanal-software.sentry.io/feedback/?feedbackSlug=screenr-ios%3A{}&project=1"
        findings = ("<!-- analyze-sentry-feedback-findings:start -->\n"
                    "<!-- analyze-sentry-feedback-findings:end -->")
        issues = [
            {"number": 7, "title": "Intake", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-feedback:screenr-ios:77 -->\n" + link.format(77), "author": ACTIONS_BOT},
            {"number": 8, "title": "Linked", "state": "OPEN", "stateReason": None,
             "body": link.format(88) + "\n" + findings, "author": OWNER},
            {"number": 9, "title": "Error issue", "state": "OPEN", "stateReason": None,
             "body": "<!-- sentry-issue:99 -->\n" + findings, "author": OWNER},
            # An error issue's closeout section is no analysis of feedback.
            {"number": 10, "title": "Closeout", "state": "OPEN", "stateReason": None,
             "body": link.format(1010) + "\n## Sentry closeout\n", "author": OWNER},
        ]

        result = self.find("--states", "--feedback", "77", "88", "99", "1010", issues=issues)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "77\t#7 intake\n88\t#8 analyzed\n99\tuntracked\n1010\t#10 intake\n")

    def test_an_unknown_issue_state_is_unexpected(self) -> None:
        issues = [{"number": 1, "title": "Odd", "state": "MERGED", "stateReason": None,
                   "body": "<!-- sentry-issue:123 -->", "author": OWNER}]

        for arguments in (["--issue", "123"], ["--states", "--issue", "123"]):
            with self.subTest(arguments=arguments):
                result = self.find(*arguments, issues=issues)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("unexpected issue list", result.stderr)
                self.assertEqual(result.stdout, "")

    def test_no_match_says_none(self) -> None:
        result = self.find("--issue", "123", issues=[])

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "Tracking issues for Sentry issue 123 in jubishop/screenr:\n  none\n")

    def test_failures_and_bad_input_stop_clearly(self) -> None:
        result = self.find("--issue", "123", issues=[], FAKE_GH_EXIT="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("gh could not list the issues", result.stderr)

        for output in ("not json", json.dumps([{"data": {}}]), json.dumps([{"data": {"repository": {"issues": {
                "nodes": [{"title": "no number"}]}}}}])):
            with self.subTest(output=output):
                result = self.run_helper("find_tracking_issues.py", "--issue", "123",
                                         extra_environment={"FAKE_GH_OUTPUT": output})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("unexpected issue list", result.stderr)
                self.assertNotIn("Traceback", result.stderr)

        self.call_log.unlink(missing_ok=True)
        result = self.run_helper("find_tracking_issues.py", "--issue", "SCREENR-IOS-2")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("numeric Sentry ID", result.stderr)
        self.assertEqual(self.calls(), [])

    def test_help_gives_the_matching_the_analysis_and_the_states(self) -> None:
        result = self.run_helper("find_tracking_issues.py", "--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        for term in ("<!-- sentry-issue:NUMERIC_ID -->", "<!-- sentry-feedback:screenr-ios:NUMERIC_ID -->",
                     "github-actions", "findings block", "## Sentry closeout", "untracked", "canonical"):
            self.assertIn(term, result.stdout)
        self.assertEqual(result.stdout.lower().count("usage:"), 1, result.stdout)
        self.assertEqual(self.calls(), [])


class CloseoutTests(SentryHelperTests):
    def close(self, *arguments: str, status: str = "unresolved ongoing",
              **environment: str) -> subprocess.CompletedProcess[str]:
        self.status_file = self.root / "status"
        self.status_file.write_text(status)
        # Unless a test says otherwise, the commit comes after build 10's tag, and FAKE_GH_OUTPUT compares it with main.
        return self.run_helper("close_sentry_issue.sh", *arguments,
                               extra_environment={"FAKE_SENTRY_STATUS_FILE": str(self.status_file),
                                                  "FAKE_GH_OUTPUTS": json.dumps({"compare/ios-v1.0b10...": "ahead"}),
                                                  **environment})

    def writes(self) -> list[list[str]]:
        return [call for call in self.calls("sentry")
                if call[:2] in (["issue", "resolve"], ["issue", "unresolve"], ["issue", "archive"])]

    def test_resolves_plainly_and_reads_the_resolution_back(self) -> None:
        result = self.close("123")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.writes(), [["issue", "resolve", "artisanal-software/123"]])
        self.assertEqual(self.calls("sentry")[-1],
                         ["issue", "view", "artisanal-software/123", "--fresh", "--json",
                          "--fields", "id,status,substatus,project.slug,statusDetails"])
        self.assertEqual(self.calls("gh"), [])
        self.assertEqual(result.stdout, "Sentry issue 123 is resolved.\n")

    def test_resolves_an_app_fix_in_its_commit_on_main(self) -> None:
        for comparison in ("behind", "identical"):
            with self.subTest(comparison=comparison):
                self.call_log.unlink(missing_ok=True)
                result = self.close("123", "--commit", FIX, FAKE_GH_OUTPUT=comparison)

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.calls("gh"),
                                 [["api", f"repos/jubishop/screenr/compare/main...{FIX}", "--jq", ".status"],
                                  ["api", f"repos/jubishop/screenr/compare/ios-v1.0b10...{FIX}", "--jq", ".status"]])
                self.assertEqual(self.writes(), [RESOLVE_IN_FIX])
                self.assertEqual(self.status_file.read_text(), f"resolved - {FIX} - {FIX}")
                self.assertEqual(result.stdout, "Sentry issue 123 is resolved in commit 0123456789ab.\n")

    def test_a_commit_that_a_release_lists_resolves_the_issue_in_that_release(self) -> None:
        result = self.close("123", "--commit", FIX, FAKE_GH_OUTPUT="behind", FAKE_SENTRY_COMMIT_RELEASE=RELEASE)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.writes(), [RESOLVE_IN_FIX])
        self.assertIn(["api", "organizations/artisanal-software/issues/123/activities/", "--json"], self.calls("sentry"))
        self.assertEqual(result.stdout,
                         f"Sentry issue 123 is resolved in release {RELEASE}, which lists commit 0123456789ab.\n")

    def test_a_resolved_issue_is_reopened_first_since_sentry_skips_it(self) -> None:
        other = "f" * 40
        for status in ("resolved", f"resolved - {other} - {other}", f"resolved - - {RELEASE} {other}",
                       f"resolved - - {RELEASE} -"):
            with self.subTest(status=status):
                self.call_log.unlink(missing_ok=True)
                result = self.close("123", "--commit", FIX, status=status, FAKE_GH_OUTPUT="behind")

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.writes(), [["issue", "unresolve", "artisanal-software/123"], RESOLVE_IN_FIX])
                self.assertEqual(result.stdout, "Sentry issue 123 is resolved in commit 0123456789ab.\n")

    def test_a_commit_off_main_leaves_the_issue_open(self) -> None:
        for comparison in ("ahead", "diverged"):
            with self.subTest(comparison=comparison):
                result = self.close("123", "--commit", FIX, FAKE_GH_OUTPUT=comparison)

                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"commit {FIX} is not on main", result.stderr)
                self.assertEqual(self.writes(), [])

        result = self.close("123", "--commit", FIX, FAKE_GH_EXIT="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f"GitHub could not compare commit {FIX} with main", result.stderr)
        self.assertEqual(self.writes(), [])

    def test_a_commit_before_build_10s_tag_leaves_the_issue_open(self) -> None:
        # No release lists a commit before build 9's, and one that 1.0.1 (9) lists would hide regressions from 1.0 (10).
        result = self.close("123", "--commit", FIX, FAKE_GH_OUTPUT="behind",
                            FAKE_GH_OUTPUTS=json.dumps({"compare/ios-v1.0b10...": "behind"}))

        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f"commit {FIX} predates build 10's tag ios-v1.0b10", result.stderr)
        self.assertIn("resolve the issue without --commit", result.stderr)
        self.assertEqual(self.writes(), [])

    def test_a_server_issue_is_never_resolved_in_a_commit(self) -> None:
        result = self.close("123", "--commit", FIX, FAKE_SENTRY_PROJECT="screenr-server", FAKE_GH_OUTPUT="behind")

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("screenr-server's releases name no commits", result.stderr)
        self.assertEqual(self.writes(), [])
        self.assertEqual(self.calls("gh"), [])

    def test_a_commit_that_sentry_rejects_fails_with_how_sentry_learns_it(self) -> None:
        result = self.close("123", "--commit", FIX, FAKE_GH_OUTPUT="behind", FAKE_SENTRY_CLOSE_EXIT="1")

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic closure failure", result.stderr)
        self.assertIn(f"Sentry did not resolve issue 123 in commit {FIX}", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_archive_lasts_until_the_issue_escalates(self) -> None:
        result = self.close("123", "--archive", FAKE_SENTRY_PROJECT="screenr-server")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.writes(), [["issue", "archive", "artisanal-software/123", "--until", "auto"]])
        self.assertEqual(self.status_file.read_text(), "ignored archived_until_escalating")
        self.assertEqual(result.stdout, "Sentry issue 123 is archived until it escalates.\n")

    def test_an_issue_archived_another_way_is_archived_until_it_escalates(self) -> None:
        for substatus in ("archived_forever", "archived_until_condition_met"):
            with self.subTest(substatus=substatus):
                self.call_log.unlink(missing_ok=True)
                result = self.close("123", "--archive", status=f"ignored {substatus}")

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.writes(), [["issue", "archive", "artisanal-software/123", "--until", "auto"]])
                self.assertEqual(result.stdout, "Sentry issue 123 is archived until it escalates.\n")

    def test_an_issue_already_closed_gets_only_the_readback(self) -> None:
        for arguments, status, message in ((("123",), "resolved", "resolved"),
                                           (("123", "--archive"), "ignored archived_until_escalating",
                                            "archived until it escalates"),
                                           (("123", "--commit", FIX), f"resolved - {FIX} - {FIX}",
                                            "resolved in commit 0123456789ab"),
                                           (("123", "--commit", FIX), f"resolved - - {RELEASE} {FIX}",
                                            f"resolved in release {RELEASE}, which lists commit 0123456789ab")):
            with self.subTest(status=status):
                self.call_log.unlink(missing_ok=True)
                result = self.close(*arguments, status=status)

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.writes(), [])
                self.assertEqual(self.calls("gh"), [])
                self.assertEqual(result.stdout, f"Sentry issue 123 was already {message}.\n")

    def test_a_commit_resolution_that_a_build_then_listed_gets_only_the_readback(self) -> None:
        # Once a build lists the commit, Sentry resolves the issue in its release, newest in the activity.
        result = self.close("123", "--commit", FIX, status=f"resolved - - {RELEASE} {FIX}",
                            FAKE_SENTRY_RESOLVED_IN="set_resolved_in_release")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.writes(), [])
        self.assertEqual(result.stdout, f"Sentry issue 123 was already resolved in release {RELEASE}, "
                                        "which lists commit 0123456789ab.\n")

    def test_a_closure_that_sentry_did_not_record_fails(self) -> None:
        other = "f" * 40
        for arguments, status, state in (
                (("123",), "unresolved ongoing", "unresolved (ongoing)"),
                (("123", "--archive"), "unresolved ongoing", "unresolved (ongoing)"),
                (("123", "--commit", FIX), "unresolved ongoing", "unresolved (ongoing), commit none, release none"),
                (("123", "--commit", FIX), f"resolved - - {RELEASE} {other}",
                 f"resolved (-), commit none, release {RELEASE}")):
            with self.subTest(arguments=arguments, status=status):
                result = self.close(*arguments, status=status, FAKE_SENTRY_CLOSE_LOST="1", FAKE_GH_OUTPUT="behind")

                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"Sentry did not record the closure: issue 123 reads status {state}.", result.stderr)
                self.assertEqual(result.stdout, "")

    def test_an_issue_outside_screenr_stays_open(self) -> None:
        result = self.close("123", FAKE_SENTRY_PROJECT="podhaven")

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("is not a Screenr issue", result.stderr)
        self.assertEqual(self.writes(), [])

    def test_bad_arguments_stop_before_any_request(self) -> None:
        for arguments in ((), ("SCREENR-IOS-2",), ("123", "456"), ("123", "--next"), ("123", "--commit"),
                          ("123", "--commit", FIX[:12]), ("123", "--commit", FIX.upper()),
                          ("123", "--commit", FIX, "--commit", FIX), ("123", "--archive", "--commit", FIX)):
            with self.subTest(arguments=arguments):
                result = self.close(*arguments)

                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Usage: close_sentry_issue.sh", result.stderr)
                self.assertEqual(self.calls(), [])

    def test_help_documents_the_modes(self) -> None:
        result = self.close("--help")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--archive", result.stdout)
        self.assertIn("--commit SHA", result.stdout)
        self.assertEqual(self.calls(), [])


class ShellHelpTests(SentryHelperTests):
    # Each Bash helper's header comment, after its shebang, ends at this line.
    HEADER_LAST_LINES = {
        "close_sentry_issue.sh": "# until it escalates, gets only the readback.",
        "download_event_attachments.sh": "#   Downloads require a fresh DIR; failed attempts retain .incomplete.",
        "fetch_feedback_bundle.sh": '#   the member\'s message, or "Message: unavailable", never Sentry\'s paraphrase.',
        "fetch_issue_bundle.sh": '#   fetch_issue_bundle.sh SCREENR-IOS-2 --out "$work/issue" --spans all',
        "search_related_errors.sh": '#   search_related_errors.sh --bundle "$work/bundle" --out "$work/related.json"',
    }

    def test_help_prints_exactly_the_header_comment(self) -> None:
        helpers = sorted(path.name for path in HELPERS.glob("*.sh") if path.name != "lib.sh")
        self.assertEqual(helpers, sorted(self.HEADER_LAST_LINES))
        for name in helpers:
            with self.subTest(helper=name):
                lines = (HELPERS / name).read_text().splitlines()
                end = lines.index(self.HEADER_LAST_LINES[name])
                self.assertTrue(lines[0].startswith("#!"))
                self.assertTrue(all(line.startswith("#") for line in lines[1:end + 1]))
                self.assertFalse(lines[end + 1].startswith("#"))

                result = self.run_helper(name, "--help")

                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, "".join(f"{line}\n" for line in lines[1:end + 1]))
                self.assertEqual(self.calls(), [])


if __name__ == "__main__":
    unittest.main()
