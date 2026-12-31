"""Verify bin/simulator-relay, which the Screenr scheme's test action starts, with a simulated xcrun and xcodebuild."""

import ast
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import uuid

from _process_waits import HANG_SECONDS

SOURCE = Path(__file__).resolve().parents[1]
DEVICE = "0A1B2C3D-0000-4000-8000-00000000000A"
CLONE = "0A1B2C3D-0000-4000-8000-00000000000B"
# A simulated simctl with one Simulator in each device set. It records each call, and keeps each one's text size.
XCRUN = """import json, os, sys, time
from pathlib import Path
state = Path(os.environ["RELAY_STATE"])
tool, *arguments = sys.argv[1:]
with (state / "calls.jsonl").open("a") as stream:
    stream.write(json.dumps(arguments) + "\\n")
device = os.environ["RELAY_DEVICE"]
if arguments[:2] == ["--set", "testing"]:
    arguments, device = arguments[2:], os.environ["RELAY_CLONE"]
    print("Using the testing device set", file=sys.stderr)
if arguments == ["list", "devices"]:
    print(f"    iPhone 18 Pro ({device}) (Booted)")
elif arguments[0] == "push":
    if "hang" in Path(arguments[3]).read_text():
        time.sleep(600)
    if "slow" in Path(arguments[3]).read_text():
        time.sleep(float(os.environ["SCREENR_SIMULATOR_RELAY_CALL_SECONDS"]) + 1)
    if "until the clone resizes" in Path(arguments[3]).read_text():
        while not (state / os.environ["RELAY_CLONE"]).exists():
            time.sleep(0.05)
    if "refuse" in Path(arguments[3]).read_text():
        sys.exit("Push notification refused")
    print("Notification sent to " + arguments[2])
elif arguments[:3] == ["ui", device, "content_size"]:
    size = state / device
    if len(arguments) == 3:
        print(size.read_text() if size.exists() else "large")
    elif arguments[3] != "gigantic":
        size.write_text(arguments[3])
elif arguments[:4] == ["spawn", device, "log", "show"] and "processIdentifier == 4321 " in arguments[-1]:
    # The restarted sharing service, which lists the share extensions only by the second look.
    print("Timestamp               Ty Process[PID:TID]")
    looked = state / "looked"
    if looked.exists() and os.environ.get("RELAY_LOG") != "unlisted":
        print("sharingd[4321:1] ExtensionsCache: received extensions update with 14 extensions")
    looked.touch()
elif arguments[2:] == ["launchctl", "kickstart", "-kp", "user/foreground/com.apple.sharingd"]:
    print(4321)
elif arguments[:4] == ["spawn", device, "log", "show"]:
    if os.environ.get("RELAY_LOG") == "refuse":
        sys.exit("log: no store")
    print("usernotificationsd hung")
elif arguments[:3] != ["spawn", device, "launchctl"]:
    sys.exit(f"unexpected {arguments}")
"""


