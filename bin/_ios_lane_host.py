"""The second Mac's side of bin/check-ios's lane, which bin/check-ios sends over SSH to /usr/bin/python3 -c.

It runs under the host's Python 3.9, so it uses nothing newer.

probe prints, as one JSON line, who holds the host's desktop, whether FileVault is on, whether the desktop session
takes commands, the host's Xcode, whether it has home-infra's lane lock helper, and the lane's checkout, so
bin/check-ios can refuse the host. It also creates the mirror that bin/check-ios pushes the commit to.

run REVISION XCODE [ARGUMENTS...] runs once that helper holds Screenr's lane on the host, which records the check's
holder line, and the host's scheduled-jobs lock, shared. It refuses an Xcode other than XCODE, checks out REVISION in
the lane's checkout with only that commit's files besides the build output in ios/build, and runs that checkout's
bin/check-ios with ARGUMENTS in the desktop session under nice. It prefixes each line of the check's output with 1 or
2 for the stream it came from, and each of its own messages with h, and writes them to stderr, then writes the
check's ios/build/check to stdout as a tar archive. bin/check-ios writes a line to stdin every few seconds; when stdin
ends or goes quiet for HEARTBEAT_TIMEOUT_SECONDS, the connection is gone, so it stops the check, and the helper then
frees the lane."""

import json
import os
import pwd
import shutil
import subprocess
import sys
import tarfile
import threading
import time
from pathlib import Path

# Relative to the host's home folder: home-infra's helper, which bin/deploy-mac-mini there installs, holds Screenr's
# lane and the scheduled-jobs lock that home-infra's jobs on the host take, so none starts under a check.
LANE_LOCK = "Library/Application Support/home-infra/mac-mini/mac_mini_lane_lock.py"
LANES = "Library/Caches/screenr/check-ios-lanes"
MIRROR = LANES + "/mirror.git"
LANE = LANES + "/lane-1"
REFS = "refs/check-ios/"
# The mirror keeps this many of the newest commits pushed to it, besides the one a run checks.
MIRROR_REFS = 20
# The check's build output, which every checkout keeps between runs, so the lane's next run builds on it.
# bin/check-ios replaces its ios/build/check and starts its builds over when the packages change.
BUILD_OUTPUT = "/ios/build/"
EVIDENCE = "ios/build/check"
HEARTBEAT_TIMEOUT_SECONDS = 120
STOP_GRACE_SECONDS = 20
HOMEBREW = ("/opt/homebrew/bin", "/usr/local/bin")
# Its owner is the user at the desktop.
CONSOLE = "/dev/console"
# Exit statuses besides bin/check-ios's 0 and 1; the helper adds 75 for a busy lane, and ssh 255 for a failed
# connection.
LANE_FAILED = 3
STOPPED = 4
WRITE = threading.Lock()


def say(message):
    write_line(b"h ", message.encode() + b"\n")


def write_line(tag, line):
    # Once the connection is gone, output has nowhere to go, but the check still has to be stopped.
    with WRITE:
        try:
            sys.stderr.buffer.write(tag + line)
            sys.stderr.buffer.flush()
        except OSError:
            pass


def git(*args, cwd=None):
    result = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"git {' '.join(args)} failed: {(result.stderr or result.stdout).strip()}")
    return result.stdout.strip()


def desktop(user, command):
    """command in the desktop session, where the Simulator and its UI tests run, under nice.

    Root can join that session; launchctl asuser alone can't. sudo -u resets the environment, so this passes PATH,
    with Homebrew's Python ahead of the system's when PATH lacks it, and LANG."""
    path = os.environ.get("PATH", os.defpath).split(os.pathsep)
    path = [entry for entry in HOMEBREW if entry not in path] + path
    return ["sudo", "-n", "launchctl", "asuser", str(user.pw_uid), "sudo", "-n", "-H", "-u", user.pw_name,
            "env", "PATH=" + os.pathsep.join(path), "LANG=en_US.UTF-8", "nice", "-n", "10", *command]


def output_of(command):
    result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return result.returncode, result.stdout.strip()


