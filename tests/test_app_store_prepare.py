"""Run bin/app-store-prepare in a fixture checkout with a real Git origin and a stand-in for App Store Connect.

bin/check-ios, the listing's upload, SSH, and Xcode are stand-ins that record their calls. The screenshots go through
the real bin/app-store-listing.
"""

import ast
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.parse import urlsplit
import zlib

from _process_waits import HANG_SECONDS

SOURCE = Path(__file__).resolve().parents[1]
VERSION_FILE = "ios/Config/Version.xcconfig"
SHOTS = "app-store/screenshots/APP_IPHONE_61"
COPIED = ("bin/app-store-prepare", "bin/_*.py", "scripts/app-store-*.ts", "src/server/apple-jwt.ts", "package.json",
          "tsconfig.json", "app-store/listing.json")
RECORD = f'''#!{sys.executable}
import json, os, sys, time, urllib.request
from pathlib import Path
sys.dont_write_bytecode = True
def record(*call):
    with open(os.environ["CALLS"], "a") as calls:
        calls.write(json.dumps(call) + "\\n")
fails = os.environ.get("FAILS", "").split(",")
'''
# Passes, recording it as the real one does, with SHOTS_NOW's screenshots as its evidence.
CHECK = RECORD + '''
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _ios_app as app, _ios_release as rel
settings = app.settings(*app.CHECKS)
[device] = settings["destinations"]
record("check", device, settings["testPlan"], rel.read_version(rel.settings(sentry=False)))
run = app.XCODE_OUTPUT / f"check/20261222-{time.time_ns()}"
results = run / f"Tests-{device}.xcresult"
results.mkdir(parents=True)
if device == "iPhone":
    for name in os.listdir(os.environ["SHOTS_NOW"]):
        (results / name).write_bytes(Path(os.environ["SHOTS_NOW"], name).read_bytes())
urllib.request.urlopen(f"{os.environ['ASC_API_URL']}/checked/{device}/{os.getppid()}").close()
if device in fails:
    sys.exit("a test failed")
app.record(app.working_key(settings), app.toolchain(settings), run)
'''
LISTING = RECORD + '''
if "--screenshots" in sys.argv:
    os.execv("node_modules/.bin/tsx", ["tsx", "scripts/app-store-listing.ts", *sys.argv[1:]])
record("listing", *sys.argv[1:])
if "listing" in fails and "--dry-run" not in sys.argv:
    sys.exit("error: Apple is down")
print("Would set the subtitle")
'''
SSH = RECORD + '''
record("ssh", *sys.argv[1:])
sys.exit("unreachable" if "ssh" in fails else 0)
'''
XCODEBUILD = "#!/bin/sh\necho Xcode 27.3 Build version 27C47\n"
# Exports a stand-in result bundle's screenshots as xcresulttool does.
XCRUN = RECORD + '''
bundle, folder = (Path(sys.argv[sys.argv.index(name) + 1]) for name in ("--path", "--output-path"))
attachments = []
for shot in sorted(bundle.iterdir()):
    (folder / shot.name).write_bytes(shot.read_bytes())
    attachments.append({"exportedFileName": shot.name, "suggestedHumanReadableName": f"{shot.stem}_0_A1.png"})
(folder / "manifest.json").write_text(json.dumps([{"attachments": attachments}]))
'''
# Runs a script and sends it a SIGTERM just before run_checks() runs a line, a moment too short to hit from outside.
STOP_AT = '''
import runpy, signal, sys
line, sys.argv = int(sys.argv[1]), sys.argv[2:]
def enter(frame, _event, _argument):
    return follow if frame.f_code.co_name == "run_checks" else None
def follow(frame, event, _argument):
    if event == "line" and frame.f_lineno == line:
        sys.settrace(None)
        signal.raise_signal(signal.SIGTERM)
    return follow
sys.settrace(enter)
runpy.run_path(sys.argv[0], run_name="__main__")
'''
LIVE = ("1.0", "READY_FOR_DISTRIBUTION")
# Each device's check, with the test plan it runs: every test on the iPhone, and the smoke test on the iPad.
IPHONE, IPAD = ["check", "iPhone", "Screenr", "1.1"], ["check", "iPad", "iPad", "1.1"]
HOST = "root@production.example"
REACH = ["ssh", "-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", HOST, "true"]
SEED = [*REACH[:-1], "python3 -I /usr/local/lib/screenr-deploy/run-release-script /opt/screenr/current --import tsx "
        "scripts/seed-review.ts"]