@unittest.skipUnless(sys.platform == "darwin", "the relay serves Simulators, which need macOS")
class SimulatorRelayTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="screenr simulator relay ")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name).resolve()
        self.repo, self.state = base / "checkout", base / "state"
        (self.repo / "bin").mkdir(parents=True)
        shutil.copy2(SOURCE / "bin/simulator-relay", self.repo / "bin/simulator-relay")
        self.state.mkdir()
        tools = base / "tools"
        tools.mkdir()
        (tools / "xcrun").write_text(f"#!{sys.executable}\n{XCRUN}")
        (tools / "xcrun").chmod(0o755)
        # The relay finds the process that runs the tests by its name.
        self.xcodebuild = tools / "xcodebuild"
        self.xcodebuild.symlink_to("/bin/bash")
        self.env = {**os.environ, "PATH": f"{tools}:{Path(sys.executable).parent}:/usr/bin:/bin",
                    "RELAY_STATE": str(self.state), "RELAY_DEVICE": DEVICE, "RELAY_CLONE": CLONE,
                    "SCREENR_SIMULATOR_RELAY_CALL_SECONDS": str(HANG_SECONDS),
                    "SCREENR_SIMULATOR_RELAY_PUSH_SECONDS": str(HANG_SECONDS),
                    "SCREENR_SIMULATOR_RELAY_SHARING_SECONDS": str(HANG_SECONDS)}
        self.folder = self.repo / ".build/xcode/simulator-relay"

    def run_tests(self, **environment):
        """Start a simulated xcodebuild whose test action starts the relay and which then tests until it is stopped."""
        process = subprocess.Popen(
            [str(self.xcodebuild), "-c", '"$0" start </dev/null || exit 1; echo started; read -r _',
             str(self.repo / "bin/simulator-relay")],
            env=self.env | environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.addCleanup(self.end, process)
        self.assertEqual(process.stdout.readline(), "started\n")
        return process

    def end(self, process):
        process.stdin.close()
        process.stdout.close()
        process.wait(timeout=HANG_SECONDS)
        self.wait(lambda: not self.relays())

    def relays(self):
        listing = subprocess.run(["/usr/bin/pgrep", "-f", str(self.repo / "bin/simulator-relay") + " serve"],
                                 capture_output=True, text=True).stdout
        return listing.split()

    def wait(self, condition):
        deadline = time.monotonic() + HANG_SECONDS
        while not condition():
            self.assertLess(time.monotonic(), deadline, "The relay did not answer in time.")
            time.sleep(0.05)

    def write(self, device, kind, body):
        """Write a request as SimulatorRelay.swift does, and return its path."""
        request = self.folder / device / f"{uuid.uuid4()}{kind}"
        request.parent.mkdir(parents=True, exist_ok=True)
        draft = request.with_suffix(f"{kind}.part")
        draft.write_text(body)
        return draft.rename(request)

    def answer(self, request):
        """Wait for a request's answer, and return its extension and text."""
        found = []
        self.wait(lambda: found.extend(path for path in request.parent.glob(f"{request.stem}.*")
                                       if path.suffix in (".sent", ".set", ".restarted", ".failed")) or found)
        self.assertFalse(request.exists())
        return found[0].suffix, found[0].read_text()

    def ask(self, device, kind, body):
        return self.answer(self.write(device, kind, body))

    def resize(self, device, size, runner=None):
        """Ask for a text size, for this process unless another runs the test."""
        return self.ask(device, ".textsize", f"{runner or os.getpid()} {size}")

    def wait_for_size(self, device, size):
        self.wait(lambda: (self.state / device).read_text() == size)

    def calls(self):
        return [json.loads(line) for line in (self.state / "calls.jsonl").read_text().splitlines()]

    def test_delivers_a_push_to_the_simulator_that_asked_in_either_device_set(self):
        self.run_tests()
        for device, options in ((DEVICE, []), (CLONE, ["--set", "testing"])):
            with self.subTest(device=device):
                request = self.write(device, ".json", '{"aps": {}}')
                self.assertEqual(self.answer(request)[0], ".sent")
                self.assertEqual(self.calls()[-1],
                                 [*options, "push", device, "com.artisanalsoftware.Screenr.dev", str(request)])

    def test_delivers_a_push_that_takes_longer_than_other_calls_may(self):
        self.run_tests(SCREENR_SIMULATOR_RELAY_CALL_SECONDS="10")
        self.assertEqual(self.ask(DEVICE, ".json", "slow"),
                         (".sent", "Notification sent to com.artisanalsoftware.Screenr.dev\n"))

    def test_answers_a_simulator_while_another_ones_push_is_still_running(self):
        self.run_tests()
        push = self.write(DEVICE, ".json", "until the clone resizes")
        self.assertEqual(self.resize(CLONE, "accessibility-large"), (".set", "large"))
        self.assertEqual(self.answer(push)[0], ".sent")

    def test_sets_a_text_size_and_answers_with_the_one_it_replaced(self):
        self.run_tests()
        self.assertEqual(self.resize(CLONE, "accessibility-large"), (".set", "large"))
        self.assertEqual(self.resize(CLONE, "large"), (".set", "accessibility-large"))

    def test_puts_back_the_text_size_a_test_left_once_its_runner_ends(self):
        self.run_tests()
        with subprocess.Popen(["/bin/cat"], stdin=subprocess.PIPE) as runner:
            for size in ("accessibility-large", "extra-large"):
                self.resize(CLONE, size, runner.pid)
            # Another runner's test still needs its change.
            self.resize(DEVICE, "accessibility-large")
        self.wait_for_size(CLONE, "large")
        self.wait_for_size(DEVICE, "accessibility-large")

    def test_puts_back_the_text_size_a_test_left_when_the_tests_are_stopped(self):
        tests = self.run_tests()
        self.resize(DEVICE, "accessibility-large")
        self.end(tests)
        self.wait_for_size(DEVICE, "large")

    def test_leaves_alone_a_text_size_that_a_test_put_back(self):
        tests = self.run_tests()
        for size in ("accessibility-large", "large"):
            self.resize(DEVICE, size)
        calls = self.calls()
        self.end(tests)
        self.assertEqual(self.calls(), calls)

    def test_restarts_the_notification_service_and_answers_with_its_log(self):
        for log, answer in (("", "usernotificationsd hung\n"),
                            ("refuse", "no log: Using the testing device set\nlog: no store\n")):
            with self.subTest(log=log):
                tests = self.run_tests(RELAY_LOG=log)
                self.assertEqual(self.ask(CLONE, ".notifications", ""), (".restarted", answer))
                self.assertEqual(self.calls()[-1],
                                 ["--set", "testing", "spawn", CLONE, "launchctl", "kickstart", "-k",
                                  "user/foreground/com.apple.usernotificationsd"])
                self.end(tests)

    def test_restarts_the_sharing_service_and_answers_once_it_lists_the_share_extensions(self):
        self.run_tests()
        outcome, logged = self.ask(CLONE, ".sharing", "")
        self.assertEqual(outcome, ".restarted")
        self.assertIn("received extensions update with 14 extensions", logged)
        spawned = [call[4:6] for call in self.calls() if call[:4] == ["--set", "testing", "spawn", CLONE]]
        self.assertEqual(spawned, [["launchctl", "kickstart"], ["log", "show"], ["log", "show"]])

    def test_says_when_the_restarted_sharing_service_never_lists_the_share_extensions(self):
        self.run_tests(RELAY_LOG="unlisted", SCREENR_SIMULATOR_RELAY_SHARING_SECONDS="1")
        self.assertEqual(self.ask(DEVICE, ".sharing", ""),
                         (".failed", "the restarted sharing service listed no share extensions within 1 seconds\n"))

    def test_stops_a_push_that_never_returns_and_says_so(self):
        self.run_tests(SCREENR_SIMULATOR_RELAY_PUSH_SECONDS="2")
        self.assertEqual(self.ask(DEVICE, ".json", "hang"),
                         (".failed", "it did not finish within 2 seconds, so bin/simulator-relay stopped it\n"))

    def test_says_why_a_request_failed(self):
        self.run_tests()
        self.assertEqual(self.ask(DEVICE, ".json", "refuse"), (".failed", "Push notification refused\n"))
        self.assertEqual(self.resize(DEVICE, "gigantic"),
                         (".failed", "the text size stayed large, not gigantic\n"))
        self.assertEqual(self.resize("0A1B2C3D-0000-4000-8000-00000000000C", "large"),
                         (".failed", "no Simulator has the UDID 0A1B2C3D-0000-4000-8000-00000000000C\n"))

    def test_ends_with_the_tests_and_gives_way_to_the_next_relay(self):
        first = self.run_tests()
        [relay] = self.relays()
        second = self.run_tests()
        self.wait(lambda: len(self.relays()) == 1)
        self.assertNotEqual(self.relays(), [relay])
        self.assertEqual(self.ask(DEVICE, ".json", "{}")[0], ".sent")
        # The first run's end leaves the second's relay serving.
        first.stdin.close()
        first.wait(timeout=HANG_SECONDS)
        self.assertEqual(self.ask(DEVICE, ".json", "{}")[0], ".sent")
        self.end(second)
        self.assertEqual(self.relays(), [])
        self.assertEqual([path.name for path in self.folder.parent.iterdir()
                          if path.name.startswith("simulator-relay-")], [])

    def test_refuses_to_start_outside_a_test_run(self):
        result = subprocess.run([str(self.repo / "bin/simulator-relay"), "start"], env=self.env, capture_output=True,
                                text=True, timeout=HANG_SECONDS)
        self.assertEqual(result.returncode, 1)
        self.assertIn("no xcodebuild or Xcode started this", result.stderr)
        self.assertFalse(self.folder.exists())


class ScriptTests(unittest.TestCase):
    def test_parses_on_the_python_macos_ships(self):
        # Xcode's scripts may find no other.
        script = SOURCE / "bin/simulator-relay"
        ast.parse(script.read_bytes(), str(script), feature_version=(3, 9))


if __name__ == "__main__":
    unittest.main()