def xcode():
    """The selected Xcode, in the words bin/check-ios records it with."""
    result = subprocess.run(["xcodebuild", "-version"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    return " ".join(result.stdout.split()) if result.returncode == 0 else None


def probe():
    user = pwd.getpwuid(os.getuid())
    home = Path.home()
    if not (home / MIRROR / "HEAD").exists():
        (home / MIRROR).mkdir(parents=True, exist_ok=True)
        git("init", "--quiet", "--bare", str(home / MIRROR))
    console = pwd.getpwuid(os.stat(CONSOLE).st_uid).pw_name
    report = {"user": user.pw_name, "console": console, "lane": str(home / LANE)}
    if console != user.pw_name:
        report["filevault"] = output_of(["fdesetup", "isactive"])[0] == 0
    else:
        status, text = output_of(desktop(user, ["true"]))
        report["desktop"] = "" if status == 0 else text or f"exit status {status}"
    report["xcode"] = xcode()
    report["lane_lock"] = (home / LANE_LOCK).is_file()
    print(json.dumps(report))
    return 0


def prepare(revision):
    """Check out revision in the lane with only its files and the build output, keeping the lane's path."""
    home = Path.home()
    mirror, lane = home / MIRROR, home / LANE
    try:
        git("checkout", "--quiet", "--detach", "--force", revision, cwd=lane)
    except (OSError, RuntimeError):
        # A missing or broken worktree, such as one whose mirror was made again, is made again.
        shutil.rmtree(lane, ignore_errors=True)
        git("worktree", "prune", cwd=mirror)
        git("worktree", "add", "--quiet", "--detach", "--force", str(lane), revision, cwd=mirror)
    git("clean", "-ffdxq", "-e", BUILD_OUTPUT, cwd=lane)
    if git("rev-parse", "HEAD", cwd=lane) != revision or git("status", "--porcelain", cwd=lane):
        raise RuntimeError(f"the lane's checkout {lane} does not hold exactly {revision}")
    refs = git("for-each-ref", "--sort=-committerdate", "--format=%(refname)", REFS, cwd=mirror).split()
    stale = [ref for ref in refs if ref != REFS + revision][MIRROR_REFS:]
    if stale:
        subprocess.run(["git", "update-ref", "--stdin"], cwd=mirror, check=True, text=True,
                       input="".join(f"delete {ref}\n" for ref in stale))
    subprocess.run(["git", "gc", "--auto", "--quiet"], cwd=mirror, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL)
    return lane


def relay(stream, tag):
    for line in iter(stream.readline, b""):
        write_line(tag, line if line.endswith(b"\n") else line + b"\n")


def watch_heartbeat(beats):
    try:
        while os.read(0, 1024):
            beats["last"] = time.monotonic()
    except OSError:
        pass
    beats["ended"] = True


def stop(process):
    """Stop the check's process group, which sudo keeps and root's processes from sudo share, so root signals it."""
    for name in ("TERM", "KILL"):
        subprocess.run(["sudo", "-n", "kill", "-" + name, "--", f"-{process.pid}"], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL)
        try:
            process.wait(timeout=STOP_GRACE_SECONDS)
            return
        except subprocess.TimeoutExpired:
            pass


def inside(member):
    """Leave out a link out of the evidence, such as the build-slot hand-off's to bin/_build_slot.py, which
    bin/check-ios would refuse to extract."""
    if (member.issym() or member.islnk()) and (member.linkname.startswith("/") or ".." in member.linkname.split("/")):
        return None
    return member


def send_evidence(lane):
    """Write the check's logs and result bundles to stdout as a tar archive."""
    evidence = lane / EVIDENCE
    if not evidence.is_dir():
        return
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
        for path in sorted(evidence.iterdir()):
            archive.add(str(path), arcname=path.name, filter=inside)
    sys.stdout.buffer.flush()


def run(revision, expected_xcode, *arguments):
    user = pwd.getpwuid(os.getuid())
    # The Xcode mirror swaps Xcode only under the scheduled-jobs lock, so it can't change during the check.
    selected = xcode()
    if selected != expected_xcode:
        say(f"The second Mac's Xcode is now {selected!r}, not {expected_xcode!r}")
        return LANE_FAILED
    try:
        lane = prepare(revision)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        say(f"Could not prepare the second Mac's lane: {error}")
        return LANE_FAILED
    say(f"Running on the second Mac, {os.uname().nodename}, at {revision[:12]}.")
    beats = {"last": time.monotonic(), "ended": False}
    threading.Thread(target=watch_heartbeat, args=(beats,), daemon=True).start()
    process = subprocess.Popen(desktop(user, [str(lane / "bin/check-ios"), *arguments]), cwd=lane,
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               start_new_session=True)
    relays = [threading.Thread(target=relay, args=(stream, tag))
              for stream, tag in ((process.stdout, b"1 "), (process.stderr, b"2 "))]
    for thread in relays:
        thread.start()
    while process.poll() is None:
        quiet = time.monotonic() - beats["last"]
        if beats["ended"] or quiet > HEARTBEAT_TIMEOUT_SECONDS:
            say("bin/check-ios's connection to the second Mac ended; stopping its check there"
                if beats["ended"] else f"bin/check-ios on the primary Mac went {round(quiet)} seconds without a "
                                       "heartbeat; stopping its check there")
            stop(process)
            for thread in relays:
                thread.join(STOP_GRACE_SECONDS)
            return STOPPED
        time.sleep(1)
    for thread in relays:
        thread.join(STOP_GRACE_SECONDS)
    if process.returncode not in (0, 1):
        say(f"bin/check-ios ended on the second Mac with exit status {process.returncode}")
        return LANE_FAILED
    send_evidence(lane)
    return process.returncode


def main():
    mode, *args = sys.argv[1:]
    if mode == "probe":
        return probe()
    if mode == "run":
        try:
            return run(*args)
        except Exception as error:
            # Only the check's own result may read as a pass or a failure; anything else sends the check back.
            say(f"The second Mac's lane failed: {error!r}")
            return LANE_FAILED
    raise SystemExit(f"unknown mode {mode!r}")


if __name__ == "__main__":
    sys.exit(main())
