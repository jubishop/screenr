"""Exercise bin/check-ios's lane on a second Mac, which a fake ssh stands in for on this Mac.

The fake runs each remote command with /bin/sh in a session of its own, in the host's own home folder, with the
host's fakes for home-infra's lane lock helper and for the commands that only the host's desktop session takes ahead
of the simulated Xcode tools on PATH. It passes on none of the check's test settings except those spelled REMOTE_*, which reach the host
without REMOTE_. Like a real client, it relays its input to the session and closes the session's input when it
exits."""

import ast
import contextlib
import fcntl
import json
import os
import re
import signal
import subprocess
import sys
import time
import unittest

from _process_waits import HANG_SECONDS
from test_check_ios import RUNTIMES, SOURCE, UNCOMMITTED, CheckIOSFixture, with_templates

# How the lane's command starts: home-infra's lane lock helper, in the host's home.
LANE_COMMAND = '/usr/bin/python3 "$HOME"/'
SSH = f"LANE_COMMAND = {LANE_COMMAND!r}\nHANG_SECONDS = {HANG_SECONDS}\n" + r'''
import json, os, subprocess, sys, threading, time
args = sys.argv[1:]
with open(os.environ['SSH_EVENTS'], 'a') as stream:
    stream.write(json.dumps(args) + '\n')
index = 0
while args[index].startswith('-'):
    index += 2 if len(args[index]) == 2 and args[index][1] in 'BbcDEeFIiJLlmOoPpQRSWw' else 1
host, command = args[index], ' '.join(args[index + 1:])
if os.environ.get('FAKE_SSH_UNREACHABLE'):
    print(f'ssh: connect to host {host} port 22: Host is down', file=sys.stderr)
    sys.exit(255)
if os.environ.get('FAKE_SSH_PUSH_FAILS') and command.startswith('git-receive-pack '):
    print('fatal: the mirror is read-only', file=sys.stderr)
    sys.exit(128)
local = ('FAKE_', 'REMOTE_', 'SCREENR_', 'CHECK_EVENTS', 'SSH_EVENTS')
env = {key: value for key, value in os.environ.items() if not key.startswith(local)}
env.update({key[len('REMOTE_'):]: value for key, value in os.environ.items() if key.startswith('REMOTE_')})
env.update(HOME=os.environ['FAKE_SSH_HOME'], PATH=os.environ['FAKE_SSH_PATH'])
# A connection that fails once the check there prints this: the client exits, and the session's streams close with it.
lost = os.environ.get('FAKE_SSH_CONNECTION_LOST') if command.startswith(LANE_COMMAND) else None
streams = subprocess.PIPE if lost else None
session = subprocess.Popen(['/bin/sh', '-c', command], cwd=env['HOME'], env=env, stdin=subprocess.PIPE,
                           stdout=streams, stderr=streams, start_new_session=True)


def forward():
    try:
        while chunk := os.read(0, 1024):
            session.stdin.write(chunk)
            session.stdin.flush()
        session.stdin.close()
    except OSError:
        pass


threading.Thread(target=forward, daemon=True).start()
if lost:
    for line in session.stderr:
        sys.stderr.buffer.write(line)
        sys.stderr.buffer.flush()
        if lost.encode() in line:
            break
    # It fails only once the file FAKE_SSH_LOST_AFTER_FILE names exists, as a held step there writes once it runs,
    # so the host has a running step to stop however slowly a loaded Mac starts it, or once the session ends first.
    started, deadline = os.environ.get('FAKE_SSH_LOST_AFTER_FILE'), time.monotonic() + HANG_SECONDS
    while started and not os.path.exists(started) and session.poll() is None and time.monotonic() < deadline:
        time.sleep(0.05)
    print(f'Connection to {host} closed by remote host.', file=sys.stderr, flush=True)
    sys.exit(255)
sys.exit(session.wait())
'''
# Relative to the host's home folder, where home-infra's bin/deploy-mac-mini installs its lane lock helper.
HELPER = "Library/Application Support/home-infra/mac-mini/mac_mini_lane_lock.py"
# The helper as the lanes use it, under the host's Python 3.9: SLOT HOLDER COMMAND... takes the lane's slot
# exclusively, then the scheduled-jobs lock shared, both without waiting; while either is held, it runs nothing and
# exits 75 after printing "busy: " and that holder's lines. Otherwise it writes HOLDER's line into its slot's file and
# exits with COMMAND's status.
LANE_LOCK = r'''
import datetime, fcntl, os, subprocess, sys
slot, holder, command = sys.argv[1], sys.argv[2], sys.argv[3:]
folder = os.path.dirname(os.path.abspath(__file__))
os.makedirs(os.path.join(folder, 'lanes'), exist_ok=True)
own = open(os.path.join(folder, 'lanes', slot + '.lock'), 'a+')
jobs = open(os.path.join(folder, 'scheduled-jobs.lock'), 'a+')
for handle, operation in ((own, fcntl.LOCK_EX), (jobs, fcntl.LOCK_SH)):
    try:
        fcntl.flock(handle, operation | fcntl.LOCK_NB)
    except BlockingIOError:
        handle.seek(0)
        lines = '; '.join(line.strip() for line in handle.read().splitlines() if line.strip())
        print('busy: ' + (lines or 'another job'), file=sys.stderr, flush=True)
        sys.exit(75)
own.seek(0)
own.truncate()
own.write('%s, pid %d, since %s\n' % (holder, os.getpid(), datetime.datetime.now().astimezone().strftime('%Y-%m-%d %H:%M %Z')))
own.flush()
status = subprocess.run(command).returncode
sys.exit(128 - status if status < 0 else status)
'''
SUDO = r'''
import os, sys
args = sys.argv[1:]
while args[0].startswith('-'):
    args = args[2:] if args[0] == '-u' else args[1:]
os.execvp(args[0], args)
'''
LAUNCHCTL = r'''
import json, os, sys
args = sys.argv[1:]
assert args[:2] == ['asuser', str(os.getuid())], args
if os.environ.get('FAKE_DESKTOP_FAILURE'):
    print('Could not switch to audit session 0x186a1: 1: Operation not permitted', file=sys.stderr)
    sys.exit(1)
with open(os.environ['DESKTOP_EVENTS'], 'a') as stream:
    stream.write(json.dumps(args[2:]) + '\n')
os.execvp(args[2], args[2:])
'''
FDESETUP = r'''
import os, sys
assert sys.argv[1:] == ['isactive'], sys.argv
sys.exit(0 if os.environ.get('FAKE_FILEVAULT') else 1)
'''
HOST = "mini"
# The host's /usr/bin/python3, macOS's Python 3.9, which runs bin/_ios_lane_host.py.
HOST_PYTHON = (3, 9)
NIGHTLY = "nightly test runs, pid 1, since 2026-12-03 04:00 PST"
PODHAVEN = "PodHaven bin/test-all from studio for 0123456789ab, pid 2, since 2026-12-03 10:00 PST"
LOCAL_XCODE = "Xcode 27.0 Build version 27A266a"
# A check's steps with its Simulator tests on clones, and one at a time, when the other slots are held.
STEPS = ["xcodebuild", "swift", "xcodebuild", "simctl clone", "xcodebuild", "simctl shutdown", "simctl delete"]
ONE_AT_A_TIME = [*STEPS[:4], "simctl bootstatus", "simctl spawn", *STEPS[4:]]


