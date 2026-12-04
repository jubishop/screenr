"""bin/check-ios's lane on the second Mac that the Git config value screenr.testHost names.

The value is an SSH destination, set outside the repository, which is public. bin/check-ios probes the host, pushes
the exact commit to the host's mirror, and runs _ios_lane_host.py there under home-infra's lane lock helper. That
holds Screenr's lane, one check at a time beside one PodHaven run, and the host's scheduled-jobs lock, shared, both
without waiting, so another Screenr check there, or a host job holding or waiting for that lock, means a busy lane.
The check's output streams back as it happens, and its logs and result bundles come back as a tar archive once it
ends. While the check lasts, a heartbeat on the SSH session's input tells the host the connection is alive."""

import contextlib
import json
import shlex
import subprocess
import sys
import tarfile
import threading
from pathlib import Path

import _ios_lane_host as host_side

CONFIG = "screenr.testHost"
# ServerAlive ends the client when the host stops answering, and the host ends the check when the heartbeat stops.
SSH_OPTIONS = ("-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15",
               "-o", "ServerAliveCountMax=4")
PROBE_TIMEOUT_SECONDS = 120
PUSH_TIMEOUT_SECONDS = 900
HEARTBEAT_SECONDS = 15
# How long ssh gets to exit after SIGTERM when this check stops.
STOP_SECONDS = 5
# Screenr's lane in the host's helper, and the helper's exit status, after a "busy: " line naming the holder, when
# the lane is busy.
SLOT = "screenr"
BUSY = 75
UNREACHABLE = 255
# The host's run tags each line it writes to stderr: 1 and 2 for the check's stdout and stderr, h for its own.
TAGS = {"1 ": sys.stdout, "2 ": sys.stderr, "h ": sys.stderr}


def configured_host(root, environment):
    try:
        result = subprocess.run(["git", "config", "--get", CONFIG], cwd=root, env=environment, capture_output=True,
                                text=True)
    except OSError:
        return None
    return result.stdout.strip() or None


def last_line(text):
    lines = text.strip().splitlines()
    return lines[-1] if lines else "no output"


class SecondMac:
    def __init__(self, host, root, environment):
        self.host = host
        self.root = root
        self.environment = environment
        self.code = Path(host_side.__file__).read_text()
        self.holder = None
        # The lane's checkout on the host, whose paths in the check's output become this checkout's.
        self.lane = None

    def ssh(self, command):
        return ["ssh", *SSH_OPTIONS, self.host, command]

    def host_command(self, *args):
        return shlex.join(["/usr/bin/python3", "-c", self.code, *args])

    def refusal(self, xcode):
        """Return why this check can't use the host, or None when the host can run it with this Xcode."""
        try:
            result = subprocess.run(self.ssh(self.host_command("probe")), cwd=self.root, env=self.environment,
                                    stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                    timeout=PROBE_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            return f"it did not answer within {PROBE_TIMEOUT_SECONDS} seconds"
        if result.returncode == UNREACHABLE:
            return f"it is unreachable: {last_line(result.stderr)}"
        try:
            facts = json.loads(result.stdout.strip().splitlines()[-1])
        except (ValueError, IndexError):
            return f"its probe failed with exit status {result.returncode}: {last_line(result.stderr)}"
        if facts.get("console") != facts.get("user"):
            return ("no one is logged in at its desktop"
                    + (", and FileVault is on, so it may still be locked" if facts.get("filevault") else ""))
        if facts.get("desktop"):
            return f"its desktop session refused a command: {last_line(facts['desktop'])}"
        if facts.get("xcode") != xcode:
            return f"its Xcode is {facts.get('xcode')!r}, not this Mac's {xcode!r}"
        if not facts.get("lane_lock"):
            return "it lacks home-infra's lane lock helper, which home-infra's bin/deploy-mac-mini installs"
        self.lane = facts.get("lane")
        return None

    def push(self, commit):
        """Send the commit to the host's mirror, returning why that failed, or None."""
        environment = {**self.environment, "GIT_SSH_COMMAND": shlex.join(["ssh", *SSH_OPTIONS])}
        try:
            result = subprocess.run(["git", "push", "--quiet", "--no-verify", f"{self.host}:{host_side.MIRROR}",
                                     f"+{commit}:{host_side.REFS}{commit}"],
                                    cwd=self.root, env=environment, stdin=subprocess.DEVNULL, capture_output=True,
                                    text=True, timeout=PUSH_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            return f"sending the commit to it took over {PUSH_TIMEOUT_SECONDS} seconds"
        if not result.returncode:
            return None
        # git's first line names the cause, such as the connection's or the mirror's; its last is generic advice.
        lines = result.stderr.strip().splitlines()
        return f"sending the commit to it failed: {lines[0].strip() if lines else 'no output'}"

    def attempt(self, revision, xcode, holder, arguments, evidence, started=lambda: None):
        """Run bin/check-ios in the host's lane unless another run holds the lane, which leaves self.holder naming it.

        Call started once the run there holds the lane. Return None for a held lane, else the SSH session's exit
        status, with the check's logs and result bundles, if it sent them, in the folder evidence."""
        helper = '"$HOME"/' + shlex.quote(host_side.LANE_LOCK)
        command = (f"/usr/bin/python3 {helper} {SLOT} {shlex.quote(holder)} "
                   f"{self.host_command('run', revision, xcode, *arguments)}")
        process = subprocess.Popen(self.ssh(command), cwd=self.root, env=self.environment, stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        ended = threading.Event()

        def heartbeat():
            while True:
                try:
                    process.stdin.write(b"\n")
                    process.stdin.flush()
                except OSError:
                    return
                if ended.wait(HEARTBEAT_SECONDS):
                    return

        def extract():
            # A run that made no evidence sends none; a damaged archive leaves what it held.
            try:
                with tarfile.open(fileobj=process.stdout, mode="r|") as archive:
                    archive.extractall(evidence, filter="data")
            except (tarfile.TarError, OSError):
                pass
            finally:
                process.stdout.read()

        threads = [threading.Thread(target=heartbeat, daemon=True), threading.Thread(target=extract, daemon=True)]
        for thread in threads:
            thread.start()
        running = False
        self.holder = None
        try:
            for raw in process.stderr:
                line = raw.decode(errors="replace").rstrip("\n")
                if line.startswith("busy: "):
                    self.holder = line.removeprefix("busy: ") or "another run"
                    continue
                tag, text = line[:2], line[2:]
                if tag not in TAGS:
                    tag, text = "2 ", line
                elif not running:
                    # Only the run there tags its lines, and it starts once it holds the lane.
                    running = True
                    started()
                if tag != "h " and self.lane:
                    text = text.replace(self.lane, str(self.root))
                print(text, file=TAGS[tag], flush=True)
            status = process.wait()
        except BaseException:
            # Ending the session closes its input, which tells the host to stop the check; the helper then frees the
            # lane.
            process.terminate()
            try:
                process.wait(STOP_SECONDS)
            except subprocess.TimeoutExpired:
                process.kill()
            raise
        finally:
            ended.set()
            for thread in threads:
                thread.join()
            with contextlib.suppress(OSError):
                process.stdin.close()
        return None if status == BUSY else status