def png(clock, body):
    """A screenshot at the size App Store Connect takes, whose clock and whose rest are each one shade of gray."""
    width, height = 1206, 2622
    plain = b"\0" + bytes([body]) * width * 3
    timed = b"\0" + bytes([clock]) * 300 * 3 + bytes([body]) * (width - 300) * 3

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(timed * 120 + plain * (height - 120), 1)) + chunk(b"IEND", b""))


class AppStoreConnect(ThreadingHTTPServer):
    """Answers bin/app-store-prepare's reads from versions, its (version, state) pairs. During each check it runs
    checked, which a test sets, with the check's device and the command's process ID."""

    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.versions, self.writes, self.checked = [LIVE], [], lambda device, pid: None


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith("/checked/"):
            device, pid = path.split("/")[2:]
            self.server.checked(device, int(pid))
        data = {
            "/v1/apps": [{"id": "app-1", "attributes": {"bundleId": "com.artisanalsoftware.Screenr"}}],
            "/v1/apps/app-1/appStoreVersions": [
                {"id": f"version-{version}", "attributes": {"versionString": version, "appVersionState": state}}
                for version, state in self.server.versions],
            "/v1/apps/app-1/reviewSubmissions": [],
        }.get(path)
        body = json.dumps({"data": data}).encode()
        self.send_response(404 if data is None and not path.startswith("/checked/") else 200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        self.server.writes.append(self.path)
        self.send_error(500)

    do_PATCH = do_DELETE = do_POST

    def log_message(self, *_):
        pass


class SmokePlanTests(unittest.TestCase):
    def test_the_ipad_plan_selects_only_ui_tests_that_exist(self):
        # xcodebuild passes over a selected test that is gone, so a rename would quietly shrink the smoke test.
        scheme = (SOURCE / "ios/Screenr.xcodeproj/xcshareddata/xcschemes/Screenr.xcscheme").read_text()
        self.assertIn('"container:iPad.xctestplan"', scheme)
        [target] = json.loads((SOURCE / "ios/iPad.xctestplan").read_text())["testTargets"]
        self.assertEqual(target["target"]["name"], "ScreenrUITests")
        self.assertTrue(target["selectedTests"])
        for selected in target["selectedTests"]:
            suite, test = selected.split("/")
            source = (SOURCE / f"ios/ScreenrUITests/{suite}.swift").read_text()
            self.assertRegex(source, rf"class {suite}: XCTestCase\b")
            self.assertRegex(source, rf"\n  func {re.escape(test)} (async )?(throws )?\{{")


class AppStorePrepareTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="screenr app store prepare ")
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name).resolve()
        self.repo, self.origin, self.calls = self.base / "repo", self.base / "origin.git", self.base / "calls"
        self.shots, tools = self.base / "shots", self.base / "tools"
        self.asc = AppStoreConnect()
        thread = threading.Thread(target=self.asc.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.asc.server_close)
        self.addCleanup(self.asc.shutdown)

        for path in (found.relative_to(SOURCE) for pattern in COPIED for found in SOURCE.glob(pattern)):
            (self.repo / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SOURCE / path, self.repo / path)
        listing = json.loads((self.repo / "app-store/listing.json").read_text())
        listing["screenshots"] = {"APP_IPHONE_61": ["1-feed.png", "2-title.png"]}
        settings = json.loads((SOURCE / ".project-starter.json").read_text())["bundles"]["ios-app"]
        self.write({
            "app-store/listing.json": json.dumps(listing), "app-store/privacy-label.json": self.label(True),
            ".project-starter.json": json.dumps({"bundles": {"ios-app": settings}}, indent=2),
            ".gitignore": "/node_modules\n/.build/\n/worktrees/\n__pycache__/\n",
            VERSION_FILE: "MARKETING_VERSION = 1.0.1\n", "ios/App.swift": "one\n",
            f"{SHOTS}/1-feed.png": png(0, 200), f"{SHOTS}/2-title.png": png(0, 90),
            "bin/check-ios": CHECK, "bin/app-store-listing": LISTING})
        (self.repo / "node_modules").symlink_to(SOURCE / "node_modules")
        self.write({"ssh": SSH, "xcodebuild": XCODEBUILD, "xcrun": XCRUN}, tools)
        # Both differ from the listing's in the clock, and the feed shows something new too.
        self.write({"1-feed.png": png(50, 210), "2-title.png": png(50, 90)}, self.shots)

        key = self.base / "key.p8"
        subprocess.run(["openssl", "genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-out",
                        str(key)], check=True, capture_output=True)
        self.env = {**{name: value for name, value in os.environ.items() if not name.startswith(("GIT_", "ASC_"))},
                    "PATH": f"{tools}{os.pathsep}{os.environ['PATH']}", "CALLS": str(self.calls),
                    "SHOTS_NOW": str(self.shots), "ASC_API_URL": f"http://127.0.0.1:{self.asc.server_port}",
                    "ASC_KEY_PATH": str(key), "ASC_KEY_ID": "KEY1234567", "ASC_ISSUER_ID": "issuer-uuid",
                    "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
                    **{f"GIT_{who}_{what}": "a@example.com" for who in ("AUTHOR", "COMMITTER")
                       for what in ("NAME", "EMAIL")}}
        self.git("init", "--quiet", "--initial-branch", "main")
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", "Start")
        self.git("tag", "ios-v1.0b1")
        self.git("clone", "--quiet", "--bare", str(self.repo), str(self.origin))
        self.git("remote", "add", "origin", str(self.origin))
        self.git("fetch", "--quiet", "origin")
        self.git("config", "screenr.productionHost", HOST)
        self.start = self.git("rev-parse", "HEAD")

    def label(self, entered):
        return json.dumps({"dataTypes": [{"type": "Name", "onWebsite": True},
                                         {"type": "Coarse Location", "onWebsite": entered}]})

    def write(self, files, root=None):
        for path, content in files.items():
            file = (root or self.repo) / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(content if isinstance(content, bytes) else content.encode())
            if file.read_bytes().startswith(b"#!"):
                file.chmod(0o755)

    def git(self, *args, root=None):
        return subprocess.run(["git", "-C", str(root or self.repo), *args], check=True, capture_output=True,
                              text=True, env=self.env).stdout.strip()

    def land(self, files, root=None):
        """Commit files on main and push them, from another clone unless root names a checkout."""
        if root is None:
            root = Path(tempfile.mkdtemp(dir=self.base))
            self.git("clone", "--quiet", str(self.origin), str(root))
        self.write(files, root)
        self.git("add", "--all", root=root)
        self.git("commit", "--quiet", "--message", "Land", root=root)
        self.git("push", "--quiet", "origin", "HEAD:main", root=root)
        return self.git("rev-parse", "HEAD", root=root)

    def prepare(self, *args, code=0, fails="", stop_at=None):
        self.calls.unlink(missing_ok=True)
        stop = ["-c", STOP_AT, str(stop_at)] if stop_at else []
        result = subprocess.run([sys.executable, *stop, str(self.repo / "bin/app-store-prepare"), *args],
                                capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=HANG_SECONDS,
                                env={**self.env, "FAILS": fails})
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        self.assertEqual(self.asc.writes, [])
        # However it ends, it leaves the checkout clean, on main, and without its worktree.
        self.assertEqual(self.git("status", "--porcelain", "--untracked-files=all"), "")
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assertEqual(len(self.git("worktree", "list").splitlines()), 1)
        self.assertFalse((self.repo / "worktrees/app-store-prepare").exists())
        return result.stdout + result.stderr

    def ran(self):
        """The calls that a run made, without its first look at production and the listing."""
        calls = [json.loads(line) for line in self.calls.read_text().splitlines()] if self.calls.exists() else []
        return [call for call in calls if call != REACH and "--dry-run" not in call]

    def listed(self, version="1.1"):
        return ["listing", "--version", version, "--host", HOST]

    def pushed(self):
        """The commits on origin's main since the start."""
        return self.git("rev-list", f"{self.start}..main", root=self.origin).split()

    def test_prepares_an_update_and_pushes_only_the_screenshot_that_changed(self):
        output = self.prepare()
        self.assertEqual(self.ran(), [IPHONE, IPAD, SEED, self.listed()])
        self.assertIn("App Store 1.1 is ready for bin/appstore.", output)
        [commit] = self.pushed()
        self.assertEqual(self.git("rev-parse", "HEAD"), commit)
        self.assertEqual(self.git("show", "--format=", "--name-only", commit), f"{SHOTS}/1-feed.png")
        self.assertEqual((self.repo / SHOTS / "1-feed.png").read_bytes(), png(50, 210))
        message = self.git("show", "-s", "--format=%B", commit)
        self.assertIn("took 1-feed.png from the passing check of 1.1.", message)
        self.assertRegex(message, r"\n\nScreenr-Deploy: skip\nScreenr-Deploy-Reason: .+\Z")
        # bin/appstore sets the version in a commit of its own, whose gate this check's pass covers.
        self.land({VERSION_FILE: "MARKETING_VERSION = 1.1\n"}, self.repo)
        subprocess.run([sys.executable, "-c", "import _ios_app as app; settings = app.settings(*app.CHECKS); "
                        "assert app.passed(app.working_key(settings), app.toolchain(settings))"], check=True,
                       cwd=self.repo, env={**self.env, "PYTHONPATH": str(self.repo / "bin")})

    def test_a_rerun_reuses_the_passes_and_leaves_screenshots_alone_that_differ_only_in_the_clock(self):
        self.write({"1-feed.png": png(50, 200)}, self.shots)
        self.prepare()
        self.assertEqual(self.ran(), [IPHONE, IPAD, SEED, self.listed()])
        self.assertEqual(self.pushed(), [])
        self.assertIn("1.1 passed on an iPhone at", self.prepare())
        self.assertEqual(self.ran(), [SEED, self.listed()])
        # Without its evidence, the iPhone's pass has no screenshots to give.
        shutil.rmtree(self.repo / ".build/xcode/check")
        self.prepare()
        self.assertEqual(self.ran(), [IPHONE, SEED, self.listed()])

    def test_a_rerun_after_a_failure_goes_on_from_what_is_done(self):
        output = self.prepare(code=1, fails="iPad")
        self.assertIn("bin/check-ios failed for 1.1 on an iPad", output)
        self.assertEqual((self.ran(), self.pushed()), ([IPHONE, IPAD], []))
        # The failed run's evidence outlives its worktree.
        self.assertEqual(len(list((self.repo / ".build/xcode/check").glob("*/Tests-iPad.xcresult"))), 1)
        for _ in range(3):
            self.prepare(code=1, fails="iPad")
        output = self.prepare(code=1, fails="listing")
        self.assertIn("Could not prepare App Store 1.1; run this again", output)
        self.assertEqual((self.ran(), len(self.pushed())), ([IPAD, SEED, self.listed()], 1))
        self.prepare()
        self.assertEqual((self.ran(), len(self.pushed())), ([SEED, self.listed()], 1))

    def test_stops_before_any_change_for_everything_that_needs_a_person(self):
        self.asc.versions = [LIVE, ("1.1", "WAITING_FOR_REVIEW")]
        self.land({"app-store/privacy-label.json": self.label(False)}, self.repo)
        self.start = self.git("rev-parse", "HEAD")
        self.git("config", "--unset", "screenr.productionHost")
        output = self.prepare(code=1)
        self.assertIn("The App Privacy label on App Store Connect's website lacks Coarse Location. Enter it", output)
        self.assertIn("App Store version 1.1 is WAITING_FOR_REVIEW. Preparing another would sign", output)
        self.assertIn("git config screenr.productionHost root@YOUR_SSH_HOST", output)
        self.assertEqual((self.ran(), self.pushed()), ([], []))

    def test_stops_for_a_missing_data_type_alone(self):
        self.land({"app-store/privacy-label.json": self.label(False)}, self.repo)
        self.assertIn("lacks Coarse Location", self.prepare(code=1))
        self.assertEqual(self.ran(), [])

    def test_stops_while_apple_has_a_version(self):
        for state in ("WAITING_FOR_REVIEW", "IN_REVIEW", "PENDING_DEVELOPER_RELEASE"):
            self.asc.versions = [LIVE, ("1.1", state)]
            self.assertIn(f"App Store version 1.1 is {state}", self.prepare(code=1))
            self.assertEqual(self.ran(), [])

    def test_a_version_submitted_during_the_checks_keeps_its_reviewer_signed_in(self):
        self.asc.checked = lambda device, pid: setattr(self.asc, "versions", [LIVE, ("1.1", "IN_REVIEW")])
        self.assertIn("App Store version 1.1 is IN_REVIEW", self.prepare(code=1))
        self.assertEqual(self.ran(), [IPHONE, IPAD])

    def test_stops_for_a_data_type_that_main_gained_during_the_checks(self):
        self.asc.checked = lambda device, pid: device == "iPad" and self.land(
            {"app-store/privacy-label.json": self.label(False)})
        self.assertIn("lacks Coarse Location", self.prepare(code=1))
        self.assertEqual(self.ran(), [IPHONE, IPAD])

    def test_screenshots_go_on_top_of_what_main_gained_unless_that_changes_the_app(self):
        landed = []
        self.asc.checked = lambda device, pid: landed.append(self.land({f"docs/{device}.md": "Text\n"}))
        self.prepare()
        self.assertEqual((len(landed), self.pushed()[1:]), (2, landed[::-1]))
        self.assertEqual(self.git("rev-parse", "HEAD"), self.pushed()[0])
        self.asc.checked = lambda device, pid: self.land({"ios/App.swift": f"two, {device}\n"})
        self.land({"ios/App.swift": "two\n"}, self.repo)
        before = len(self.pushed())
        self.assertIn("main gained 2 app commits during the checks", self.prepare(code=1))
        self.assertEqual((self.ran(), len(self.pushed())), ([IPHONE, IPAD], before + 2))

    def test_a_push_that_another_one_beat_goes_on_top_of_it(self):
        clone = Path(tempfile.mkdtemp(dir=self.base))
        self.git("clone", "--quiet", str(self.origin), str(clone))
        self.git("commit", "--quiet", "--allow-empty", "--message", "First", root=clone)
        # Runs once the command has begun its push, and removes itself.
        self.write({"pre-push": f'#!/bin/sh\nrm "$0"\nunset $(git rev-parse --local-env-vars)\n'
                                f'exec git -C "{clone}" push --quiet origin HEAD:main\n'}, self.repo / ".git/hooks")
        self.prepare()
        self.assertEqual(self.pushed()[1:], [self.git("rev-parse", "HEAD", root=clone)])
        self.assertEqual((self.git("rev-parse", "HEAD"), self.ran()[-1]), (self.pushed()[0], self.listed()))

    def test_never_pushes_a_commit_made_here_during_the_checks(self):
        self.asc.checked = lambda device, pid: self.git("commit", "--quiet", "--allow-empty", "--message", "Mine")
        self.assertIn("is not origin/main", self.prepare(code=1))
        self.assertEqual((self.ran(), self.pushed()), ([IPHONE, IPAD], []))

    def test_a_stop_during_a_check_leaves_nothing_behind(self):
        self.asc.checked = lambda device, pid: os.kill(pid, signal.SIGTERM)
        self.assertIn("stopped before the command finished", self.prepare(code=130))
        self.assertEqual((self.ran(), self.pushed()), ([IPHONE], []))

    def test_a_stop_as_a_cleanup_begins_leaves_it_whole(self):
        [run_checks] = [node for node in ast.parse((SOURCE / "bin/app-store-prepare").read_text()).body
                        if isinstance(node, ast.FunctionDef) and node.name == "run_checks"]
        keep_evidence, remove_worktree = sorted(node.finalbody[0].lineno for node in ast.walk(run_checks)
                                                if isinstance(node, ast.Try) and node.finalbody)
        # Each run goes on from the pass whose evidence the one before it kept.
        for line, ran in ((keep_evidence, [IPHONE]), (remove_worktree, [IPAD])):
            self.assertIn("stopped before the command finished", self.prepare(code=130, stop_at=line))
            self.assertEqual((self.ran(), self.pushed()), (ran, []))
        self.prepare()
        self.assertEqual(self.ran(), [SEED, self.listed()])

    def test_an_older_version_still_being_prepared_gets_the_listing(self):
        self.asc.versions = [LIVE, ("1.1", "REJECTED")]
        self.land({VERSION_FILE: "MARKETING_VERSION = 1.1.1\n"}, self.repo)
        self.prepare()
        self.assertEqual(self.ran(), [[*IPHONE[:-1], "1.2"], [*IPAD[:-1], "1.2"], SEED, self.listed("1.1")])

    def test_prepares_the_version_main_already_has_until_a_release_tag_has_it(self):
        self.land({VERSION_FILE: "MARKETING_VERSION = 2.0\n"}, self.repo)
        self.prepare()
        self.assertEqual(self.ran(), [[*IPHONE[:-1], "2.0"], [*IPAD[:-1], "2.0"], SEED, self.listed("2.0")])
        self.git("tag", "ios-v2.0b2")
        self.assertIn("Would run bin/check-ios for 2.1 on an iPhone", self.prepare("--dry-run"))

    def test_leaves_an_unfinished_release_to_bin_appstore(self):
        self.asc.versions = [LIVE, ("1.1", "PREPARE_FOR_SUBMISSION")]
        (self.repo / ".git/ios-app-appstore-release.json").write_text(json.dumps({
            "version": "1.1", "notes": "New", "commit": self.start, "build": None, "status": "uploading"}))
        self.assertIn("bin/appstore has begun to release 1.1", self.prepare())
        self.assertEqual(self.ran(), [])

    def test_a_dry_run_says_what_it_would_do_and_changes_nothing(self):
        output = self.prepare("--dry-run")
        self.assertIn("Would run bin/check-ios for 1.1 on an iPhone", output)
        self.assertIn("Would push that check's screenshots, if they show anything new", output)
        self.assertIn("Would set the subtitle", output)
        self.assertEqual((self.ran(), self.pushed()), ([], []))
        self.prepare(code=1, fails="listing")
        self.write({"2-title.png": png(50, 91)}, self.shots)
        self.write({"1-feed.png": png(7, 7)}, self.shots)
        self.land({f"{SHOTS}/1-feed.png": png(1, 1)}, self.repo)
        count = len(self.pushed())
        output = self.prepare("--dry-run")
        self.assertIn("1.1 passed on an iPad at", output)
        self.assertIn(f"Would push these to main: {SHOTS}/1-feed.png\n", output)
        self.assertEqual((self.ran(), len(self.pushed())), ([], count))
        self.assertIn("Would stop: Production doesn't answer over SSH: unreachable",
                      self.prepare("--dry-run", code=1, fails="ssh"))


if __name__ == "__main__":
    unittest.main()