class SecondMacTests(CheckIOSFixture):
    def setUp(self):
        super().setUp()
        base = self.events.parent
        self.remote_home = base / "remote-home"
        self.remote_home.mkdir()
        self.lanes = self.remote_home / "Library/Caches/screenr/check-ios-lanes"
        self.lane, self.mirror = self.lanes / "lane-1", self.lanes / "mirror.git"
        self.helper = self.remote_home / HELPER
        self.lock = self.helper.with_name("scheduled-jobs.lock")
        self.slot = self.helper.with_name("lanes") / "screenr.lock"
        self.helper.parent.mkdir(parents=True)
        self.helper.write_text(LANE_LOCK)
        commands = base / "remote-commands"
        commands.mkdir()
        for path, script in ((commands / "sudo", SUDO),
                             (commands / "launchctl", LAUNCHCTL), (commands / "fdesetup", FDESETUP)):
            path.write_text(f"#!{sys.executable}\n" + script)
            path.chmod(0o755)
        self.tool("ssh", SSH)
        self.remote_events = base / "remote-events.jsonl"
        self.ssh_events = base / "ssh.jsonl"
        self.desktop_events = base / "desktop.jsonl"
        remote_slots = base / "remote-slots"
        remote_slots.mkdir()
        self.env.update(FAKE_SSH_HOME=str(self.remote_home), SSH_EVENTS=str(self.ssh_events),
                        FAKE_SSH_PATH=os.pathsep.join([str(commands), str(self.tools), "/usr/bin", "/bin"]),
                        REMOTE_CHECK_EVENTS=str(self.remote_events), REMOTE_DESKTOP_EVENTS=str(self.desktop_events),
                        REMOTE_FAKE_RUNTIMES=json.dumps(RUNTIMES), REMOTE_SCREENR_CHECK_IOS_SLOT_DIR=str(remote_slots),
                        REMOTE_FAKE_DEVICES=json.dumps(with_templates({"devices": {}})),
                        REMOTE_SCREENR_CHECK_IOS_TEMPLATE_SETTLE="0",
                        REMOTE_SCREENR_IOS_PACKAGE_CACHE=str(base / "remote-cache"))
        (self.repo / "bin/pre-push-application").write_bytes((SOURCE / "bin/pre-push-application").read_bytes())
        (self.repo / "bin/pre-push-application").chmod(0o755)
        # The test's own folder, which the test user owns, stands in for the console the user is logged in at, and
        # Homebrew's folders, which may hold real tools, stay off the desktop session's PATH.
        self.set_host_constants(CONSOLE=repr(str(self.remote_home)), HOMEBREW="()")
        self.committed_checkout()
        self.git("config", "screenr.testHost", HOST)
        # The host's side ends on its own once its client goes, as it would on another Mac.
        self.addCleanup(self.wait_for_free_lane)

    def git(self, *args, cwd=None):
        return subprocess.run(["git", *args], cwd=cwd or self.repo, env=self.env, check=True, capture_output=True,
                              text=True).stdout.strip()

    def set_host_constants(self, **values):
        """Set constants in the checkout's copy of the host's side, which the check sends to the host."""
        path = self.repo / "bin/_ios_lane_host.py"
        text = path.read_text()
        for name, value in values.items():
            text, count = re.subn(rf"^{name} = .*$", f"{name} = {value}", text, count=1, flags=re.M)
            self.assertEqual(count, 1, name)
        path.write_text(text)

    def commit(self, message):
        self.git("add", "--all")
        self.git("-c", "user.name=Check", "-c", "user.email=check@example.invalid", "commit", "--quiet",
                 "--message", message)
        return self.git("rev-parse", "HEAD")

    def remote_steps(self):
        if not self.remote_events.exists():
            return []
        events = [json.loads(line)[:-1] for line in self.remote_events.read_text().splitlines()]
        return [event[0] if event[0] != "xcrun" else " ".join(event[1:3]) for event in events]

    def ssh_commands(self):
        if not self.ssh_events.exists():
            return []
        return [json.loads(line)[-1] for line in self.ssh_events.read_text().splitlines()]

    def lane_attempts(self):
        return [command for command in self.ssh_commands() if command.startswith(LANE_COMMAND)]

    @contextlib.contextmanager
    def holding_lane(self, holder=NIGHTLY, path=None, operation=fcntl.LOCK_EX):
        """Hold the host's scheduled-jobs lock, as its nightly test runs would, or path, until the block ends."""
        path = path or self.lock
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w") as lock:
            lock.write(holder + "\n")
            lock.flush()
            fcntl.flock(lock, operation | fcntl.LOCK_NB)
            yield

    def lane_free(self):
        with self.lock.open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return True
            except BlockingIOError:
                return False

    def wait_for_free_lane(self):
        if not self.lock.exists():
            return
        deadline = time.monotonic() + HANG_SECONDS
        while not self.lane_free():
            self.assertLess(time.monotonic(), deadline, "the second Mac's lane never freed")
            time.sleep(0.05)

    def pre_push(self):
        """Run the pre-push gate for a new branch at HEAD, as Git would."""
        line = f"refs/heads/feature {self.git('rev-parse', 'HEAD')} refs/heads/feature {'0' * 40}\n"
        return subprocess.run([str(self.repo / "bin/pre-push-application"), "origin", "git@example.invalid:x"],
                              cwd=self.repo, env=self.env, input=line, text=True, capture_output=True,
                              timeout=HANG_SECONDS)

    def assert_ran_here(self, result, *first_lines):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(result.stdout.splitlines()[:len(first_lines)], list(first_lines))
        self.assertEqual(self.steps(), STEPS)
        self.assertEqual(self.remote_steps(), [])

    def test_runs_on_the_second_mac_even_with_every_slot_here_held_and_records_its_pass_here(self):
        revision = self.git("rev-parse", "HEAD")
        self.assertNotEqual(self.pre_push().returncode, 0)
        with self.holding_slots(1, 2, 3):
            result = self.check("--test-timeout", "45")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        # Nothing ran here, and the host ran every step in its desktop session under nice.
        self.assertEqual(self.recorded(), [])
        self.assertEqual(self.remote_steps(), STEPS)
        [desktop] = [command for command in map(json.loads, self.desktop_events.read_text().splitlines())
                     if command[-1] != "true"]
        self.assertEqual(desktop[:4], ["sudo", "-n", "-H", "-u"])
        self.assertEqual(desktop[-8:], ["nice", "-n", "10", str(self.lane / "bin/check-ios"), "--test-timeout", "45",
                                        "--workers", "3"])
        events = [json.loads(line) for line in self.remote_events.read_text().splitlines()]
        test_run = next(event for event in events if event[-2] == "test")
        self.assertIn(str(self.lane / "ios/build/check/Tests.xcresult"), test_run)
        # The lane holds exactly the commit, and the helper held Screenr's slot in the run's name.
        self.assertEqual(self.git("rev-parse", "HEAD", cwd=self.lane), revision)
        [attempt] = self.lane_attempts()
        self.assertTrue(attempt.startswith(f"{LANE_COMMAND}'{HELPER}' screenr "), attempt)
        self.assertRegex(self.slot.read_text(), rf"^Screenr bin/check-ios from .+ for {revision[:12]}, pid \d+, "
                                                r"since \d{4}-\d\d-\d\d \d\d:\d\d")
        self.assertEqual(self.git("for-each-ref", "--format=%(refname)", cwd=self.mirror),
                         f"refs/check-ios/{revision}")
        # The output streamed back with the lane's paths as this checkout's, and the evidence came here.
        check = self.repo / "ios/build/check"
        self.assertIn(f"Running on the second Mac, {os.uname().nodename}, at {revision[:12]}.", result.stderr)
        self.assertIn("==> Simulator tests", result.stdout.splitlines())
        self.assertIn(f"iOS checks passed with no warnings. Logs and result bundles are in {check}.",
                      result.stdout.splitlines())
        self.assertNotIn(str(self.lane), result.stdout + result.stderr)
        self.assertEqual(sorted(path.name for path in check.iterdir()),
                         ["Release.xcresult", "Tests.xcresult", "package-resolution.log", "release-build.log",
                          "screenrkit-tests.log", "simulator-relay", "simulator-tests.log"])
        self.assertFalse((self.repo / "ios/build/second-mac").exists())
        self.assertEqual(result.stdout.splitlines()[-1],
                         f"Recorded the pass on the second Mac, {HOST}, for these iOS files, so the pre-push hook "
                         "accepts pushes of them, and bin/check-ios --reuse will not run the check again.")
        [record] = (self.repo / ".git/screenr-ios-checks").glob("*.json")
        self.assertEqual(json.loads(record.read_text())["xcode"], LOCAL_XCODE)
        accepted = self.pre_push()
        self.assertEqual(accepted.returncode, 0, accepted.stderr)
        self.assertIn(f"pre-push: the iOS files in feature passed bin/check-ios with {LOCAL_XCODE}", accepted.stderr)
        self.assertTrue(self.lane_free())

    def test_forwards_ipad_to_the_second_mac_without_recording_a_pass(self):
        with self.holding_slots(1, 2, 3):
            result = self.check("--ipad")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.recorded(), [])
        [desktop] = [command for command in map(json.loads, self.desktop_events.read_text().splitlines())
                     if command[-1] != "true"]
        self.assertIn("--ipad", desktop)
        self.assertIn("iPad UI tests passed with no warnings", result.stdout)
        self.assertNotIn("Recorded ", result.stdout)
        self.assertFalse((self.repo / ".git/screenr-ios-checks").exists())

    def test_sends_the_given_workers_to_the_second_mac_up_to_three(self):
        for given, sent in (("1", "1"), ("2", "2"), ("5", "3")):
            with self.subTest(workers=given):
                result = self.check("--workers", given)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                desktop = [command for command in map(json.loads, self.desktop_events.read_text().splitlines())
                           if command[-1] != "true"][-1]
                self.assertEqual(desktop[-2:], ["--workers", sent])

    def test_a_held_lane_sends_the_check_to_a_free_slot_here(self):
        other = "Screenr bin/check-ios from studio for ba9876543210, pid 3, since 2026-12-03 10:05 PST"
        for case, holder, path in (("a host job holds the lock", NIGHTLY, None),
                                   ("another Screenr check holds the slot", other, "slot")):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                self.ssh_events.unlink(missing_ok=True)
                with self.holding_lane(holder, path and self.slot):
                    result = self.check()
                self.assert_ran_here(result, f"Running on this Mac: the second Mac's lane is held by {holder}.",
                                     "Took iOS check slot 1 of 3.")
                self.assertEqual(len(self.lane_attempts()), 1)
                self.assertIn("Recorded this pass for these iOS files", result.stdout)

    def test_runs_on_the_second_mac_beside_a_podhaven_run_there(self):
        # PodHaven's lane holds its own slot and the scheduled-jobs lock shared, which leaves Screenr's lane free.
        with self.holding_lane(PODHAVEN, self.slot.with_name("podhaven.lock")), \
                self.holding_lane(PODHAVEN, operation=fcntl.LOCK_SH):
            result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.recorded(), [])
        self.assertEqual(self.remote_steps(), STEPS)

    def wait_for_both(self, **extra):
        """Start a check while the second Mac's lane and every slot here are held, once it says it waits."""
        check = self.start(**extra)
        self.assertEqual(check.stdout.readline(),
                         f"Waiting for the second Mac's lane, held by {NIGHTLY}, or an iOS check slot here: all 3 "
                         "are in use by other bin/check-ios runs on this Mac.\n")
        return check

    def test_a_check_waiting_for_both_takes_the_second_macs_lane_when_it_frees_first(self):
        updater = "mac-mini update, pid 2, since 2026-12-03 04:40 PST"
        with self.holding_slots(1, 2, 3):
            with self.holding_lane():
                check = self.wait_for_both(SCREENR_CHECK_IOS_REMOTE_POLL="0.2")
                # Another job takes the lock as the nightly runs let go, and the check says so once.
                self.lock.write_text(updater + "\n")
                self.assertEqual(check.stdout.readline(), f"The second Mac's lane is now held by {updater}.\n")
            output, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 0, output + error)
        self.assertRegex(output.splitlines()[0], r"^Took the second Mac's lane after waiting \d+\.\d minutes\.$")
        self.assertEqual(self.remote_steps(), STEPS)
        self.assertEqual(self.recorded(), [])
        self.assertGreater(len(self.lane_attempts()), 1)

    def test_a_check_waiting_for_both_takes_a_slot_here_when_one_frees_first(self):
        with self.holding_lane():
            with self.holding_slots(1, 3):
                with self.holding_slots(2):
                    check = self.wait_for_both()
                output, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 0, output + error)
        lines = output.splitlines()
        self.assertEqual(lines[0], f"Running on this Mac: the second Mac's lane is held by {NIGHTLY}.")
        self.assertRegex(lines[1], r"^Took iOS check slot 2 of 3 after waiting \d+\.\d minutes\.$")
        self.assertEqual(self.steps(), ONE_AT_A_TIME)
        self.assertEqual(self.remote_steps(), [])

    def test_stays_here_saying_why_when_the_second_mac_cant_run_it(self):
        refused = f"Running on this Mac: the second Mac, {HOST}, can't run it: "
        cases = [
            ("unreachable", {"FAKE_SSH_UNREACHABLE": "1"},
             refused + f"it is unreachable: ssh: connect to host {HOST} port 22: Host is down."),
            ("desktop refuses", {"REMOTE_FAKE_DESKTOP_FAILURE": "1"},
             refused + "its desktop session refused a command: Could not switch to audit session 0x186a1: 1: "
                       "Operation not permitted."),
            ("another Xcode", {"REMOTE_FAKE_XCODE_VERSION": "Xcode 27.1\nBuild version 27B5"},
             refused + f"its Xcode is 'Xcode 27.1 Build version 27B5', not this Mac's '{LOCAL_XCODE}'."),
            ("push fails", {"FAKE_SSH_PUSH_FAILS": "1"},
             refused + "sending the commit to it failed: fatal: the mirror is read-only."),
            ("given Simulator", {}, "Running on this Mac: --simulator names a Simulator on this Mac."),
        ]
        for case, extra, reason in cases:
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                self.ssh_events.unlink(missing_ok=True)
                args = ("--simulator", "MY-UDID") if case == "given Simulator" else ()
                result = self.check(*args, **extra)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(result.stdout.splitlines()[:2], [reason, "Took iOS check slot 1 of 3."])
                self.assertEqual(self.steps()[:2], ["xcodebuild", "swift"])
                self.assertEqual(self.lane_attempts(), [])
                self.assertEqual(self.remote_steps(), [])
        differ = ("Running on this Mac: the iOS files or the check's own scripts differ from HEAD, and the second "
                  "Mac checks only a commit.")
        # A pass can still be recorded when only the check's own scripts differ.
        for name, first_lines in (("ios/Draft.swift", [UNCOMMITTED, differ]), ("bin/_ios_packages.py", [differ])):
            with self.subTest(case=f"uncommitted {name}"):
                self.events.unlink(missing_ok=True)
                self.ssh_events.unlink(missing_ok=True)
                path = self.repo / name
                original = path.read_bytes() if path.exists() else None
                path.write_text((path.read_text() if original else "") + "\n# draft\n")
                try:
                    self.assert_ran_here(self.check(), *first_lines, "Took iOS check slot 1 of 3.")
                finally:
                    path.unlink() if original is None else path.write_bytes(original)
                self.assertEqual(self.ssh_commands(), [])
        # Whatever else keeps the check here, it says that its pass can't be recorded.
        draft = self.repo / "ios/Draft.swift"
        draft.write_text("// draft\n")
        result = self.check("--simulator", "MY-UDID")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(result.stdout.splitlines()[:2],
                         [UNCOMMITTED, "Running on this Mac: --simulator names a Simulator on this Mac."])
        draft.unlink()
        # The root user owns /, as it does the console while no one is logged in.
        self.set_host_constants(CONSOLE=repr("/"))
        self.commit("Log out of the second Mac's desktop")
        for case, extra, reason in (("no desktop login", {}, "no one is logged in at its desktop"),
                                    ("no desktop login under FileVault", {"REMOTE_FAKE_FILEVAULT": "1"},
                                     "no one is logged in at its desktop, and FileVault is on, so it may still be "
                                     "locked")):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                self.ssh_events.unlink(missing_ok=True)
                self.assert_ran_here(self.check(**extra), refused + reason + ".", "Took iOS check slot 1 of 3.")
                self.assertEqual(self.lane_attempts(), [])
        # A host that home-infra's bin/deploy-mac-mini hasn't given the lane lock helper.
        self.set_host_constants(CONSOLE=repr(str(self.remote_home)))
        self.commit("Log back in at the second Mac's desktop")
        self.helper.unlink()
        self.events.unlink(missing_ok=True)
        self.ssh_events.unlink(missing_ok=True)
        self.assert_ran_here(self.check(), refused + "it lacks home-infra's lane lock helper, which home-infra's "
                                           "bin/deploy-mac-mini installs.", "Took iOS check slot 1 of 3.")
        self.assertEqual(self.lane_attempts(), [])

    def test_comes_back_here_when_the_connection_fails_during_the_run(self):
        release = self.events.parent / "release-remote-tests"
        started = release.with_name(release.name + ".started")
        result = self.check(FAKE_SSH_CONNECTION_LOST="==> Simulator tests", FAKE_SSH_LOST_AFTER_FILE=str(started),
                            REMOTE_FAKE_HOLD_TEST=str(release))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        lines = result.stdout.splitlines()
        reason = f"Running on this Mac: the connection to the second Mac, {HOST}, failed during its run."
        self.assertEqual(lines[lines.index("==> Simulator tests") + 1:][:2], [reason, "Took iOS check slot 1 of 3."])
        self.assertIn(f"Connection to {HOST} closed by remote host.", result.stderr)
        self.assertEqual(self.steps(), STEPS)
        self.assertIn("Recorded this pass for these iOS files", result.stdout)
        # The host stopped its check once the connection's input ended, and freed the lane.
        self.wait_for_free_lane()
        self.assert_stopped(started)

    def test_comes_back_here_when_the_run_there_ends_without_a_result(self):
        # A file where the lane's checkout goes keeps the host from preparing it.
        self.lanes.mkdir(parents=True)
        self.lane.write_text("not a checkout\n")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Could not prepare the second Mac's lane: git worktree add", result.stderr)
        self.assertEqual(result.stdout.splitlines()[:2],
                         [f"Running on this Mac: the second Mac, {HOST}, ended its run with exit status 3 and no "
                          "result.", "Took iOS check slot 1 of 3."])
        self.assertEqual(self.steps(), STEPS)
        self.assertEqual(self.remote_steps(), [])

    def test_a_failure_on_the_second_mac_fails_the_check_with_its_logs_here(self):
        result = self.check(REMOTE_FAKE_OUTPUT_SWIFT="error: no such module", REMOTE_FAKE_STATUS_SWIFT="1")
        self.assertNotEqual(result.returncode, 0)
        log = self.repo / "ios/build/check/screenrkit-tests.log"
        self.assertIn("error: no such module", result.stderr)
        self.assertIn(f"ScreenrKit tests failed with status 1; see {log}", result.stderr)
        self.assertEqual(result.stderr.splitlines()[-1],
                         f"bin/check-ios failed on the second Mac, {HOST}; its logs and result bundles are in "
                         f"{log.parent}.")
        self.assertIn("error: no such module", log.read_text())
        self.assertEqual(self.recorded(), [])
        self.assertEqual(self.remote_steps(), ["xcodebuild", "swift"])
        self.assertFalse((self.repo / ".git/screenr-ios-checks").exists())

    def test_stopping_the_check_stops_its_run_on_the_second_mac_and_frees_the_lane(self):
        release = self.events.parent / "release-remote-tests"
        check = self.start(REMOTE_FAKE_HOLD_TEST=str(release))
        self.wait_for(release.with_name(release.name + ".started"), "the second Mac's test run", check)
        check.send_signal(signal.SIGTERM)
        _, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 130, error)
        self.assertIn("bin/check-ios stopped before it finished.", error)
        self.wait_for_free_lane()
        self.assert_stopped(release.with_name(release.name + ".started"))
        self.assertEqual(self.remote_steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_the_evidence_leaves_out_links_out_of_it(self):
        release = self.events.parent / "release-remote-tests"
        check = self.start(REMOTE_FAKE_HOLD_TEST=str(release))
        self.wait_for(release.with_name(release.name + ".started"), "the second Mac's test run", check)
        # A link out of the evidence, as the build-slot hand-off makes, and one within it.
        evidence = self.lane / "ios/build/check"
        (evidence / "build-slot").mkdir()
        (evidence / "build-slot/xcodebuild").symlink_to(self.lane / "bin/_build_slot.py")
        (evidence / "build-slot/up").symlink_to("../../check-ios")
        (evidence / "latest.log").symlink_to("simulator-tests.log")
        release.write_text("done")
        output, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 0, output + error)
        here = self.repo / "ios/build/check"
        self.assertEqual(os.readlink(here / "latest.log"), "simulator-tests.log")
        self.assertEqual(list((here / "build-slot").iterdir()), [])
        self.assertTrue((here / "Tests.xcresult").is_dir())

    def test_the_lane_keeps_only_the_commits_files_and_its_build_output(self):
        self.assertEqual(self.check().returncode, 0)
        first = self.git("rev-parse", "HEAD")
        # Files a run left in the lane, inside and outside its build output.
        (self.lane / "notes.txt").write_text("left behind\n")
        (self.lane / "ios/ScreenrKit/.build").mkdir(parents=True)
        (self.lane / "ios/ScreenrKit/.build/state").write_text("ignored\n")
        (self.lane / "ios/build/warm").write_text("kept\n")
        (self.repo / "ios/App.swift").write_text("struct App { let next = 1 }\n")
        self.set_host_constants(MIRROR_REFS="0")
        second = self.commit("Change the app")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn(f"at {second[:12]}.", result.stderr)
        self.assertEqual(self.git("rev-parse", "HEAD", cwd=self.lane), second)
        self.assertEqual((self.lane / "ios/App.swift").read_text(), "struct App { let next = 1 }\n")
        self.assertFalse((self.lane / "notes.txt").exists())
        self.assertFalse((self.lane / "ios/ScreenrKit/.build").exists())
        self.assertEqual((self.lane / "ios/build/warm").read_text(), "kept\n")
        # The mirror keeps the newest MIRROR_REFS commits besides the one checked.
        self.assertEqual(self.git("for-each-ref", "--format=%(refname)", cwd=self.mirror),
                         f"refs/check-ios/{second}")
        self.assertNotEqual(first, second)


class LaneHostPythonTests(unittest.TestCase):
    def test_the_hosts_side_parses_on_the_hosts_python(self):
        # The other tests run it on this machine's /usr/bin/python3, the host's 3.9 on a Mac but newer on CI's Linux,
        # where syntax newer than the host's, such as 3.10's match, would pass them and stop it only on the host (#890).
        ast.parse((SOURCE / "bin/_ios_lane_host.py").read_bytes(), "bin/_ios_lane_host.py",
                  feature_version=HOST_PYTHON)


if __name__ == "__main__":
    unittest.main()
