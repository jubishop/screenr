"""Verify bin/check-ios with simulated Xcode tools, so it runs on any platform."""

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

from _process_waits import HANG_SECONDS
from test_ios_packages import EXTRACT, data_id, package_artifacts

SOURCE = Path(__file__).resolve().parents[1]
APP_INTENTS_NOTICE = ("2026-10-13 16:01:06.345 appintentsmetadataprocessor[47552:59012224] warning: "
                      "Metadata extraction skipped, no AppIntents.framework dependency found")
RUNTIMES = {"runtimes": [
    {"platform": "iOS", "isAvailable": True, "version": "26.4", "name": "iOS 26.4",
     "identifier": "runtime-26-4", "supportedDeviceTypes": [
         {"name": "iPhone 17 Pro", "productFamily": "iPhone", "identifier": "iphone-17-pro"}]},
    {"platform": "iOS", "isAvailable": True, "version": "27.0", "name": "iOS 27.0", "buildversion": "24A100",
     "identifier": "runtime-27-0", "supportedDeviceTypes": [
         {"name": "iPad Pro", "productFamily": "iPad", "identifier": "ipad-pro"},
         {"name": "iPhone 18 Pro", "productFamily": "iPhone", "identifier": "iphone-18-pro"},
         {"name": "iPhone 18 Pro Max", "productFamily": "iPhone", "identifier": "iphone-18-pro-max"}]},
    {"platform": "iOS", "isAvailable": False, "version": "28.0", "name": "iOS 28.0",
     "identifier": "runtime-28-0", "supportedDeviceTypes": []},
    {"platform": "watchOS", "isAvailable": True, "version": "30.0", "name": "watchOS 30.0",
     "identifier": "runtime-watch", "supportedDeviceTypes": []},
]}
# The settled Simulator templates that checks clone, as a Mac where checks have run has them, for the newest runtime
# and the simulated Xcode.
TEMPLATE_SUFFIX = ", iOS 27.0 (24A100), Xcode 27.0 Build version 27A266a, v2"
TEMPLATE = "screenr-template iPhone 18 Pro" + TEMPLATE_SUFFIX
TEMPLATES = [{"name": TEMPLATE, "udid": "TEMPLATE-UDID", "state": "Shutdown"},
             {"name": "screenr-template iPad Pro" + TEMPLATE_SUFFIX, "udid": "IPAD-TEMPLATE-UDID", "state": "Shutdown"}]


def with_templates(devices):
    """Return this simctl device listing with the settled templates added."""
    return {"devices": {**devices["devices"], "runtime-27-0": [*devices["devices"].get("runtime-27-0", []), *TEMPLATES]}}


# Variables the tools must not inherit: a macOS SDKROOT, and those that tie Git to
# one repository, such as the GIT_DIR that Git exports to hooks in a linked worktree.
UNWANTED = {"SDKROOT", *subprocess.run(["git", "rev-parse", "--local-env-vars"], check=True,
                                       capture_output=True, text=True).stdout.split()}
# Each simulated tool records its arguments and which of SDKROOT and the GIT_
# variables it saw, then prints and exits as the test configures it. It bounds
# a wait as the tests do, with HANG_SECONDS.
RECORD = f"HANG_SECONDS = {HANG_SECONDS}\n" + """import json, os, sys
from pathlib import Path
def record(*event):
    seen = sorted(name for name in os.environ if name == 'SDKROOT' or name.startswith('GIT_'))
    with open(os.environ['CHECK_EVENTS'], 'a') as stream:
        stream.write(json.dumps([*event, seen]) + '\\n')
def finish(step):
    print(os.environ.get('FAKE_OUTPUT_' + step, ''))
    sys.exit(int(os.environ.get('FAKE_STATUS_' + step, '0')))
def build_into(option):
    # Leave build output in the directory the option names, as the real tool does,
    # with the package artifacts SwiftPM extracts there.
    output = Path(sys.argv[sys.argv.index(option) + 1])
    output.mkdir(parents=True, exist_ok=True)
    (output / 'built').touch()
    extract(output)
def hang(step):
    # Start as slowly as FAKE_DELAY_<step> seconds, as on a loaded Mac. Then
    # never return, as Simulator tools can under heavy load, and report the
    # process ID and its parent's, the process that started the tool. With
    # FAKE_CHILD_<step>, first start a child that shares the tool's output and
    # never returns either, and report its ID too, as Xcode 27.3's simctl, a
    # Bash script, runs xcodebuild -runFirstLaunch, which waited for an
    # administrator's password (#847).
    import time
    time.sleep(float(os.environ.get('FAKE_DELAY_' + step, '0')))
    if os.environ.get('FAKE_HANG_' + step):
        pids = [os.getpid(), os.getppid()]
        if os.environ.get('FAKE_CHILD_' + step):
            import subprocess
            pids.append(subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(600)'],
                                         stdin=subprocess.DEVNULL).pid)
        pid = Path(os.environ['FAKE_HANG_' + step])
        written = pid.with_name(pid.name + '.tmp')
        written.write_text(' '.join(map(str, pids)))
        written.rename(pid)
        time.sleep(600)
def hold(step):
    # Run, as a long step does, until the test makes the file FAKE_HOLD_<step>
    # names, once this has written its process ID to that path with .started
    # appended.
    if os.environ.get('FAKE_HOLD_' + step):
        import time
        release = Path(os.environ['FAKE_HOLD_' + step])
        release.with_name(release.name + '.started').write_text(str(os.getpid()))
        # As long as a hung fake sleeps, past every wait on it, so only a stop
        # ends it while its test runs.
        deadline = time.monotonic() + 600
        while not release.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
def hang_with_child(step):
    # Start as slowly as FAKE_DELAY_<step> seconds, as on a loaded Mac. Then
    # hang with a child in the same process group and a grandchild in its own
    # process group (as SwiftPM runs swiftpm-testing-helper) that keeps any
    # inherited descriptor such as BUILD_SLOT_FD, and report every process ID
    # only once all three are ready and the step has said it started. A
    # SIGTERM to the step writes its process ID beside them, in a file named
    # with .terminated appended, before the step ignores it or ends.
    import time
    time.sleep(float(os.environ.get('FAKE_DELAY_' + step, '0')))
    if os.environ.get('FAKE_HANG_' + step):
        import signal, subprocess
        pids = Path(os.environ['FAKE_HANG_' + step])
        exits_on_term = bool(os.environ.get('FAKE_EXIT_ON_TERM_' + step))
        def terminated(signum, frame):
            pids.with_name(pids.name + '.terminated').write_text(str(os.getpid()))
            if exits_on_term:
                signal.signal(signal.SIGTERM, signal.SIG_DFL)
                os.kill(os.getpid(), signal.SIGTERM)
        signal.signal(signal.SIGTERM, terminated)
        helper_code = (
            "import os, signal, time; "
            "signal.signal(signal.SIGTERM, signal.SIG_IGN); "
            "fd = os.environ.get('BUILD_SLOT_FD'); "
            "fd is not None and os.fstat(int(fd)); "
            "print(os.getpid(), flush=True); "
            "os.close(1); "
            "time.sleep(600)"
        )
        child_code = (
            "import os, signal, subprocess, sys, time; "
            + ("" if exits_on_term else "signal.signal(signal.SIGTERM, signal.SIG_IGN); ")
            + "helper = subprocess.Popen([sys.executable, '-c', sys.argv[1]], "
            "stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, "
            "start_new_session=True, close_fds=False); "
            "pid = helper.stdout.readline().decode().strip(); "
            "helper.stdout.close(); "
            "assert pid.isdigit(), 'helper never started'; "
            "print(pid, flush=True); "
            "os.close(1); "
            "time.sleep(600)"
        )
        child = subprocess.Popen([sys.executable, '-c', child_code, helper_code],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                 close_fds=False)
        helper_pid = child.stdout.readline().decode().strip()
        child.stdout.close()
        assert helper_pid.isdigit(), 'helper never started'
        print(step + ' started', flush=True)
        written = pids.with_name(pids.name + '.tmp')
        written.write_text(f'{os.getpid()} {child.pid} {helper_pid}')
        written.rename(pids)
        time.sleep(600)
""" + EXTRACT
XCODEBUILD = RECORD + """
if sys.argv[1:] == ['-version']:
    print(os.environ.get('FAKE_XCODE_VERSION', 'Xcode 27.0\\nBuild version 27A266a'))
    sys.exit(0)
if sys.argv[1:] == ['-checkFirstLaunchStatus']:
    # Xcode's first-launch install is done unless FAKE_STATUS_FIRST_LAUNCH says it is pending.
    sys.exit(int(os.environ.get('FAKE_STATUS_FIRST_LAUNCH', '0')))
record('xcodebuild', *sys.argv[1:])
if '-resolvePackageDependencies' in sys.argv:
    build_into('-clonedSourcePackagesDirPath')
    finish('RESOLVE')
build_into('-derivedDataPath')
# BUILD, TEST, or TEST_WITHOUT_BUILDING, or SECOND_RERUN for the second rerun, which runs test-without-building too.
step = sys.argv[-1].upper().replace('-', '_')
bundle = Path(sys.argv[sys.argv.index('-resultBundlePath') + 1])
if bundle.name == 'SecondRerun.xcresult':
    step = 'SECOND_RERUN'
bundle.mkdir(parents=True)
(bundle / 'build.json').write_text(os.environ.get('FAKE_BUILD_RESULTS_' + step, json.dumps(
    {'errorCount': 0, 'warningCount': 0, 'analyzerWarningCount': 0})))
(bundle / 'summary.json').write_text(os.environ.get('FAKE_TEST_SUMMARY_' + step, os.environ.get(
    'FAKE_TEST_SUMMARY', json.dumps({'result': 'Passed', 'passedTests': 6, 'failedTests': 0, 'skippedTests': 0}))))
# The crash logs XCTest attached to the run's tests, as [test, app, process ID] lists, and the diagnostics, as
# files' paths and text.
(bundle / 'crashes.json').write_text(os.environ.get('FAKE_CRASHES_' + step, '[]'))
(bundle / 'diagnostics.json').write_text(os.environ.get('FAKE_DIAGNOSTICS_' + step, '{}'))
def ask(name, body, answered):
    # Ask the check's Simulator relay as SimulatorRelay.swift does, in the
    # folder named for the Simulator the test runs on: the check's own, or with
    # FAKE_RELAY_DEVICE, a clone's. Wait until the check answers or gives up,
    # record what the test saw the moment the answer appeared, and return it.
    import time
    destination = sys.argv[sys.argv.index('-destination') + 1]
    device = os.environ.get('FAKE_RELAY_DEVICE') or destination.split('id=')[1]
    relay = Path(os.environ['TEST_RUNNER_SCREENR_SIMULATOR_RELAY']) / device
    relay.mkdir(parents=True, exist_ok=True)
    request = relay / name
    (relay / (name + '.tmp')).write_text(body)
    (relay / (name + '.tmp')).rename(request)
    def outcome():
        for suffix in (answered, '.failed'):
            try:
                return suffix, request.with_suffix(suffix).read_text()
            except FileNotFoundError:
                pass
    # Read the outcome and look for the request the moment the outcome
    # appears, polling often, as a waiting test may.
    deadline = time.monotonic() + HANG_SECONDS
    while not (seen := outcome()) and time.monotonic() < deadline:
        time.sleep(0.01)
    suffix, text = seen or (None, None)
    record('delivered', suffix, request.exists(), text)
    return suffix, text
if step == 'TEST' and os.environ.get('FAKE_PUSH'):
    # Ask for a push as PushTests does, and fail with the check's reason.
    suffix, text = ask('friend-request.json', os.environ['FAKE_PUSH'], '.sent')
    if suffix == '.failed':
        print('PushTests.swift:70: error: -[PushTests testAcceptsAFriendRequestFromItsPush] : failed: '
              'xcrun simctl push failed: ' + text)
        sys.exit(65)
if step == 'TEST' and os.environ.get('FAKE_TEXT_SIZE'):
    # Ask for a text size as TextSizeTests does, and fail with the check's reason.
    suffix, text = ask('larger.textsize', os.environ['FAKE_TEXT_SIZE'], '.set')
    if suffix == '.failed':
        print('TextSizeTests.swift:30: error: -[TextSizeTests '
              'testAComposersFieldReturnsToItsHeightWhenTheTextShrinks] : failed: '
              'xcrun simctl ui content_size failed: ' + text)
        sys.exit(65)
if step == 'TEST' and os.environ.get('FAKE_SCREENSHOT') and os.environ.get('TEST_RUNNER_SCREENR_SCREENSHOTS'):
    # Take a screenshot as AppStoreScreenshotTests does, where the check says.
    shots = Path(os.environ['TEST_RUNNER_SCREENR_SCREENSHOTS'])
    shots.mkdir(parents=True, exist_ok=True)
    (shots / '1-feed.png').write_text(os.environ['FAKE_SCREENSHOT'])
hold(step)
hang_with_child(step)
finish(step)
"""
XCRUN = RECORD + """
arguments = sys.argv[1:]
# simctl --set testing works on Xcode's device set for testing, which holds the
# clones xcodebuild makes for parallel tests, as FAKE_CLONES lists them.
testing = arguments[1:3] == ['--set', 'testing']
command = [arguments[0], *arguments[3:]] if testing else arguments
if testing and os.environ.get('FAKE_NO_TESTING_SET'):
    # What simctl says, to stderr with status 1, for the testing set of a Mac
    # where xcodebuild has never made a clone, whose folder doesn't exist.
    folder = os.environ['FAKE_NO_TESTING_SET']
    sys.exit(f"Using Parallel Testing Device Clones Device Set: '{folder}'\\n"
             f"Provided set path does not exist: {folder}")
if command == ['simctl', 'list', '--json', 'devices']:
    hang('DEVICES')
    listing = os.environ.get('FAKE_CLONES' if testing else 'FAKE_DEVICES', json.dumps({'devices': {}}))
    if 'CHECK-PID' in listing:
        # CHECK-PID stands for the running check's process ID: the parent of
        # the supervisor that runs each of its tool calls, this fake's parent.
        import shutil, subprocess
        check = subprocess.run([shutil.which('ps', path=os.defpath), '-o', 'ppid=', '-p', str(os.getppid())],
                               capture_output=True, text=True, check=True).stdout.strip()
        listing = listing.replace('CHECK-PID', check)
    print(listing)
elif command[:2] == ['simctl', 'list']:
    print(os.environ['FAKE_RUNTIMES'])
elif command[:2] == ['simctl', 'create']:
    # Checks create only the templates they clone.
    record('xcrun', *arguments)
    hang('CREATE')
    print('MADE-UDID')
elif command[:2] == ['simctl', 'clone']:
    record('xcrun', *arguments)
    hang('CLONE')
    print('NEW-UDID')
elif command[:2] == ['simctl', 'bootstatus']:
    record('xcrun', *arguments)
    finish('BOOTSTATUS')
elif command[:2] == ['simctl', 'push']:
    record('xcrun', *arguments, Path(arguments[-1]).read_text())
    hang('PUSH')
    print("Notification sent to '" + command[3] + "'")
elif command[:2] == ['simctl', 'ui']:
    # Print the Simulator's text size, the last one set, or at first
    # FAKE_TEXT_SIZE_NOW or large. Or set it, unless FAKE_STATUS_UI fails the
    # call, printing FAKE_OUTPUT_UI, or FAKE_IGNORED_SIZE names a size that
    # simctl leaves unset, though it succeeds. simctl names the testing set
    # on standard error, as the real one does.
    record('xcrun', *arguments)
    hang('UI')
    if testing:
        print("Using Parallel Testing Device Clones Device Set: '/testing'", file=sys.stderr)
    state = Path(os.environ['CHECK_EVENTS'] + '.text-size-' + command[2])
    if command[3:] == ['content_size']:
        print(state.read_text() if state.exists() else os.environ.get('FAKE_TEXT_SIZE_NOW', 'large'))
        sys.exit(0)
    if int(os.environ.get('FAKE_STATUS_UI', '0')) == 0 and command[4] != os.environ.get('FAKE_IGNORED_SIZE'):
        state.write_text(command[4])
    finish('UI')
elif command[0] == 'simctl':
    # shutdown, delete, spawn, and rename
    record('xcrun', *arguments)
    hang(command[1].upper())
    finish(command[1].upper())
elif arguments[:3] == ['xcresulttool', 'get', 'build-results']:
    print((Path(arguments[-1]) / 'build.json').read_text())
elif arguments[:4] == ['xcresulttool', 'get', 'test-results', 'summary']:
    hang('SUMMARY')
    print((Path(arguments[-1]) / 'summary.json').read_text())
elif arguments[:2] == ['xcresulttool', 'export'] and arguments[2] in ('attachments', 'diagnostics'):
    record('xcrun', *arguments)
    bundle = Path(arguments[arguments.index('--path') + 1])
    output = Path(arguments[arguments.index('--output-path') + 1])
    output.mkdir(parents=True)
    if arguments[2] == 'attachments':
        # Each crash log, a JSON header line and then the JSON report, with a manifest that names it under its
        # test, as xcresulttool exports them with --filter '*.ips'.
        manifest = []
        for index, (test, app, pid) in enumerate(json.loads((bundle / 'crashes.json').read_text())):
            (output / f'{index}.ips').write_text(json.dumps({'bundleID': app, 'name': 'Screenr'}) + '\\n'
                                                 + json.dumps({'pid': pid, 'procName': 'Screenr'}, indent=2))
            manifest.append({'testIdentifier': test, 'attachments': [{'exportedFileName': f'{index}.ips'}]})
        (output / 'manifest.json').write_text(json.dumps(manifest))
    else:
        for name, text in json.loads((bundle / 'diagnostics.json').read_text()).items():
            (output / name).parent.mkdir(parents=True, exist_ok=True)
            (output / name).write_text(text)
    finish('EXPORT')
else:
    sys.exit('unexpected xcrun ' + ' '.join(arguments))
"""
SWIFT = RECORD + """
record('swift', *sys.argv[1:])
build_into('--scratch-path')
hang_with_child('SWIFT')
finish('SWIFT')
"""
# The build-slot wrappers of the owner's Mac, which xcodebuild and swift link
# to. A heavy call, such as a build or a test run, takes a build slot, a flock
# lock in FAKE_BUILD_SLOTS with its holder's process ID, and then runs the next
# tool of its name on PATH, which inherits the slot's descriptor, named in
# BUILD_SLOT_FD. With FAKE_SLOT_WAIT it first waits that many seconds, saying
# so; with FAKE_SLOT_GIVES_UP it then gives up with status 75 instead. A heavy
# call that inherited a slot's descriptor reuses that slot at once. With
# FAKE_SLOT_FAILS, taking a slot fails, and the call runs its tool without one.
BUILD_SLOTS = RECORD + """
import fcntl, time
name, arguments = os.path.basename(sys.argv[0]), sys.argv[1:]
slots = Path(os.environ['FAKE_BUILD_SLOTS'])
def inherited():
    try:
        held = os.fstat(int(os.environ['BUILD_SLOT_FD']))
    except (KeyError, ValueError, OSError):
        return False
    return any((path.stat().st_dev, path.stat().st_ino) == (held.st_dev, held.st_ino)
               for path in slots.glob('slot-*.lock'))
if name == 'xcodebuild':
    heavy = not {'-version', '-checkFirstLaunchStatus', '-resolvePackageDependencies'}.intersection(arguments)
else:
    heavy = arguments[:1] in (['build'], ['test'])
holders = '\\n  pid 1 since 2026-11-09 16:00:00 PST, unattended: xcodebuild test in /elsewhere'
if heavy and os.environ.get('FAKE_SLOT_FAILS'):
    print(name + ': running without a build slot, since taking one failed: [Errno 13] Permission denied',
          file=sys.stderr, flush=True)
elif heavy and inherited():
    record('build-slots', 'reused', name)
elif heavy:
    if os.environ.get('FAKE_SLOT_WAIT'):
        print(name + ': waiting for one of 2 build slots, held by:' + holders, file=sys.stderr, flush=True)
        time.sleep(float(os.environ['FAKE_SLOT_WAIT']))
    if os.environ.get('FAKE_SLOT_GIVES_UP'):
        print(name + ': gave up after waiting 45m00s for one of 2 build slots, held by:' + holders,
              file=sys.stderr, flush=True)
        sys.exit(75)
    slot = os.open(slots / 'slot-1.lock', os.O_RDWR | os.O_CREAT)
    fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
    os.ftruncate(slot, 0)
    os.write(slot, str(os.getpid()).encode())
    os.set_inheritable(slot, True)
    os.environ['BUILD_SLOT_FD'] = str(slot)
    record('build-slots', 'took', name, *arguments)
for directory in os.environ['PATH'].split(os.pathsep):
    tool = os.path.join(directory, name)
    if (os.path.isfile(tool) and os.access(tool, os.X_OK)
            and os.path.basename(os.path.realpath(tool)) != 'build-slots'):
        os.execv(tool, [tool, *arguments])
sys.exit('no ' + name + ' on PATH besides the wrapper')
"""
# The check loads this sitecustomize when PYTHONPATH names its folder. It holds
# the check's thread for a quarter second after each file the check opens,
# renames, or removes in the Simulator relay folder, so the fake test runner,
# which looks every hundredth of a second, sees each state the folder passes
# through. A look the runner misses can only hide a race, never fail a correct
# check.
PAUSE_RELAY = """import io, os, sys, time
from pathlib import Path
if Path(sys.argv[0]).name == 'check-ios':
    relay = os.environ['PAUSE_SIMULATOR_RELAY']
    def in_relay(argument):
        return (isinstance(argument, (str, os.PathLike))
                and os.path.dirname(os.path.dirname(os.path.abspath(argument))) == relay)
    def pausing(change):
        def change_then_pause(*arguments, **keywords):
            result = change(*arguments, **keywords)
            if any(in_relay(argument) for argument in arguments):
                time.sleep(0.25)
            return result
        return change_then_pause
    io.open = pausing(io.open)
    for name in ('open', 'rename', 'replace', 'remove', 'unlink'):
        setattr(os, name, pausing(getattr(os, name)))
"""
# The check loads this sitecustomize when PYTHONPATH names its folder. It holds
# the clock of each of the check's time limits until the hung fake writes its
# process IDs, which a hung step does only after it prints that it started. A
# step's limit waits for the file to exist. A tool call's or push's limit, the
# timeout of Popen.communicate, waits for the file to name that call's own
# process, the supervisor that the hung tool reports as its parent, while the
# call's output is still read. However slowly a loaded Mac starts the fakes,
# the step's line reaches its log before the limit stops it, the hung tool
# writes its process ID before the limit stops it, and a step or call that ends
# first is never stopped. The hold ends after half of HANG_SECONDS, so a fake
# that never starts is still stopped within the test's own bound.
HOLD_CLOCK = f"HANG_SECONDS = {HANG_SECONDS}\n" + """import os, subprocess, sys, threading, time
from pathlib import Path
if Path(sys.argv[0]).name == 'check-ios':
    started = Path(os.environ['HOLD_CLOCK_UNTIL'])
    class HeldTimer(threading.Timer):
        def run(self):
            end = time.monotonic() + HANG_SECONDS / 2
            while not (started.exists() or self.finished.is_set()) and time.monotonic() < end:
                self.finished.wait(0.05)
            super().run()
    threading.Timer = HeldTimer
    def hung(process):
        try:
            return str(process.pid) in started.read_text().split()
        except FileNotFoundError:
            return False
    communicate = subprocess.Popen.communicate
    def held_communicate(self, input=None, timeout=None):
        # Read the output in short slices, which Popen allows, until the call
        # ends or its fake reports itself hung; only then start its timeout.
        end = time.monotonic() + HANG_SECONDS / 2
        while timeout is not None and not hung(self) and time.monotonic() < end:
            try:
                return communicate(self, input, 0.05)
            except subprocess.TimeoutExpired:
                pass
        return communicate(self, input, timeout)
    subprocess.Popen.communicate = held_communicate
"""
# What a check says first when its pass can't be recorded.
UNCOMMITTED = ("This check's pass won't be recorded, since ios/ or bin/format-swift differs from HEAD or is not in Git, "
               "so the pre-push hook won't accept a push of these files. Committing them before starting the check "
               "avoids a second run.")
IPAD_ONLY = ("This check's pass won't be recorded, since --ipad runs only the UI tests, so the pre-push hook won't "
             "accept a push on it.")
# What a check prints when another run in its checkout holds it, and once it is free.
WAITING_FOR_CHECKOUT = ("Waiting for the other bin/check-ios run in this checkout to finish, since both would "
                        "use ios/build.\n")
CHECKOUT_FREE = r"^The other bin/check-ios run in this checkout ended after a wait of \d+\.\d minutes\.$"
# How long the hung step, tool, and push tests hold each hung fake before it
# starts, as a loaded Mac can: longer than their limits of 0.01 minutes for a
# step and half a second for a tool call or push.
SLOW_START = "1"
# A UI test and a Swift Testing test whose runners something outside them
# stopped, as a Simulator's shutdown does, as xcresulttool summarizes them.
# Their -only-testing names come from their URLs, which leave out an XCTest
# method's parentheses and keep a Swift Testing function's.
STOPPED_TESTS = [
    {"testName": "testKeepsTheFormWithTheServersReason()", "targetName": "ScreenrUITests",
     "failureText": "Test crashed with signal term.",
     "testIdentifierString": "ReportTests/testKeepsTheFormWithTheServersReason()",
     "testIdentifierURL": "test://com.apple.xcode/Screenr/ScreenrUITests/ReportTests/"
                          "testKeepsTheFormWithTheServersReason"},
    {"testName": "readsTheAppsSettings(_:)", "targetName": "ScreenrAppTests",
     "failureText": "Test crashed with signal kill.",
     "testIdentifierString": "EmbeddedExtensionTests/readsTheAppsSettings(_:)",
     "testIdentifierURL": "test://com.apple.xcode/Screenr/ScreenrAppTests/EmbeddedExtensionTests/"
                          "readsTheAppsSettings(_:)"}]
STOPPED_NAMES = ["ScreenrUITests/ReportTests/testKeepsTheFormWithTheServersReason",
                 "ScreenrAppTests/EmbeddedExtensionTests/readsTheAppsSettings(_:)"]
ASSERTION = {"testName": "testRendersEveryFindFixture()", "targetName": "ScreenrUITests",
             "failureText": "XCTAssertTrue failed",
             "testIdentifierString": "FindTests/testRendersEveryFindFixture()",
             "testIdentifierURL": "test://com.apple.xcode/Screenr/ScreenrUITests/FindTests/testRendersEveryFindFixture"}
# A UI test whose app crashed, as Screenr Dev did at launch on 2026-12-13 (#800), and what the result bundle kept:
# the crash logs XCTest attached to the tests, as [test, app, process ID], and each clone's app output. One crash
# ended in a Swift fatal error, after the app's own lines; one without, after more lines than a failure shows; and
# one wrote nothing the bundle kept.
DEV_APP = "com.artisanalsoftware.Screenr.dev"
CRASHED = {"testName": "testStartsAConversation()", "targetName": "ScreenrUITests",
           "failureText": f"{DEV_APP} crashed", "testIdentifierString": "FeedTests/testStartsAConversation()",
           "testIdentifierURL": "test://com.apple.xcode/Screenr/ScreenrUITests/FeedTests/testStartsAConversation"}
CRASHES = [["FeedTests/testStartsAConversation()", DEV_APP, 29251], ["ShellTests/testSwitchesTabs()", DEV_APP, 31000],
           ["PushTests/testOpensAPush()", DEV_APP, 32000]]
FATAL_ERROR = ("Screenr/ScreenrApp.swift:61: Fatal error: Screenr could not start its API client: Cannot create the "
               "request log /tmp/requests.log: No such file or directory")


def app_output(*processes):
    """Return an app's output file as a result bundle's diagnostics keep it, from (process ID, lines) pairs."""
    return "".join(f"Standard output and standard error from {DEV_APP} with process ID {pid} beginning at "
                   f"2026-12-14 00:52:05 +0000\n\n" + "".join(line + "\n" for line in lines)
                   for pid, lines in processes)


CRASH_DIAGNOSTICS = {
    f"0_Test_Diagnostics/ScreenrUITests-A/StandardOutputAndStandardError-{DEV_APP}.txt": app_output(
        (29189, ["[app] Launched", "Fatal error: from the launch before"]),
        (29251, ["[app] Launched", "[api] Request finished", FATAL_ERROR])),
    f"0_Test_Diagnostics/ScreenrUITests-B/StandardOutputAndStandardError-{DEV_APP}.txt": app_output(
        (31000, [f"[app] Line {number}" for number in range(7)])),
    "0_Test_Diagnostics/ScreenrUITests-B/StandardOutputAndStandardError.txt": app_output((32000, ["runner"]))}
CRASH_REPORTS = [
    f"{DEV_APP} crashed in FeedTests/testStartsAConversation(), and its process 29251 last wrote:\n  {FATAL_ERROR}\n",
    f"{DEV_APP} crashed in ShellTests/testSwitchesTabs(), and its process 31000 last wrote:\n  "
    + "\n  ".join(f"[app] Line {number}" for number in range(2, 7)) + "\n",
    f"{DEV_APP} crashed in PushTests/testOpensAPush(); the result bundle keeps no output from its process 32000.\n"]
# The hosted tests and the UI tests, whose test host app and UI test runner a
# clone failed to launch on 2026-12-10, so none of their tests ran. xcresulttool
# summarizes each such bundle as one failed test without a URL, named for its
# runner, with its target's name, as a run whose apps failed to install showed.
UNLAUNCHED_BUNDLES = [
    {"testName": "Screenr encountered an error", "targetName": "ScreenrAppTests",
     "failureText": "Failed to install or launch the test runner. (Underlying Error: Simulator device failed to launch "
                    "com.artisanalsoftware.Screenr.dev. No such process (Underlying Error: Application launch for "
                    "'com.artisanalsoftware.Screenr.dev' did not return a process handle nor launch error.))",
     "testIdentifier": 7, "testIdentifierString": "Screenr encountered an error"},
    {"testName": "ScreenrUITests-Runner encountered an error", "targetName": "ScreenrUITests",
     "failureText": "Failed to install or launch the test runner. (Underlying Error: Simulator device failed to launch "
                    "com.artisanalsoftware.ScreenrUITests.xctrunner. The request was denied by service delegate "
                    "(SBMainWorkspace) for reason: NotFound (\"Unknown application display identifier "
                    "com.artisanalsoftware.ScreenrUITests.xctrunner\").)",
     "testIdentifier": 8, "testIdentifierString": "ScreenrUITests-Runner encountered an error"}]
UNLAUNCHED_NAMES = ["ScreenrAppTests", "ScreenrUITests"]
# The error under each bundle's failure, which the result bundle also counts as an error of its own.
UNDERLYING = {"ScreenrAppTests": "Simulator device failed to launch com.artisanalsoftware.Screenr.dev.",
              "ScreenrUITests": "Simulator device failed to launch com.artisanalsoftware.ScreenrUITests.xctrunner."}


def failed_summary(failures, failed=None, passed=5):
    """Return the summary of a test run with these failures, one test each unless failed says how many.

    A failure without a URL, as an unlaunched bundle's, is a test of its own.
    """
    tests = {failure.get("testIdentifierURL") or id(failure) for failure in failures}
    return json.dumps({"result": "Failed", "passedTests": passed,
                       "failedTests": len(tests) if failed is None else failed, "skippedTests": 0,
                       "testFailures": failures})


def unlaunched_results(failures, *others):
    """Return the build results of a test run with these unlaunched bundles, and other errors if given.

    As in that run, each bundle leaves two errors: the error under its failure, which its failure text quotes, and
    its failure.
    """
    messages = [message for failure in failures for message in (
        UNDERLYING[failure["targetName"]], f"{failure['testName']} ({failure['failureText']})")]
    errors = [{"issueType": "Uncategorized", "message": message} for message in (*messages, *others)]
    return json.dumps({"errorCount": len(errors), "warningCount": 0, "analyzerWarningCount": 0, "errors": errors})


PINS = """{
  "pins" : [
    {
      "identity" : "sentry-cocoa",
      "state" : { "version" : "%s" }
    }
  ],
  "version" : 3
}
"""


def default_interrupt():
    """Give a child the default SIGINT handling, which an ignored SIGINT in this suite's parent would replace."""
    signal.signal(signal.SIGINT, signal.SIG_DFL)

class CheckIOSFixture(unittest.TestCase):
    """A checkout with the check and its modules, simulated Xcode tools, and slots and a package cache of its own."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="screenr ios checks ")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name).resolve()
        self.repo = self.new_checkout(base / "checkout")
        self.events = base / "events.jsonl"
        # The check's machine-wide slots, kept apart from real checks on this Mac.
        self.slots = base / "slots"
        self.slots.mkdir()
        # The Mac's shared package cache, kept apart from the real one.
        self.cache = base / "Caches/screenr-ios-packages"
        self.tools = base / "tools"
        self.tools.mkdir()
        (self.tools / "python3").symlink_to(sys.executable)
        for name, body in (("xcodebuild", XCODEBUILD), ("xcrun", XCRUN), ("swift", SWIFT)):
            self.tool(name, body)
        self.env = {key: value for key, value in os.environ.items()
                    if not key.startswith("FAKE_") and not key.startswith("GIT_")}
        self.env.update(PATH=str(self.tools), CHECK_EVENTS=str(self.events), PYTHONDONTWRITEBYTECODE="1",
                        FAKE_RUNTIMES=json.dumps(RUNTIMES), SCREENR_CHECK_IOS_SLOT_DIR=str(self.slots),
                        FAKE_DEVICES=json.dumps(with_templates({"devices": {}})), SCREENR_CHECK_IOS_TEMPLATE_SETTLE="0",
                        SCREENR_IOS_PACKAGE_CACHE=str(self.cache),
                        SDKROOT="/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform")

    def new_checkout(self, path):
        """Copy the check and its modules to a checkout at this path, and return it."""
        (path / "bin").mkdir(parents=True)
        for name in ("bin/check-ios", "bin/_build_slot.py", "bin/_ios_check_records.py", "bin/_ios_lane.py",
                     "bin/_ios_lane_host.py", "bin/_ios_packages.py", "bin/_ios_step.py"):
            shutil.copy2(SOURCE / name, path / name)
        return path

    def tool(self, name, body):
        path = self.tools / name
        path.write_text("#!" + sys.executable + "\n" + body)
        path.chmod(0o755)

    def check(self, *args, **extra):
        return subprocess.run([str(self.repo / "bin/check-ios"), *args], cwd=self.repo, env=self.env | extra,
                              text=True, capture_output=True, timeout=HANG_SECONDS)

    def customizing(self, code):
        """Return the environment that loads this code into the check, with what the test loaded before it."""
        site = self.events.parent / "site"
        site.mkdir(exist_ok=True)
        module = site / "sitecustomize.py"
        loaded = module.read_text() if module.exists() else ""
        if code not in loaded:
            module.write_text(loaded + code)
        return {"PYTHONPATH": str(site)}

    def pausing_the_relay(self):
        """Return the environment that holds the check's Simulator relay after each change it makes to the folder."""
        relay = self.repo / "ios/build/check/simulator-relay"
        return self.customizing(PAUSE_RELAY) | {"PAUSE_SIMULATOR_RELAY": str(relay)}

    def holding_the_clock(self, pids):
        """Return the environment that starts the check's time limits once the hung fake writes pids."""
        return self.customizing(HOLD_CLOCK) | {"HOLD_CLOCK_UNTIL": str(pids)}

    def recorded(self):
        events = [json.loads(line) for line in self.events.read_text().splitlines()] if self.events.exists() else []
        leaked = [event for event in events if UNWANTED.intersection(event[-1])]
        self.assertEqual(leaked, [], "tools must not inherit SDKROOT or Git's repository variables")
        return [event[:-1] for event in events]

    def deliveries(self):
        """Return what the fake test runner saw the moment the answer to each of its relay requests appeared."""
        return [event[1:] for event in self.recorded() if event[0] == "delivered"]

    def steps(self):
        return [event[0] if event[0] != "xcrun" else " ".join(event[1:3]) for event in self.recorded()]

    @contextlib.contextmanager
    def holding_slots(self, *numbers):
        """Hold these check slots, as other checks on the Mac would, until the block ends."""
        with contextlib.ExitStack() as stack:
            for number in numbers:
                slot = stack.enter_context((self.slots / f"screenr-check-ios-slot-{number}.lock").open("w"))
                fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield

    def reap_pids(self, path):
        """Kill the hung fake processes that path names, which a check that failed to stop them left running."""
        if not path.exists():
            return
        for pid in path.read_text().split():
            with contextlib.suppress(ValueError, ProcessLookupError, PermissionError):
                os.kill(int(pid), signal.SIGKILL)

    def assert_stopped(self, pids):
        """Require that a hung fake tool and any child it started have exited, or do within HANG_SECONDS."""
        for pid in pids.read_text().split():
            self.assert_exited(pid)

    def assert_exited(self, pid):
        """Require that this process has exited, or does within HANG_SECONDS."""
        deadline = time.monotonic() + HANG_SECONDS
        while True:
            state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True)
            if state.returncode or state.stdout.strip().startswith("Z"):
                return
            self.assertLess(time.monotonic(), deadline, f"process {pid} is still running")
            time.sleep(0.05)

    def start(self, *args, checkout=None, **extra):
        """Start a check in the background, in this checkout or another, and stop it if the test ends first."""
        checkout = checkout or self.repo
        process = subprocess.Popen([str(checkout / "bin/check-ios"), *args], cwd=checkout, env=self.env | extra,
                                   text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   preexec_fn=default_interrupt)

        def stop():
            if process.poll() is None:
                process.terminate()
                process.communicate(timeout=HANG_SECONDS)
        self.addCleanup(stop)
        return process

    def wait_until(self, ready, failure, process):
        """Wait until ready() is true, failing at once if process, the check it waits on, exits first.

        Only a hang reaches the bound, HANG_SECONDS: a loaded Mac can start each fake step seconds late.
        """
        deadline = time.monotonic() + HANG_SECONDS
        while not ready():
            # What the check does before it exits, it has done by the time it exits, so look once more.
            if process.poll() is not None and not ready():
                _, error = process.communicate(timeout=HANG_SECONDS)
                self.fail(f"{failure}: the check exited with status {process.returncode} first:\n{error}")
            self.assertLess(time.monotonic(), deadline, failure)
            time.sleep(0.05)

    def wait_for(self, path, what, process):
        """Wait until a fake step that process, a check, runs writes this file."""
        self.wait_until(lambda: path.exists() and path.read_text(), f"{what} never started", process)

    def committed_checkout(self):
        """Commit the checkout, with an app and the formatter, to a Git repository."""
        (self.tools / "git").symlink_to(shutil.which("git"))
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        (self.repo / "ios").mkdir()
        (self.repo / "ios/App.swift").write_text("struct App {}\n")
        (self.repo / "bin/format-swift").write_text("#!/bin/sh\n")
        (self.repo / ".gitignore").write_text("/ios/build/\n")
        for args in (("init", "--quiet", "--initial-branch=main"), ("add", "--all"),
                     ("-c", "user.name=Check", "-c", "user.email=check@example.invalid", "commit",
                      "--quiet", "--message", "Main")):
            subprocess.run(["git", *args], cwd=self.repo, env=self.env, check=True, capture_output=True)


class CheckIOSTests(CheckIOSFixture):
    def test_resolves_packages_then_runs_package_tests_a_release_build_and_simulator_tests_on_its_own_simulator(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("iOS checks passed with no warnings", result.stdout)
        # With every slot free, it holds all three, one per clone of its Simulator.
        self.assertIn("Took 2 more iOS check slot(s), so the Simulator tests run on 3 clones of its Simulator at "
                      "once.", result.stdout)
        build = str(self.repo / "ios/build")
        events = self.recorded()
        # xcodebuild's package sources and both tools' downloads are in the
        # Mac's shared cache, outside the checkout.
        sources = events[0][events[0].index("-clonedSourcePackagesDirPath") + 1]
        self.assertTrue(Path(sources).is_relative_to(self.cache))
        packages = ["-clonedSourcePackagesDirPath", sources, "-packageCachePath", str(self.cache / "swiftpm"),
                    "-onlyUsePackageVersionsFromResolvedFile"]
        self.assertEqual(events[0], ["xcodebuild", "-resolvePackageDependencies", "-project",
                                     "ios/Screenr.xcodeproj", *packages])
        self.assertEqual(events[1], ["swift", "test", "--package-path", "ios/ScreenrKit",
                                     "--scratch-path", build + "/ScreenrKit", "--cache-path", str(self.cache / "swiftpm")])
        project = ["-hideShellScriptEnvironment", "-project", "ios/Screenr.xcodeproj", "-scheme", "Screenr",
                   "-derivedDataPath", build + "/DerivedData", *packages]
        self.assertEqual(events[2], ["xcodebuild", *project, "-configuration", "Release", "-destination",
                                     "generic/platform=iOS Simulator", "-resultBundlePath",
                                     build + "/check/Release.xcresult", "build"])
        # Its Simulator is a clone of the settled template for its device type, runtime, and Xcode.
        self.assertEqual(events[3][:4], ["xcrun", "simctl", "clone", "TEMPLATE-UDID"])
        self.assertRegex(events[3][4], r"^screenr-check-checkout-\d+$")
        self.assertEqual(len(events[3]), 5)
        self.assertIn(f"Created iPhone 18 Pro Simulator {events[3][4]} (NEW-UDID) on iOS 27.0, a clone of its "
                      "settled template.", result.stdout)
        # xcodebuild clones it shut down, so the check doesn't boot it first, and the template marks the keyboard's
        # introduction shown.
        self.assertEqual(events[4], ["xcodebuild", *project, "-configuration", "Debug", "-destination",
                                     "platform=iOS Simulator,id=NEW-UDID", "-parallel-testing-enabled", "YES",
                                     "-parallel-testing-worker-count", "3",
                                     # A failure reports at once instead of gathering a sysdiagnose.
                                     "-collect-test-diagnostics", "never",
                                     "-resultBundlePath", build + "/check/Tests.xcresult", "test"])
        self.assertEqual(events[5:], [["xcrun", "simctl", "shutdown", "NEW-UDID"],
                                      ["xcrun", "simctl", "delete", "NEW-UDID"]])

    def test_keeps_the_app_store_screenshots_the_ui_tests_take_until_its_next_run(self):
        result = self.check(FAKE_SCREENSHOT="feed")
        self.assertEqual(result.returncode, 0, result.stderr)
        shots = self.repo / "ios/build/check/screenshots"
        self.assertEqual((shots / "1-feed.png").read_text(), "feed")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(shots.exists())

    def test_delivers_the_pushes_ui_tests_ask_for_to_its_simulator(self):
        payload = json.dumps({"aps": {"alert": {"body": "New activity on Screenr"}}, "notificationId": "14"})
        result = self.check(FAKE_PUSH=payload, **self.pausing_the_relay())
        self.assertEqual(result.returncode, 0, result.stderr)
        relay = str(self.repo / "ios/build/check/simulator-relay")
        test_run = next(event for event in self.recorded() if event[-1] == "test")
        self.assertIn("platform=iOS Simulator,id=NEW-UDID", test_run)
        pushes = [event for event in self.recorded() if event[:3] == ["xcrun", "simctl", "push"]]
        self.assertEqual(pushes, [["xcrun", "simctl", "push", "NEW-UDID", "com.artisanalsoftware.Screenr.dev",
                                   relay + "/NEW-UDID/friend-request.json", payload]])
        # The test saw the delivery: the request became .sent with simctl's
        # output, which was whole, and the request was gone, the moment .sent
        # appeared.
        self.assertEqual(self.deliveries(),
                         [[".sent", False, "Notification sent to 'com.artisanalsoftware.Screenr.dev'\n"]])
        self.assertEqual(sorted(path.name for path in Path(relay, "NEW-UDID").iterdir()), ["friend-request.sent"])

    def test_a_push_simctl_never_sends_fails_its_test_with_the_reason_and_the_check_still_ends(self):
        pid = self.events.parent / "push.pid"
        # simctl's own child is stopped with it.
        self.addCleanup(self.reap_pids, pid)
        result = self.check(FAKE_PUSH=json.dumps({"aps": {"badge": 3}}), FAKE_HANG_PUSH=str(pid), FAKE_CHILD_PUSH="1",
                            FAKE_DELAY_PUSH=SLOW_START, SCREENR_CHECK_IOS_RELAY_TIMEOUT="0.5",
                            **self.pausing_the_relay() | self.holding_the_clock(pid))
        self.assertNotEqual(result.returncode, 0)
        # The test that asked for the push failed with the check's reason for
        # it, which was whole, and the request was gone, the moment .failed
        # appeared.
        reason = "it did not finish within 0.5 seconds, so bin/check-ios stopped it\n"
        self.assertEqual(self.deliveries(), [[".failed", False, reason]])
        self.assertIn("xcrun simctl push failed: " + reason.strip(), result.stderr)
        self.assertIn("Simulator tests failed with status 65", result.stderr)
        self.assertEqual(len(pid.read_text().split()), 3)
        self.assert_stopped(pid)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_uses_a_given_simulator_and_leaves_it_in_place(self):
        result = self.check("--simulator", "MY-UDID")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.steps(), ["xcodebuild", "swift", "xcodebuild", "simctl bootstatus", "simctl spawn",
                                        "xcodebuild"])
        self.assertEqual(self.recorded()[3], ["xcrun", "simctl", "bootstatus", "MY-UDID", "-b"])
        self.assertEqual(self.recorded()[4][:4], ["xcrun", "simctl", "spawn", "MY-UDID"])
        self.assertIn("platform=iOS Simulator,id=MY-UDID", self.recorded()[-1])

    def test_runs_its_simulator_tests_on_one_clone_per_check_slot_it_can_take_without_waiting(self):
        self.committed_checkout()
        for held, workers, line in (
                ((3,), "2", "Took 1 more iOS check slot(s), so the Simulator tests run on 2 clones of its Simulator "
                            "at once."),
                ((2, 3), None, "The Simulator tests run one at a time on its Simulator: the other iOS check slots "
                               "are in use.")):
            with self.subTest(held=held):
                self.events.unlink(missing_ok=True)
                with self.holding_slots(*held):
                    result = self.check()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.splitlines()[0], "Took iOS check slot 1 of 3.")
                self.assertIn(line, result.stdout)
                test_run = next(event for event in self.recorded() if event[-1] == "test")
                parallel = test_run.index("-parallel-testing-enabled")
                self.assertEqual(test_run[parallel:parallel + 4 if workers else parallel + 2],
                                 ["-parallel-testing-enabled", "YES", "-parallel-testing-worker-count", workers]
                                 if workers else ["-parallel-testing-enabled", "NO"])
                # One at a time, the tests run on its Simulator once it finishes booting, with the keyboard's
                # introduction marked shown. xcodebuild makes clones from it shut down, which the template carries
                # that mark to, so it boots nothing first.
                self.assertEqual(self.steps()[3:6], ["simctl clone", "xcodebuild", "simctl shutdown"] if workers
                                 else ["simctl clone", "simctl bootstatus", "simctl spawn"])

    def test_takes_no_slot_beyond_its_workers_and_runs_one_at_a_time_on_a_given_simulator(self):
        for args in (("--workers", "2"), ("--workers", "1"), ("--simulator", "MY-UDID")):
            with self.subTest(args=args):
                self.events.unlink(missing_ok=True)
                pids = self.events.parent / f"{args[-1]}.pids"
                check = self.start(*args, FAKE_HANG_TEST=str(pids))
                self.wait_for(pids, "the test run", check)
                # Its test run holds one slot per worker and leaves the rest to other checks.
                held = [number for number in range(1, 4) if not self.slot_is_free(number)]
                self.assertEqual(len(held), 2 if args[1] == "2" else 1)
                check.send_signal(signal.SIGTERM)
                output, _ = check.communicate(timeout=HANG_SECONDS)
                test_run = next(event for event in self.recorded() if event[-1] == "test")
                self.assertIn("-parallel-testing-enabled", test_run)
                self.assertEqual(test_run[test_run.index("-parallel-testing-enabled") + 1],
                                 "YES" if args[1] == "2" else "NO")
                self.assertNotIn("one at a time on its Simulator", output)

    def slot_is_free(self, number):
        with (self.slots / f"screenr-check-ios-slot-{number}.lock").open("w") as slot:
            try:
                fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            return True

    def test_delivers_a_push_to_the_clone_whose_test_asked_for_it(self):
        payload = json.dumps({"aps": {"badge": 1}})
        result = self.check(FAKE_PUSH=payload, FAKE_RELAY_DEVICE="CLONE-UDID", **self.pausing_the_relay())
        self.assertEqual(result.returncode, 0, result.stderr)
        relay = str(self.repo / "ios/build/check/simulator-relay/CLONE-UDID")
        pushes = [event for event in self.recorded() if event[:2] == ["xcrun", "simctl"] and "push" in event]
        # xcodebuild keeps its clones in Xcode's device set for testing.
        self.assertEqual(pushes, [["xcrun", "simctl", "--set", "testing", "push", "CLONE-UDID",
                                   "com.artisanalsoftware.Screenr.dev", relay + "/friend-request.json", payload]])
        self.assertEqual(self.deliveries(),
                         [[".sent", False, "Notification sent to 'com.artisanalsoftware.Screenr.dev'\n"]])

    def test_sets_the_text_size_ui_tests_ask_for_and_answers_with_the_one_it_replaced(self):
        larger = "accessibility-extra-extra-extra-large"
        # xcodebuild keeps its clones in Xcode's device set for testing.
        for device, device_set in (("NEW-UDID", []), ("CLONE-UDID", ["--set", "testing"])):
            with self.subTest(device=device):
                self.events.unlink(missing_ok=True)
                result = self.check(FAKE_TEXT_SIZE=larger, FAKE_RELAY_DEVICE=device, FAKE_TEXT_SIZE_NOW="medium",
                                    **self.pausing_the_relay())
                self.assertEqual(result.returncode, 0, result.stderr)
                sizes = [event for event in self.recorded() if event[:2] == ["xcrun", "simctl"] and "ui" in event]
                ask = ["xcrun", "simctl", *device_set, "ui", device, "content_size"]
                self.assertEqual(sizes, [ask, [*ask, larger], ask])
                # The test saw the size the request replaced, alone and whole,
                # and the request was gone, the moment .set appeared.
                self.assertEqual(self.deliveries(), [[".set", False, "medium"]])

    def test_a_text_size_simctl_refuses_or_leaves_unset_fails_its_test_with_the_reason(self):
        for case, reason in (({"FAKE_STATUS_UI": "1", "FAKE_OUTPUT_UI": "Invalid content size: huge"},
                              "Invalid content size: huge\n"),
                             ({"FAKE_IGNORED_SIZE": "huge"}, "the text size stayed large, not huge\n")):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                result = self.check(FAKE_TEXT_SIZE="huge", **case, **self.pausing_the_relay())
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.deliveries(), [[".failed", False, reason]])
                self.assertIn("xcrun simctl ui content_size failed: " + reason.strip(), result.stderr)
                self.assertIn("Simulator tests failed with status 65", result.stderr)

    def test_deletes_the_clones_xcodebuild_left_of_its_simulator_and_of_ended_checks(self):
        left = self.ended_process()
        clones = {"devices": {"com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
            # Left by an ended check's stopped test run.
            {"name": f"Clone 1 of screenr-check-issue-42-{left}", "udid": "ENDED-CLONE", "state": "Booted"},
            # Left by this check's own test run, as when it stopped the run.
            {"name": "Clone 2 of screenr-check-checkout-CHECK-PID", "udid": "OWN-CLONE", "state": "Booted"},
            # A running check's, here this test's process.
            {"name": f"Clone 1 of screenr-check-other-{os.getpid()}", "udid": "RUNNING-CLONE", "state": "Booted"},
            # Another project's.
            {"name": "Clone 1 of iPhone 18 Pro", "udid": "OTHER-CLONE", "state": "Shutdown"}]}}
        result = self.check(FAKE_CLONES=json.dumps(clones))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"Deleted Simulator Clone 1 of screenr-check-issue-42-{left} (ENDED-CLONE), which an earlier "
                      f"check left behind: its process {left} has ended.", result.stdout)
        self.assertRegex(result.stdout, r"Deleted Clone 2 of screenr-check-checkout-\d+ \(OWN-CLONE\), which "
                                        r"xcodebuild left behind\.")
        self.assertEqual(self.simctl_calls(), ["shutdown --set testing ENDED-CLONE", "delete --set testing ENDED-CLONE",
                                               "clone", "shutdown --set testing OWN-CLONE",
                                               "delete --set testing OWN-CLONE", "shutdown NEW-UDID",
                                               "delete NEW-UDID"])

    def test_finds_no_clones_to_delete_on_a_mac_where_xcodebuild_never_made_one(self):
        # Until xcodebuild first makes clones, the testing set's folder doesn't exist, and simctl fails to list it,
        # as on 2026-12-04 for a home without ~/Library/Developer/XCTestDevices.
        result = self.check(FAKE_NO_TESTING_SET="/Users/tester/Library/Developer/XCTestDevices")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("could not be listed", result.stderr)
        self.assertEqual(self.simctl_calls(), ["clone", "shutdown NEW-UDID", "delete NEW-UDID"])

    def test_makes_the_template_it_clones_once_and_deletes_those_of_other_runtimes_xcodes_and_older_versions(self):
        devices = {"devices": {
            "runtime-27-0": [
                # Made with an earlier Xcode.
                {"name": "screenr-template iPhone 18 Pro, iOS 27.0 (24A100), Xcode 27.0 Build version 27A100, v2",
                 "udid": "OLD-XCODE", "state": "Shutdown"},
                # Made before the making changed.
                {"name": "screenr-template iPhone 18 Pro, iOS 27.0 (24A100), Xcode 27.0 Build version 27A266a, v1",
                 "udid": "OLD-VERSION", "state": "Shutdown"},
                # Made by a check on a later commit, such as another worktree's, which keeps cloning it.
                {"name": "screenr-template iPhone 18 Pro, iOS 27.0 (24A100), Xcode 27.0 Build version 27A266a, v3",
                 "udid": "NEWER-VERSION", "state": "Shutdown"},
                # Booted since it was made, so not settled and shut down.
                {"name": TEMPLATE, "udid": "BOOTED-TEMPLATE", "state": "Booted"},
                # The iPad checks' template for this runtime and Xcode.
                TEMPLATES[1],
                {"name": "iPhone 18 Pro", "udid": "DEFAULT", "state": "Shutdown"}],
            "runtime-26-4": [
                # Of an earlier runtime, so deleted whatever its version.
                {"name": "screenr-template iPhone 17 Pro, iOS 26.4 (23E100), Xcode 27.0 Build version 27A266a, v3",
                 "udid": "OLD-RUNTIME", "state": "Shutdown"}]}}
        result = self.check(FAKE_DEVICES=json.dumps(devices), SCREENR_CHECK_IOS_TEMPLATE_SETTLE="0.2")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"Making the Simulator template {TEMPLATE}, which checks clone: booting it once and letting it "
                      "settle for 0.2 seconds.", result.stdout)
        for udid in ("OLD-XCODE", "OLD-VERSION", "BOOTED-TEMPLATE", "OLD-RUNTIME"):
            self.assertRegex(result.stdout, rf"Deleted the Simulator template screenr-template .+ \({udid}\)\.")
        # It keeps the newer version's template, which checks on newer commits clone, as it keeps the iPad checks'.
        self.assertNotIn("NEWER-VERSION", result.stdout)
        self.assertEqual(self.simctl_calls(), [
            "shutdown OLD-XCODE", "delete OLD-XCODE", "shutdown OLD-VERSION", "delete OLD-VERSION",
            "shutdown BOOTED-TEMPLATE", "delete BOOTED-TEMPLATE", "shutdown OLD-RUNTIME", "delete OLD-RUNTIME",
            "create", "shutdown MADE-UDID", "rename MADE-UDID", "clone", "shutdown NEW-UDID", "delete NEW-UDID"])
        events = self.recorded()
        # It makes the template under a check's name, so a later check deletes it if this one stops first, boots it
        # and lets it settle, and names it only once it is shut down.
        create = next(event for event in events if event[2] == "create")
        self.assertRegex(create[3], r"^screenr-check-template-\d+$")
        self.assertEqual(create[4:], ["iphone-18-pro", "runtime-27-0"])
        pid = create[3].rsplit("-", 1)[1]
        # Its boot finishes before it marks the keyboard's introduction shown, which its clones keep.
        boot = events.index(["xcrun", "simctl", "bootstatus", "MADE-UDID", "-b"])
        self.assertEqual(events[boot + 1:boot + 3], [
            ["xcrun", "simctl", "spawn", "MADE-UDID", "defaults", "write", "com.apple.keyboard.preferences",
             "DidShowContinuousPathIntroduction", "-bool", "true"],
            ["xcrun", "simctl", "shutdown", "MADE-UDID"]])
        self.assertIn(["xcrun", "simctl", "rename", "MADE-UDID", TEMPLATE], events)
        self.assertEqual(next(event for event in events if event[2] == "clone")[:4],
                         ["xcrun", "simctl", "clone", "MADE-UDID"])
        lines = result.stdout.splitlines()
        self.assertEqual(lines[lines.index("==> Simulator template boot") + 1], "Created iPhone 18 Pro Simulator "
                         f"screenr-check-checkout-{pid} (NEW-UDID) on iOS 27.0, a clone of its settled template.")

    def test_a_template_that_fails_to_boot_is_deleted_and_fails_the_check(self):
        result = self.check(FAKE_DEVICES=json.dumps({"devices": {}}), FAKE_STATUS_BOOTSTATUS="1",
                            FAKE_OUTPUT_BOOTSTATUS="Unable to boot device")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Simulator template boot failed with status 1", result.stderr)
        self.assertEqual(self.simctl_calls(), ["create", "shutdown MADE-UDID", "delete MADE-UDID"])

    def test_waits_while_another_check_makes_the_template(self):
        with (self.slots / "screenr-check-ios-template.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            check = self.start()
            waiting = ("Waiting for another bin/check-ios run to finish with the Simulator template, as while it "
                       "makes one.\n")
            for line in iter(check.stdout.readline, ""):
                if line == waiting:
                    break
            else:
                self.fail(f"the check never waited for the template: {check.communicate(timeout=HANG_SECONDS)}")
            self.assertNotIn("simctl clone", self.steps())
        output, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 0, error)
        self.assertIn("simctl clone", self.steps())

    def test_a_failed_package_resolution_stops_before_the_package_tests(self):
        result = self.check(FAKE_OUTPUT_RESOLVE="xcodebuild: error: an out-of-date resolved file was detected",
                            FAKE_STATUS_RESOLVE="74")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("an out-of-date resolved file was detected", result.stderr)
        self.assertIn("Package resolution failed with status 74", result.stderr)
        self.assertEqual(self.steps(), ["xcodebuild"])

    def test_deletes_a_shared_package_cache_past_12_gb_before_resolving_again(self):
        # Several releases' frameworks, at an apparent 12.5 GB that takes no disk.
        old = self.cache / "sources/0123456789abcdef/artifacts/Sentry.xcframework.zip"
        old.parent.mkdir(parents=True)
        with old.open("wb") as stream:
            stream.truncate(int(12.5 * 1024 ** 3))
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"Deleting the shared iOS package cache in {self.cache}: it holds 12.5 GB", result.stdout)
        self.assertFalse(old.exists())
        self.assertEqual(self.steps()[:2], ["xcodebuild", "swift"])

    def test_a_failed_boot_still_deletes_its_simulator(self):
        result = self.check("--workers", "1", FAKE_STATUS_BOOTSTATUS="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Simulator boot failed with status 1", result.stderr)
        self.assertEqual(self.steps()[-3:], ["simctl bootstatus", "simctl shutdown", "simctl delete"])

    def test_fails_on_a_warning_line_and_still_deletes_its_simulator(self):
        warning = "/checkout/ios/Screenr/App.swift:3:7: warning: variable 'x' was never used"
        result = self.check(FAKE_OUTPUT_TEST="Compiling\n" + warning)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(warning, result.stderr)
        self.assertIn("Simulator tests reported 1 warning(s)", result.stderr)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_fails_on_a_package_test_warning_before_building(self):
        result = self.check(FAKE_OUTPUT_SWIFT="ld: warning: duplicate library")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ScreenrKit tests reported 1 warning(s)", result.stderr)
        self.assertEqual(self.steps(), ["xcodebuild", "swift"])

    def test_the_app_intents_extraction_notice_is_not_a_warning(self):
        result = self.check(FAKE_OUTPUT_BUILD=APP_INTENTS_NOTICE, FAKE_OUTPUT_TEST=APP_INTENTS_NOTICE)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_fails_on_an_error_status_and_shows_the_log_tail(self):
        result = self.check(FAKE_OUTPUT_SWIFT="error: no such module", FAKE_STATUS_SWIFT="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("error: no such module", result.stderr)
        self.assertIn("ScreenrKit tests failed with status 1", result.stderr)
        self.assertEqual(self.steps(), ["xcodebuild", "swift"])

    def test_fails_when_the_result_bundle_counts_warnings(self):
        counts = json.dumps({"errorCount": 0, "warningCount": 1, "analyzerWarningCount": 0})
        result = self.check(FAKE_BUILD_RESULTS_BUILD=counts)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Release build: warningCount is 1", result.stderr)
        self.assertNotIn("simctl clone", self.steps())

    def test_fails_unless_tests_ran_and_none_failed_or_were_skipped(self):
        for summary, message in (
                ({"result": "Failed", "passedTests": 5, "failedTests": 1, "skippedTests": 0},
                 "the result is Failed with 1 failed test(s)"),
                ({"result": "Passed", "passedTests": 5, "failedTests": 0, "skippedTests": 1},
                 "1 test(s) were skipped"),
                ({"result": "Passed", "passedTests": 0, "failedTests": 0, "skippedTests": 0},
                 "no tests passed")):
            with self.subTest(message=message):
                self.events.unlink(missing_ok=True)
                result = self.check(FAKE_TEST_SUMMARY=json.dumps(summary))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Simulator tests: " + message, result.stderr)
                self.assertEqual(self.steps()[-1], "simctl delete")

    def reruns(self):
        return [event for event in self.recorded() if event[-1] == "test-without-building"]

    def test_reruns_once_the_tests_that_failed_only_because_something_stopped_their_runner(self):
        # On 2026-12-03, quitting Device Hub shut down two checks' Simulators,
        # and each check failed on the one test its Simulator was running.
        result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary(STOPPED_TESTS), FAKE_STATUS_TEST="65")
        self.assertEqual(result.returncode, 0, result.stderr)
        build = str(self.repo / "ios/build")
        test_run = next(event for event in self.recorded() if event[-1] == "test")
        options = test_run[:test_run.index("-resultBundlePath")]
        parallel = options.index("-parallel-testing-enabled")
        self.assertEqual(options[parallel:parallel + 4],
                         ["-parallel-testing-enabled", "YES", "-parallel-testing-worker-count", "3"])
        options[parallel:parallel + 4] = ["-parallel-testing-enabled", "NO"]
        # The same Simulator and options, but one at a time on the check's own
        # Simulator, with the build the test run made.
        self.assertEqual(self.reruns(), [[*options, "-resultBundlePath", build + "/check/Rerun.xcresult",
                                          *("-only-testing:" + name for name in STOPPED_NAMES),
                                          "test-without-building"]])
        # Once that Simulator, which xcodebuild cloned shut down, finishes booting.
        events = self.recorded()
        rerun = events.index(self.reruns()[0])
        self.assertEqual(events[rerun - 2:rerun], [test_run, ["xcrun", "simctl", "bootstatus", "NEW-UDID", "-b"]])
        self.assertIn("==> Simulator boot before the rerun", result.stdout)
        self.assertIn("Simulator tests: 2 test(s) failed only because something outside them stopped their test "
                      "runner", result.stdout)
        self.assertIn("\n  " + "\n  ".join(STOPPED_NAMES) + "\n", result.stdout)
        self.assertIn("==> Simulator test rerun", result.stdout)
        self.assertIn("iOS checks passed with no warnings, with 2 test(s) passing on a rerun after something outside "
                      "them stopped their test runner.", result.stdout)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_reruns_once_the_test_bundles_whose_runner_never_launched(self):
        # On 2026-12-10, a check's first clone failed to launch the hosted
        # tests' host app and the UI test runner, so neither bundle ran.
        result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary(UNLAUNCHED_BUNDLES),
                            FAKE_BUILD_RESULTS_TEST=unlaunched_results(UNLAUNCHED_BUNDLES), FAKE_STATUS_TEST="65")
        self.assertEqual(result.returncode, 0, result.stderr)
        test_run = next(event for event in self.recorded() if event[-1] == "test")
        options = test_run[:test_run.index("-resultBundlePath")]
        self.assertIn("-parallel-testing-worker-count", options)
        # Whole bundles, on as many clones as the test run had, with the build the test run made.
        rerun = str(self.repo / "ios/build/check/Rerun.xcresult")
        self.assertEqual(self.reruns(), [[*options, "-resultBundlePath", rerun,
                                          *("-only-testing:" + name for name in UNLAUNCHED_NAMES),
                                          "test-without-building"]])
        self.assertIn("Simulator tests: the Simulator failed to install or launch the test runner of 2 test "
                      "bundle(s). Running them once more:", result.stdout)
        self.assertIn("\n  " + "\n  ".join(UNLAUNCHED_NAMES) + "\n", result.stdout)
        self.assertIn("iOS checks passed with no warnings, with 2 test bundle(s) passing on a rerun after the "
                      "Simulator failed to install or launch their test runner.", result.stdout)
        # xcodebuild makes the clones anew, so the check waits for no boot of its own, before either run.
        self.assertEqual(self.steps().count("simctl bootstatus"), 0)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_reruns_what_failed_to_launch_again_one_at_a_time_on_its_simulator_once_it_finishes_booting(self):
        # On 2026-12-15, a check's first clone failed to launch both bundles'
        # apps. On the rerun's new clones, the UI tests passed, but Screenr Dev
        # failed to launch again, 12 seconds after its clone began booting,
        # which xcodebuild took as booted within a second.
        build = str(self.repo / "ios/build")
        unlaunched = {"FAKE_TEST_SUMMARY_TEST": failed_summary(UNLAUNCHED_BUNDLES), "FAKE_STATUS_TEST": "65",
                      "FAKE_BUILD_RESULTS_TEST": unlaunched_results(UNLAUNCHED_BUNDLES)}
        stopped = {"FAKE_TEST_SUMMARY_TEST": failed_summary(STOPPED_TESTS), "FAKE_STATUS_TEST": "65"}
        for case, first, names, again, passed, last in (
                ("the hosted tests", unlaunched, UNLAUNCHED_NAMES, UNLAUNCHED_BUNDLES[:1], 140, UNLAUNCHED_NAMES[:1]),
                # A rerun whose every test runs again passes none.
                ("both bundles", unlaunched, UNLAUNCHED_NAMES, UNLAUNCHED_BUNDLES, 0, UNLAUNCHED_NAMES),
                # Only the tests the rerun ran of a bundle run again, not the whole bundle.
                ("a stopped test's bundle", stopped, STOPPED_NAMES, UNLAUNCHED_BUNDLES[1:], 1, STOPPED_NAMES[:1])):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                result = self.check(**first, FAKE_STATUS_TEST_WITHOUT_BUILDING="65",
                                    FAKE_TEST_SUMMARY_TEST_WITHOUT_BUILDING=failed_summary(again, passed=passed),
                                    FAKE_BUILD_RESULTS_TEST_WITHOUT_BUILDING=unlaunched_results(again))
                self.assertEqual(result.returncode, 0, result.stderr)
                test_run = next(event for event in self.recorded() if event[-1] == "test")
                options = test_run[:test_run.index("-resultBundlePath")]
                parallel = options.index("-parallel-testing-enabled")
                serial = [*options[:parallel], "-parallel-testing-enabled", "NO", *options[parallel + 4:]]
                rerun, second = self.reruns()
                self.assertEqual(rerun[-len(names) - 1:], [*("-only-testing:" + name for name in names),
                                                           "test-without-building"])
                # One at a time on the check's own Simulator, with the build the test run made, once it
                # finishes booting, not on clones that xcodebuild launches apps on as they boot.
                self.assertEqual(second, [*serial, "-resultBundlePath", build + "/check/SecondRerun.xcresult",
                                          *("-only-testing:" + name for name in last), "test-without-building"])
                events = self.recorded()
                self.assertEqual(events[events.index(second) - 1], ["xcrun", "simctl", "bootstatus", "NEW-UDID", "-b"])
                self.assertIn(f"Simulator test rerun: the Simulator failed to install or launch the test runner of "
                              f"{len(again)} test bundle(s) again. Running them once more, one at a time on its "
                              "Simulator once it finishes booting:\n  " + "\n  ".join(last) + "\n", result.stdout)
                self.assertIn("==> Simulator boot before the second rerun", result.stdout)
                self.assertIn("==> Simulator test second rerun", result.stdout)
                self.assertIn(f", and {len(again)} test bundle(s) passing only on a second rerun, one at a time on "
                              "its Simulator, after the Simulator failed to install or launch their test runner "
                              "again.", result.stdout)
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_a_second_rerun_that_fails_fails_the_check_without_another(self):
        unlaunched = {"FAKE_TEST_SUMMARY_TEST": failed_summary(UNLAUNCHED_BUNDLES), "FAKE_STATUS_TEST": "65",
                      "FAKE_BUILD_RESULTS_TEST": unlaunched_results(UNLAUNCHED_BUNDLES)}
        for step in ("TEST_WITHOUT_BUILDING", "SECOND_RERUN"):
            unlaunched.update({f"FAKE_STATUS_{step}": "65",
                               f"FAKE_TEST_SUMMARY_{step}": failed_summary(UNLAUNCHED_BUNDLES[:1]),
                               f"FAKE_BUILD_RESULTS_{step}": unlaunched_results(UNLAUNCHED_BUNDLES[:1])})
        result = self.check(**unlaunched)
        self.assertNotEqual(result.returncode, 0)
        # An app that never launches, as code can cause, fails after its bounded reruns.
        self.assertIn("Simulator test second rerun failed with status 65", result.stderr)
        self.assertEqual(len(self.reruns()), 2)
        self.assertNotIn("iOS checks passed", result.stdout)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_a_rerun_with_another_failure_beside_an_unlaunched_bundle_fails_without_another(self):
        warning = "/checkout/ios/Screenr/App.swift:3:7: warning: variable 'x' was never used"
        failed = "Simulator test rerun failed with status 65"
        for case, failures, passed, extra, message in (
                ("an assertion", [UNLAUNCHED_BUNDLES[0], ASSERTION], 5, {}, failed),
                ("a stopped test outside it", [UNLAUNCHED_BUNDLES[1], STOPPED_TESTS[1]], 5, {}, failed),
                ("a warning", UNLAUNCHED_BUNDLES[:1], 5, {"FAKE_OUTPUT_TEST_WITHOUT_BUILDING": warning}, failed),
                # The hosted tests, which don't run again, passed none.
                ("no passing test outside it", UNLAUNCHED_BUNDLES[1:], 0, {},
                 "Simulator test rerun: no tests passed")):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary(UNLAUNCHED_BUNDLES), FAKE_STATUS_TEST="65",
                                    FAKE_BUILD_RESULTS_TEST=unlaunched_results(UNLAUNCHED_BUNDLES),
                                    FAKE_STATUS_TEST_WITHOUT_BUILDING="65",
                                    FAKE_TEST_SUMMARY_TEST_WITHOUT_BUILDING=failed_summary(failures, passed=passed),
                                    FAKE_BUILD_RESULTS_TEST_WITHOUT_BUILDING=unlaunched_results(
                                        [failure for failure in failures if "testIdentifierURL" not in failure]),
                                    **extra)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertEqual(len(self.reruns()), 1)
                self.assertNotIn("iOS checks passed", result.stdout)
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_reruns_an_unlaunched_bundle_and_the_stopped_tests_outside_it_together(self):
        result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary([UNLAUNCHED_BUNDLES[1], *STOPPED_TESTS]),
                            FAKE_BUILD_RESULTS_TEST=unlaunched_results(UNLAUNCHED_BUNDLES[1:]), FAKE_STATUS_TEST="65")
        self.assertEqual(result.returncode, 0, result.stderr)
        # The UI tests' stopped test runs with its whole bundle.
        names = ["ScreenrUITests", STOPPED_NAMES[1]]
        self.assertEqual(self.reruns()[0][-3:], [*("-only-testing:" + name for name in names),
                                                 "test-without-building"])
        self.assertIn("-parallel-testing-worker-count", self.reruns()[0])
        self.assertIn("Simulator tests: the Simulator failed to install or launch the test runner of 1 test "
                      "bundle(s), and 1 test(s) failed only because something outside them stopped their test "
                      "runner", result.stdout)
        self.assertIn("\n  " + "\n  ".join(names) + "\n", result.stdout)
        self.assertIn("iOS checks passed with no warnings, with 1 test bundle(s) passing on a rerun after the "
                      "Simulator failed to install or launch their test runner, and 1 test(s) passing on a rerun after "
                      "something outside them stopped their test runner.", result.stdout)

    def test_another_build_error_beside_an_unlaunched_bundle_fails_the_check_without_a_rerun(self):
        result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary(UNLAUNCHED_BUNDLES[:1]), FAKE_STATUS_TEST="65",
                            FAKE_BUILD_RESULTS_TEST=unlaunched_results(UNLAUNCHED_BUNDLES[:1], "Coverage failed"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Simulator tests: errorCount is 3", result.stderr)
        self.assertEqual(self.reruns(), [])
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_reruns_no_test_that_failed_on_its_own(self):
        signaled_abort = dict(STOPPED_TESTS[0], failureText="Test crashed with signal abrt.")
        hung_runner = dict(UNLAUNCHED_BUNDLES[1], failureText="The test runner hung before establishing connection.")
        for case, failures, extra in (
                ("an assertion", [ASSERTION], {}),
                ("a test of its own crash", [signaled_abort], {}),
                ("a stopped runner and another test's assertion", [STOPPED_TESTS[0], ASSERTION], {}),
                ("an assertion before its runner stopped",
                 [dict(ASSERTION, testIdentifierURL=STOPPED_TESTS[0]["testIdentifierURL"]), STOPPED_TESTS[0]], {}),
                ("a failed test the summary does not list", STOPPED_TESTS[:1], {"failed": 2}),
                ("a warning", STOPPED_TESTS[:1], {"warning": True}),
                ("a test runner that hung once it launched", [hung_runner], {}),
                ("an unlaunched bundle and another test's assertion", [UNLAUNCHED_BUNDLES[0], ASSERTION], {}),
                ("an unlaunched bundle without its target", [dict(UNLAUNCHED_BUNDLES[0], targetName="")], {}),
                ("an unlaunched bundle and a failed test the summary does not list", UNLAUNCHED_BUNDLES[:1],
                 {"failed": 2})):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                warning = "/checkout/ios/Screenr/App.swift:3:7: warning: variable 'x' was never used"
                result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary(failures, extra.get("failed")),
                                    FAKE_STATUS_TEST="65", FAKE_OUTPUT_TEST=warning if extra.get("warning") else "")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Simulator tests failed with status 65", result.stderr)
                self.assertEqual(self.reruns(), [])
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_a_failed_rerun_fails_the_check_without_another(self):
        for case, extra, message in (
                ("fails", {"FAKE_STATUS_TEST_WITHOUT_BUILDING": "65",
                           "FAKE_TEST_SUMMARY_TEST_WITHOUT_BUILDING": failed_summary(STOPPED_TESTS[:1])},
                 "Simulator test rerun failed with status 65"),
                ("skips its test", {"FAKE_TEST_SUMMARY_TEST_WITHOUT_BUILDING": json.dumps(
                    {"result": "Passed", "passedTests": 0, "failedTests": 0, "skippedTests": 1})},
                 "Simulator test rerun: 1 test(s) were skipped")):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary(STOPPED_TESTS[:1]), FAKE_STATUS_TEST="65",
                                    **extra)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertEqual(len(self.reruns()), 1)
                self.assertNotIn("iOS checks passed", result.stdout)
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def exports(self):
        """Return the result bundle exports the check asked for, each its kind and output folder."""
        return [(event[3], Path(event[event.index("--output-path") + 1])) for event in self.recorded()
                if event[1:3] == ["xcresulttool", "export"]]

    def test_a_failed_test_run_shows_what_each_crashed_app_wrote_last(self):
        crashes = {"FAKE_CRASHES_TEST": json.dumps(CRASHES), "FAKE_DIAGNOSTICS_TEST": json.dumps(CRASH_DIAGNOSTICS)}
        rerun_crashes = {key.replace("_TEST", "_TEST_WITHOUT_BUILDING"): value for key, value in crashes.items()}
        for label, extra in (
                ("Simulator tests", {"FAKE_TEST_SUMMARY_TEST": failed_summary([CRASHED]), **crashes}),
                ("Simulator test rerun", {"FAKE_TEST_SUMMARY_TEST": failed_summary(STOPPED_TESTS[:1]),
                                          "FAKE_STATUS_TEST_WITHOUT_BUILDING": "65",
                                          "FAKE_TEST_SUMMARY_TEST_WITHOUT_BUILDING": failed_summary([CRASHED]),
                                          **rerun_crashes})):
            with self.subTest(label=label):
                self.events.unlink(missing_ok=True)
                result = self.check(FAKE_STATUS_TEST="65", **extra)
                self.assertNotEqual(result.returncode, 0)
                for report in CRASH_REPORTS:
                    self.assertIn(f"{label}: {report}", result.stderr)
                self.assertIn(f"{label} failed with status 65", result.stderr)
                # The exports, about 500 MB for a full run, are gone once the check has read them.
                self.assertEqual([kind for kind, _ in self.exports()], ["attachments", "diagnostics"])
                self.assertFalse(any(folder.parent.exists() for _, folder in self.exports()))
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_a_failed_test_run_without_a_crash_exports_no_diagnostics(self):
        result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary([ASSERTION]), FAKE_STATUS_TEST="65")
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("crashed in", result.stderr)
        self.assertEqual([kind for kind, _ in self.exports()], ["attachments"])

    def test_crashes_it_cannot_read_leave_the_failure_as_it_was(self):
        result = self.check(FAKE_TEST_SUMMARY_TEST=failed_summary([CRASHED]), FAKE_STATUS_TEST="65",
                            FAKE_CRASHES_TEST=json.dumps(CRASHES), FAKE_STATUS_EXPORT="1")
        self.assertNotEqual(result.returncode, 0)
        bundle = self.repo / "ios/build/check/Tests.xcresult"
        self.assertIn(f"Simulator tests: the app crashes in {bundle} could not be read: ", result.stderr)
        self.assertIn("Simulator tests failed with status 65", result.stderr)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_builds_against_other_package_sources_start_over(self):
        # A checkout's builds from before the shared cache used xcodebuild's
        # own copy of the sources in ios/build/DerivedData/SourcePackages.
        build = self.repo / "ios/build"
        own_copy = build / "DerivedData/SourcePackages/artifacts/sentry-cocoa"
        for cache, kept in ((self.cache, False), (self.cache, True), (self.cache.parent / "moved", False)):
            with self.subTest(cache=cache.name, kept=kept):
                own_copy.mkdir(parents=True, exist_ok=True)
                result = self.check(SCREENR_IOS_PACKAGE_CACHE=str(cache))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(own_copy.exists(), kept)
                self.assertEqual("Removing ios/build/ScreenrKit and ios/build/DerivedData" in result.stdout,
                                 not kept)

    @unittest.skipUnless(sys.platform == "darwin", "APFS clones need macOS")
    def test_its_package_tests_copy_of_the_package_artifacts_shares_the_caches_files(self):
        template = package_artifacts(self.events.parent / "download")
        result = self.check(FAKE_ARTIFACTS=str(template))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("of SwiftPM's package artifacts in this checkout now share", result.stdout)
        events = self.recorded()
        sources = Path(events[0][events[0].index("-clonedSourcePackagesDirPath") + 1])
        name = "artifacts/sentry-cocoa/Sentry/Sentry.xcframework/Info.plist"
        self.assertEqual(data_id(self.repo / "ios/build/ScreenrKit" / name), data_id(sources / name))

    def test_writes_each_line_a_step_prints_to_its_log_while_the_step_runs(self):
        pids = self.events.parent / "hung.pids"
        check = self.start(FAKE_HANG_TEST=str(pids))
        log = self.repo / "ios/build/check/simulator-tests.log"
        # The hung test run printed its first line before it reported its process IDs.
        self.wait_until(lambda: log.exists() and "TEST started" in log.read_text(),
                        "the running step's log never showed its line", check)
        self.assertIsNone(check.poll())
        check.send_signal(signal.SIGTERM)
        check.communicate(timeout=HANG_SECONDS)

    def test_holds_the_shared_package_cache_in_use_until_it_exits(self):
        pids = self.events.parent / "hung.pids"
        check = self.start(FAKE_HANG_TEST=str(pids))
        self.wait_for(pids, "the test run", check)

        def deletable():
            with (self.cache / "users.lock").open("w") as users:
                try:
                    fcntl.flock(users, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    return True
                except BlockingIOError:
                    return False
        # While its Simulator tests run, nothing can delete the cache.
        self.assertFalse(deletable())
        check.send_signal(signal.SIGTERM)
        check.communicate(timeout=HANG_SECONDS)
        self.assertTrue(deletable())

    def test_a_package_update_rebuilds_the_package_and_derived_data_from_scratch(self):
        # A sentry-cocoa update replaced its framework's headers in both
        # directories, and modules built before it then failed to load.
        build = self.repo / "ios/build"
        previous = [build / "ScreenrKit/out/Sentry.framework", build / "DerivedData/Build/Sentry.framework"]
        resolved = self.repo / "ios/ScreenrKit/Package.resolved"
        resolved.parent.mkdir(parents=True)
        for version, kept in (
                # Output from before the check recorded its packages may be from any version.
                ("9.30.1", False),
                # The same packages keep the last run's output to build on.
                ("9.30.1", True),
                ("9.32.0", False)):
            with self.subTest(version=version, kept=kept):
                resolved.write_text(PINS % version)
                for path in previous:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text("from the previous run")
                result = self.check()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual([path.exists() for path in previous], [kept, kept])
                self.assertEqual("Removing ios/build/ScreenrKit and ios/build/DerivedData" in result.stdout,
                                 not kept)
                # The steps built after the check removed the old output.
                self.assertTrue((build / "ScreenrKit/built").exists())
                self.assertTrue((build / "DerivedData/built").exists())

    def test_a_hung_test_run_is_stopped_with_its_processes_and_its_simulator_deleted(self):
        pids = self.events.parent / "hung.pids"
        result = self.check("--test-timeout", "0.01", FAKE_HANG_TEST=str(pids), FAKE_DELAY_TEST=SLOW_START,
                            **self.holding_the_clock(pids))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("TEST started", result.stderr)
        self.assertIn("Simulator tests: stopped after 0.01 minutes without finishing", result.stderr)
        self.assert_stopped(pids)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_a_silent_test_run_is_stopped_at_the_quiet_limit_long_before_its_time_limit(self):
        pids = self.events.parent / "hung.pids"
        # Only the quiet limit can stop it before HANG_SECONDS, since the time limit is the default.
        result = self.check(SCREENR_CHECK_IOS_QUIET_TIMEOUT="0.01", FAKE_HANG_TEST=str(pids),
                            FAKE_DELAY_TEST=SLOW_START, **self.holding_the_clock(pids))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("TEST started", result.stderr)
        self.assertIn("Simulator tests: stopped after 0.01 minutes without output", result.stderr)
        self.assert_stopped(pids)
        self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_passing_simulator_tests_say_how_near_they_came_to_their_limits(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertRegex(result.stdout, r"The Simulator tests took \d+\.\d of their 120 minutes, and went at most "
                                        r"\d+\.\d of 10 minutes without output\.")
        self.assertNotIn("over two-thirds", result.stdout)
        # A test run that takes a second, against a limit of 0.6 seconds whose clock never starts, so the limit
        # never stops it.
        result = self.check("--test-timeout", "0.01", FAKE_DELAY_TEST=SLOW_START,
                            **self.holding_the_clock(self.events.parent / "never"))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("of their 0.01 minutes", result.stdout)
        self.assertIn("over two-thirds", result.stdout)

    def test_hung_package_tests_or_release_build_stop_with_their_processes_at_the_build_limit(self):
        self.with_build_slot_wrappers()
        for step, label, extra, steps in (
                # ScreenrKit's swift-test and swift-package exit on SIGTERM, while
                # swiftpm-testing-helper runs in a process group of its own and keeps
                # the inherited build-slot descriptor.
                ("SWIFT", "ScreenrKit tests", {"FAKE_EXIT_ON_TERM_SWIFT": "1"},
                 ["xcodebuild", "build-slots", "build-slots", "swift"]),
                ("BUILD", "Release build", {},
                 ["xcodebuild", "build-slots", "build-slots", "swift", "build-slots", "xcodebuild"])):
            with self.subTest(step=label):
                self.events.unlink(missing_ok=True)
                pids = self.events.parent / f"{step}.pids"
                try:
                    # Each step under the limit starts slower than the limit allows.
                    result = self.check(SCREENR_CHECK_IOS_BUILD_TIMEOUT="0.01", FAKE_DELAY_SWIFT=SLOW_START,
                                        FAKE_DELAY_BUILD=SLOW_START, **{"FAKE_HANG_" + step: str(pids)},
                                        **extra, **self.holding_the_clock(pids))
                    self.assertNotEqual(result.returncode, 0)
                    # The failure shows the end of the step's log.
                    self.assertIn(f"{step} started", result.stderr)
                    self.assertIn(f"{label}: stopped after 0.01 minutes without finishing", result.stderr)
                    self.assertEqual(len(pids.read_text().split()), 3)
                    self.assert_stopped(pids)
                    self.assert_stopped(self.build_slots / "slot-1.lock")
                    self.assertFalse(self.build_slot_held())
                    self.assertEqual(self.steps(), steps)
                finally:
                    self.reap_pids(pids)

    def test_a_hung_tool_call_is_stopped_and_fails_the_check_with_its_command(self):
        bundle = shlex.quote(str(self.repo / "ios/build/check/Tests.xcresult"))
        for step, command, cleanup, args in (
                # Before the Simulator exists, so there is none to delete.
                ("DEVICES", re.escape("xcrun simctl list --json devices"), [], ()),
                ("CLONE", r"xcrun simctl clone TEMPLATE-UDID screenr-check-checkout-\d+", [], ()),
                # Only a check that runs its tests one at a time marks the keyboard's introduction shown.
                ("SPAWN", re.escape("xcrun simctl spawn NEW-UDID defaults write com.apple.keyboard.preferences "
                                    "DidShowContinuousPathIntroduction -bool true"),
                 ["simctl shutdown", "simctl delete"], ("--workers", "1")),
                ("SUMMARY", re.escape(f"xcrun xcresulttool get test-results summary --path {bundle}"),
                 ["simctl shutdown", "simctl delete"], ())):
            with self.subTest(step=step):
                self.events.unlink(missing_ok=True)
                pid = self.events.parent / f"{step}.pid"
                result = self.check(*args, SCREENR_CHECK_IOS_TOOL_TIMEOUT="0.5", **{"FAKE_HANG_" + step: str(pid)},
                                    **{"FAKE_DELAY_" + step: SLOW_START}, **self.holding_the_clock(pid))
                self.assertNotEqual(result.returncode, 0)
                self.assertRegex(result.stderr, command + " did not finish within 0.5 seconds, so bin/check-ios "
                                                          r"stopped it\.")
                self.assert_stopped(pid)
                self.assertNotIn("iOS checks passed", result.stdout)
                self.assertEqual([name for name in self.steps() if name in cleanup], cleanup)

    def test_a_hung_tool_call_is_stopped_with_every_process_it_started(self):
        # Xcode 27.3's simctl, a Bash script, ran xcodebuild -runFirstLaunch, which kept waiting for an
        # administrator's password after the check stopped simctl itself (#847).
        pid = self.events.parent / "devices.pid"
        self.addCleanup(self.reap_pids, pid)
        result = self.check(SCREENR_CHECK_IOS_TOOL_TIMEOUT="0.5", FAKE_HANG_DEVICES=str(pid), FAKE_CHILD_DEVICES="1",
                            FAKE_DELAY_DEVICES=SLOW_START, **self.holding_the_clock(pid))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("xcrun simctl list --json devices did not finish within 0.5 seconds, so bin/check-ios stopped "
                      "it.", result.stderr)
        self.assertEqual(len(pid.read_text().split()), 3)
        self.assert_stopped(pid)

    def test_a_tool_that_cannot_start_fails_the_check_saying_why(self):
        (self.tools / "xcrun").unlink()
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stderr)
        # Its first xcrun call reads the Release build's result bundle.
        self.assertRegex(result.stderr, r"xcrun xcresulttool get build-results --path .+ could not start: "
                                        r"\[Errno 2\] No such file or directory: 'xcrun'")

    def test_a_pending_xcode_first_launch_fails_the_check_at_once_before_it_takes_a_slot(self):
        # Otherwise Xcode 27.3's simctl runs xcodebuild -runFirstLaunch, which waits for an administrator's
        # password, and the check's first Simulator tool call never finishes (#847).
        result = self.check(FAKE_STATUS_FIRST_LAUNCH="1")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("Xcode's first-launch install is pending (xcodebuild -checkFirstLaunchStatus exited with "
                      "status 1)", result.stderr)
        self.assertIn("Run: sudo xcodebuild -runFirstLaunch\n", result.stderr)
        self.assertNotIn("iOS check slot", result.stdout)
        self.assertEqual(self.recorded(), [])

    def test_a_simulator_it_cannot_shut_down_or_delete_is_reported_and_leaves_the_result_alone(self):
        pid = self.events.parent / "cleanup.pid"
        stopped = "did not finish within 0.5 seconds, so bin/check-ios stopped it."
        left = "Simulator NEW-UDID was not deleted. Delete it with: xcrun simctl delete NEW-UDID"
        for case, extra, passes, reports, *args in (
                ("shutdown hangs", {"FAKE_HANG_SHUTDOWN": str(pid), "FAKE_DELAY_SHUTDOWN": SLOW_START}, True,
                 [f"xcrun simctl shutdown NEW-UDID {stopped}"]),
                ("delete hangs", {"FAKE_HANG_DELETE": str(pid), "FAKE_DELAY_DELETE": SLOW_START}, True,
                 [f"xcrun simctl delete NEW-UDID {stopped}", left]),
                ("delete fails", {"FAKE_STATUS_DELETE": "1", "FAKE_OUTPUT_DELETE": "Invalid device: NEW-UDID"},
                 True, ["xcrun simctl delete NEW-UDID failed with status 1: Invalid device: NEW-UDID", left]),
                # A failed check keeps its own failure.
                ("boot and delete fail", {"FAKE_STATUS_BOOTSTATUS": "1", "FAKE_STATUS_DELETE": "1"}, False,
                 ["Simulator boot failed with status 1", left], "--workers", "1")):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                pid.unlink(missing_ok=True)
                result = self.check(*args, SCREENR_CHECK_IOS_TOOL_TIMEOUT="0.5", **extra,
                                    **self.holding_the_clock(pid))
                self.assertEqual(result.returncode == 0, passes, result.stderr)
                self.assertEqual("iOS checks passed with no warnings" in result.stdout, passes)
                for report in reports:
                    self.assertIn(report, result.stderr)
                if case == "shutdown hangs":
                    # The delete still ran, and it worked.
                    self.assertNotIn("was not deleted", result.stderr)
                if any(name.startswith("FAKE_HANG_") for name in extra):
                    self.assert_stopped(pid)
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def ended_process(self):
        """Return the ID of a process that has exited, as a check stopped with SIGKILL has."""
        process = subprocess.Popen([sys.executable, "-c", ""])
        process.wait()
        return process.pid

    def simctl_calls(self):
        """List the check's simctl create, clone, shutdown, delete, and rename calls, with the Simulator each of the
        last three acted on, after the device set of a clone's."""
        calls = []
        for event in self.recorded():
            if event[:2] != ["xcrun", "simctl"]:
                continue
            device_set = event[2:4] if event[2] == "--set" else []
            action, *rest = event[2 + len(device_set):]
            if action in ("create", "clone"):
                calls.append(action)
            elif action in ("shutdown", "delete", "rename"):
                calls.append(" ".join([action, *device_set, rest[0]]))
        return calls

    def test_deletes_simulators_that_ended_checks_left_behind_and_leaves_every_other_simulator_alone(self):
        left, older = self.ended_process(), self.ended_process()
        devices = {"devices": {
            "com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
                # Left behind by a check whose process has ended, in a checkout whose name ends in a number.
                {"name": f"screenr-check-issue-42-{left}", "udid": "LEFT-BEHIND", "state": "Booted"},
                # A template that a check stopped making.
                {"name": f"screenr-check-template-{older}", "udid": "UNFINISHED-TEMPLATE", "state": "Booted"},
                # A running check's: its process, here this test's, still runs.
                {"name": f"screenr-check-checkout-{os.getpid()}", "udid": "RUNNING", "state": "Booted"},
                # Another user's process, which the check cannot signal, has this ID.
                {"name": "screenr-check-other-1", "udid": "OTHER-USER", "state": "Booted"},
                # No check named these.
                {"name": "iPhone 18 Pro", "udid": "DEFAULT", "state": "Booted"},
                {"name": "screenr-dev", "udid": "DEVELOPMENT", "state": "Shutdown"},
                {"name": "screenr-check-notes", "udid": "NO-PROCESS-ID", "state": "Shutdown"},
                {"name": f"other-project-check-{left}", "udid": "OTHER-PROJECT", "state": "Shutdown"}],
            "com.apple.CoreSimulator.SimRuntime.iOS-26-4": [
                {"name": f"screenr-check-checkout-{older}", "udid": "OLDER", "state": "Shutdown"}]}}
        result = self.check(FAKE_DEVICES=json.dumps(with_templates(devices)))
        self.assertEqual(result.returncode, 0, result.stderr)
        for name, udid, pid in ((f"screenr-check-issue-42-{left}", "LEFT-BEHIND", left),
                                (f"screenr-check-template-{older}", "UNFINISHED-TEMPLATE", older),
                                (f"screenr-check-checkout-{older}", "OLDER", older)):
            self.assertIn(f"Deleted Simulator {name} ({udid}), which an earlier check left behind: "
                          f"its process {pid} has ended.", result.stdout)
        # It deletes them before it creates its own, and its own at the end.
        self.assertEqual(self.simctl_calls(), ["shutdown LEFT-BEHIND", "delete LEFT-BEHIND",
                                               "shutdown UNFINISHED-TEMPLATE", "delete UNFINISHED-TEMPLATE",
                                               "shutdown OLDER", "delete OLDER", "clone", "shutdown NEW-UDID",
                                               "delete NEW-UDID"])

    def test_a_left_behind_simulator_it_cannot_delete_is_reported_and_the_check_goes_on(self):
        pid = self.events.parent / "delete.pid"
        devices = {"devices": {"com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
            {"name": f"screenr-check-checkout-{self.ended_process()}", "udid": "LEFT-BEHIND", "state": "Booted"}]}}
        result = self.check(FAKE_DEVICES=json.dumps(with_templates(devices)), FAKE_HANG_DELETE=str(pid),
                            FAKE_DELAY_DELETE=SLOW_START, SCREENR_CHECK_IOS_TOOL_TIMEOUT="0.5",
                            **self.holding_the_clock(pid))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("xcrun simctl delete LEFT-BEHIND did not finish within 0.5 seconds, so bin/check-ios "
                      "stopped it.", result.stderr)
        self.assertIn("Simulator LEFT-BEHIND was not deleted. Delete it with: xcrun simctl delete LEFT-BEHIND",
                      result.stderr)
        self.assertNotIn("Deleted Simulator", result.stdout)
        self.assert_stopped(pid)
        self.assertEqual(self.simctl_calls(), ["shutdown LEFT-BEHIND", "delete LEFT-BEHIND", "clone",
                                               "shutdown NEW-UDID", "delete NEW-UDID"])

    def test_stopping_the_check_stops_its_test_run_and_deletes_its_simulator(self):
        for stop in (signal.SIGINT, signal.SIGTERM):
            with self.subTest(signal=stop.name):
                self.events.unlink(missing_ok=True)
                pids = self.events.parent / f"{stop.name}.pids"
                # A shell that starts this suite in the background ignores SIGINT,
                # and children inherit that, so restore its default first.
                process = subprocess.Popen([str(self.repo / "bin/check-ios")], cwd=self.repo,
                                           env=self.env | {"FAKE_HANG_TEST": str(pids)}, text=True,
                                           stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                           preexec_fn=default_interrupt)
                self.wait_for(pids, "the test run", process)
                process.send_signal(stop)
                _, error = process.communicate(timeout=HANG_SECONDS)
                self.assertNotEqual(process.returncode, 0)
                self.assertIn("bin/check-ios stopped", error)
                self.assert_stopped(pids)
                self.assertEqual(self.steps()[-2:], ["simctl shutdown", "simctl delete"])

    def test_waits_for_a_free_slot_and_holds_its_own_until_it_exits(self):
        pids = self.events.parent / "hung.pids"
        # Other checks hold slots 1 and 3, so the first check here takes slot 2
        # and holds it through its hung test run.
        with self.holding_slots(1, 3):
            first = self.start(FAKE_HANG_TEST=str(pids))
            # Outside Git, no pass can be recorded, and a check says so before it waits for a slot.
            self.assertEqual(first.stdout.readline(), UNCOMMITTED + "\n")
            self.assertEqual(first.stdout.readline(), "Took iOS check slot 2 of 3.\n")
            self.wait_for(pids, "the first check's test run", first)
            # A check in another checkout, since one in this checkout would wait for the first.
            second = self.start(checkout=self.new_checkout(self.repo.parent / "other"),
                                CHECK_EVENTS=str(self.events.parent / "second.jsonl"))
            self.assertEqual(second.stdout.readline(), UNCOMMITTED + "\n")
            self.assertEqual(second.stdout.readline(), "Waiting for an iOS check slot: all 3 are in use "
                                                       "by other bin/check-ios runs on this Mac.\n")
            first.send_signal(signal.SIGTERM)
            first.communicate(timeout=HANG_SECONDS)
            output, error = second.communicate(timeout=HANG_SECONDS)
        self.assertEqual(second.returncode, 0, error)
        # It took the first check's slot before it started its first step.
        lines = output.splitlines()
        self.assertRegex(lines[0], r"^Took iOS check slot 2 of 3 after waiting \d+\.\d minutes\.$")
        self.assertEqual(lines[1], "==> Package resolution")
        self.assertIn("iOS checks passed with no warnings", output)

    def test_a_second_run_in_a_checkout_waits_for_the_first_without_a_slot_while_other_checkouts_run(self):
        self.committed_checkout()
        linked = self.repo.parent / "linked"
        subprocess.run(["git", "worktree", "add", "--quiet", "--detach", str(linked)], cwd=self.repo,
                       env=self.env, check=True, capture_output=True)
        pids = self.events.parent / "hung.pids"
        second_events = self.events.parent / "second.jsonl"
        # Another check holds slot 1, so the first check here takes slot 2 and
        # holds it through its hung test run, which takes no other slot.
        with self.holding_slots(1):
            first = self.start("--workers", "1", FAKE_HANG_TEST=str(pids))
            self.assertEqual(first.stdout.readline(), "Took iOS check slot 2 of 3.\n")
            self.wait_for(pids, "the first check's test run", first)
            second = self.start(CHECK_EVENTS=str(second_events))
            self.assertEqual(second.stdout.readline(), WAITING_FOR_CHECKOUT)
            # A check in another worktree of the clone doesn't wait, and takes
            # the last slot, which the waiting check left free.
            elsewhere = subprocess.run([str(linked / "bin/check-ios")], cwd=linked,
                                       env=self.env | {"CHECK_EVENTS": str(self.events.parent / "linked.jsonl")},
                                       text=True, capture_output=True, timeout=HANG_SECONDS)
            self.assertEqual(elsewhere.returncode, 0, elsewhere.stderr)
            self.assertEqual(elsewhere.stdout.splitlines()[0], "Took iOS check slot 3 of 3.")
            # The waiting check has run no step, so the first check's output is in place.
            self.assertFalse(second_events.exists())
            self.assertTrue((self.repo / "ios/build/check/simulator-tests.log").exists())
            first.send_signal(signal.SIGTERM)
            first.communicate(timeout=HANG_SECONDS)
            output, error = second.communicate(timeout=HANG_SECONDS)
        self.assertEqual(second.returncode, 0, error)
        lines = output.splitlines()
        self.assertRegex(lines[0], CHECKOUT_FREE)
        self.assertEqual(lines[1], "Took iOS check slot 2 of 3.")
        self.assertIn("iOS checks passed with no warnings", output)
        # Each worktree's lock is in its own Git directory, where no step removes it.
        self.assertTrue((self.repo / ".git/screenr-check-ios.lock").exists())
        self.assertTrue((self.repo / ".git/worktrees/linked/screenr-check-ios.lock").exists())

    def test_a_reuse_run_that_waited_reuses_the_pass_the_run_before_it_recorded(self):
        self.committed_checkout()
        release = self.events.parent / "release-tests"
        second_events = self.events.parent / "second.jsonl"
        first = self.start(FAKE_HOLD_TEST=str(release))
        self.wait_for(release.with_name("release-tests.started"), "the first check's test run", first)
        second = self.start("--reuse", CHECK_EVENTS=str(second_events))
        self.assertEqual(second.stdout.readline(), WAITING_FOR_CHECKOUT)
        release.write_text("done")
        output, error = first.communicate(timeout=HANG_SECONDS)
        self.assertEqual(first.returncode, 0, error)
        self.assertIn("Recorded this pass for these iOS files", output)
        output, error = second.communicate(timeout=HANG_SECONDS)
        self.assertEqual(second.returncode, 0, error)
        lines = output.splitlines()
        self.assertEqual(len(lines), 2, output)
        self.assertRegex(lines[0], CHECKOUT_FREE)
        self.assertRegex(lines[1], r"^iOS checks already passed for these iOS files with Xcode 27\.0 .*; skipping\.")
        # It took no slot and ran no step.
        self.assertFalse(second_events.exists())

    def test_outside_git_a_check_waits_for_the_checkouts_lock_in_ios_build(self):
        lock = self.repo / "ios/build/screenr-check-ios.lock"
        lock.parent.mkdir(parents=True)
        with lock.open("w") as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            check = self.start()
            self.assertEqual(check.stdout.readline(), WAITING_FOR_CHECKOUT)
        output, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 0, error)
        self.assertRegex(output.splitlines()[0], CHECKOUT_FREE)
        self.assertIn("iOS checks passed with no warnings", output)

    def with_build_slot_wrappers(self):
        """Put build-slot wrappers of xcodebuild and swift ahead of the simulated tools on PATH, as on the owner's Mac."""
        wrappers = self.events.parent / "wrappers"
        wrappers.mkdir()
        (wrappers / "build-slots").write_text("#!" + sys.executable + "\n" + BUILD_SLOTS)
        (wrappers / "build-slots").chmod(0o755)
        for name in ("xcodebuild", "swift"):
            (wrappers / name).symlink_to("build-slots")
        self.build_slots = self.events.parent / "build-slots"
        self.build_slots.mkdir()
        self.env.update(PATH=f"{wrappers}{os.pathsep}{self.tools}", FAKE_BUILD_SLOTS=str(self.build_slots))

    def test_takes_one_build_slot_before_its_first_build_and_runs_every_build_and_test_under_it(self):
        self.with_build_slot_wrappers()
        waiting = "xcodebuild: waiting for one of 2 build slots, held by:\n  pid 1 since"
        # An unattended run can wait for a slot; an interactive one never does.
        for case, extra in (("after a wait", {"FAKE_SLOT_WAIT": "1"}), ("at once", {})):
            with self.subTest(case=case):
                self.events.unlink(missing_ok=True)
                result = self.check(**extra)
                self.assertEqual(result.returncode, 0, result.stderr)
                # It takes one slot after resolving packages, which needs none,
                # and before its first build. Its builds and tests reuse it, and
                # it creates its Simulator while it holds it.
                self.assertEqual(self.steps(), ["xcodebuild", "build-slots", "build-slots", "swift", "build-slots",
                                                "xcodebuild", "simctl clone", "build-slots", "xcodebuild",
                                                "simctl shutdown", "simctl delete"])
                self.assertEqual([event for event in self.recorded() if event[0] == "build-slots"],
                                 [["build-slots", "took", "xcodebuild", "bin/check-ios"],
                                  ["build-slots", "reused", "swift"], ["build-slots", "reused", "xcodebuild"],
                                  ["build-slots", "reused", "xcodebuild"]])
                lines = result.stdout.splitlines()
                self.assertLess(lines.index("==> Package resolution"),
                                lines.index("Took a Mac build slot for the rest of the check."))
                self.assertLess(lines.index("Took a Mac build slot for the rest of the check."),
                                lines.index("==> ScreenrKit tests"))
                # The wrapper said it was waiting to the check itself, before any
                # step and its time limit started, and no step waited.
                self.assertEqual(result.stderr.count(waiting), 1 if extra else 0)
                logs = list((self.repo / "ios/build/check").glob("*.log"))
                self.assertEqual(len(logs), 4)
                for log in logs:
                    self.assertNotIn("build slot", log.read_text(), log.name)

    def test_a_check_that_gets_no_build_slot_fails_with_the_wrappers_reason_before_building(self):
        self.with_build_slot_wrappers()
        result = self.check(FAKE_SLOT_WAIT="0.1", FAKE_SLOT_GIVES_UP="1")
        self.assertNotEqual(result.returncode, 0)
        # The wrapper names the slots' holders.
        self.assertIn("xcodebuild: gave up after waiting 45m00s for one of 2 build slots, held by:\n  pid 1 since",
                      result.stderr)
        wrapper = shlex.quote(str(self.events.parent / "wrappers/xcodebuild"))
        self.assertIn(f"bin/check-ios got no Mac build slot: {wrapper} bin/check-ios exited with status 75.",
                      result.stderr)
        # It resolved its packages, but never built or made a Simulator.
        self.assertEqual(self.steps(), ["xcodebuild"])

    def test_runs_without_a_build_slot_when_the_wrapper_cannot_take_one(self):
        self.with_build_slot_wrappers()
        result = self.check(FAKE_SLOT_FAILS="1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("xcodebuild: running without a build slot, since taking one failed", result.stderr)
        self.assertNotIn("Took a Mac build slot", result.stdout)
        self.assertEqual(self.steps(), ["xcodebuild", "swift", "xcodebuild", "simctl clone", "xcodebuild",
                                        "simctl shutdown", "simctl delete"])

    def build_slot_held(self):
        """Return whether any process, such as one a check left running, holds the simulated build slot."""
        with (self.build_slots / "slot-1.lock").open("a") as stream:
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return False
            except BlockingIOError:
                return True

    def test_holds_its_build_slot_until_it_exits(self):
        self.with_build_slot_wrappers()
        pids = self.events.parent / "hung.pids"
        self.addCleanup(self.reap_pids, pids)
        check = self.start(FAKE_HANG_TEST=str(pids))
        self.wait_for(pids, "the test run", check)
        slot = self.build_slots / "slot-1.lock"
        # While its Simulator tests run, it holds the slot, and the holder that
        # the slot's record names is one of its own processes.
        self.assertTrue(self.build_slot_held())
        parent = subprocess.run(["ps", "-o", "ppid=", "-p", slot.read_text()], capture_output=True, text=True,
                                timeout=HANG_SECONDS)
        self.assertEqual(parent.stdout.strip(), str(check.pid))
        check.send_signal(signal.SIGTERM)
        check.communicate(timeout=HANG_SECONDS)
        # The holder ends with the check, and the slot is free.
        self.assert_stopped(pids)
        self.assert_stopped(slot)
        self.assertFalse(self.build_slot_held())

    def assert_step_ended(self, pids):
        """Require that the hung test run's processes and every process that names the checkout, such as the step's
        supervisor, end, though no check waits for them, and that none holds the build slot."""
        self.assert_stopped(pids)
        deadline = time.monotonic() + HANG_SECONDS
        while running := self.processes_naming(self.repo):
            self.assertLess(time.monotonic(), deadline, f"these processes still run: {running}")
            time.sleep(0.05)
        self.assertFalse(self.build_slot_held())

    def processes_naming(self, path):
        listing = subprocess.run(["ps", "-A", "-o", "pid=,stat=,command="], capture_output=True, text=True,
                                 timeout=HANG_SECONDS)
        return [line.strip() for line in listing.stdout.splitlines()
                if str(path) in line and not line.split()[1].startswith("Z")]

    def hung_check(self, *args, clock_held=False, **extra):
        """Start a check with build-slot wrappers whose test run hangs, and return it and the run's pids file
        once the run has started. With clock_held, the check's time limits start only then."""
        self.with_build_slot_wrappers()
        pids = self.events.parent / "hung.pids"
        self.addCleanup(self.reap_pids, pids)
        clock = self.holding_the_clock(pids) if clock_held else {}
        check = self.start(*args, FAKE_HANG_TEST=str(pids), **extra, **clock)
        self.wait_for(pids, "the test run", check)
        return check, pids

    def test_control_c_on_its_caller_stops_its_step_though_the_caller_kills_it(self):
        # bin/check --full runs bin/check-application, which runs this check, each with subprocess.run. Control-C
        # sends SIGINT to all three, and subprocess.run kills its child with SIGKILL a quarter second later, while
        # the check still waits out its stop for the processes that ignore SIGTERM.
        self.with_build_slot_wrappers()
        pids = self.events.parent / "hung.pids"
        self.addCleanup(self.reap_pids, pids)
        caller = subprocess.Popen([sys.executable, "-c", "import subprocess, sys; subprocess.run(sys.argv[1:])",
                                   str(self.repo / "bin/check-ios")], cwd=self.repo,
                                  env=self.env | {"FAKE_HANG_TEST": str(pids)}, text=True, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, start_new_session=True, preexec_fn=default_interrupt)

        def stop():
            if caller.poll() is None:
                os.killpg(caller.pid, signal.SIGTERM)
                caller.communicate(timeout=HANG_SECONDS)
        self.addCleanup(stop)
        self.wait_for(pids, "the test run", caller)
        os.killpg(caller.pid, signal.SIGINT)
        _, error = caller.communicate(timeout=HANG_SECONDS)
        self.assertIn("KeyboardInterrupt", error)
        self.assert_step_ended(pids)

    def test_a_second_signal_while_it_stops_its_step_still_stops_the_step(self):
        check, pids = self.hung_check()
        check.send_signal(signal.SIGINT)
        # The stop has reached the test run, which ignores SIGTERM, so the stop waits out its grace period.
        self.wait_for(pids.with_name(pids.name + ".terminated"), "the stop", check)
        check.send_signal(signal.SIGTERM)
        _, error = check.communicate(timeout=HANG_SECONDS)
        self.assertIn("bin/check-ios stopped", error)
        self.assert_step_ended(pids)

    def test_a_signal_while_a_time_limit_stops_its_step_still_stops_the_step(self):
        # The test run ends on the limit's SIGTERM, which closes its output, while the stop waits out its grace
        # period for the helper that ignores SIGTERM, so the check has nothing left to read but that stop.
        check, pids = self.hung_check("--test-timeout", "0.01", clock_held=True, FAKE_EXIT_ON_TERM_TEST="1")
        self.wait_for(pids.with_name(pids.name + ".terminated"), "the time limit's stop", check)
        self.assert_exited(pids.read_text().split()[0])
        check.send_signal(signal.SIGTERM)
        check.communicate(timeout=HANG_SECONDS)
        self.assertNotEqual(check.returncode, 0)
        self.assert_step_ended(pids)

    def test_a_check_killed_with_sigkill_still_stops_its_step(self):
        check, pids = self.hung_check()
        check.kill()
        check.communicate(timeout=HANG_SECONDS)
        self.assert_step_ended(pids)

    def test_requires_xcode_27_and_an_ios_27_runtime(self):
        result = self.check(FAKE_XCODE_VERSION="Xcode 26.4\nBuild version 17E192")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Xcode 27 or later is required", result.stderr)
        self.assertEqual(self.recorded(), [])
        old = {"runtimes": [RUNTIMES["runtimes"][0]]}
        result = self.check(FAKE_RUNTIMES=json.dumps(old))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("An iOS 27 or later Simulator runtime is required", result.stderr)
        (self.tools / "xcodebuild").unlink()
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("bin/check-ios needs macOS with Xcode 27 or later.", result.stderr)

    def test_a_pass_on_committed_files_is_recorded_and_reused_with_the_same_xcode(self):
        self.committed_checkout()
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[:2], ["Took iOS check slot 1 of 3.", "==> Package resolution"])
        self.assertNotIn("won't be recorded", result.stdout)
        self.assertIn("Recorded this pass for these iOS files", result.stdout)
        [record] = (self.repo / ".git/screenr-ios-checks").glob("*.json")
        self.assertEqual(json.loads(record.read_text())["xcode"], "Xcode 27.0 Build version 27A266a")
        self.events.unlink()
        # Markdown directly in ios/ is not an iOS file, committed or not.
        (self.repo / "ios/Notes.md").write_text("Draft notes.\n")
        # A reused pass needs no slot, nor Xcode's first-launch install.
        with self.holding_slots(1, 2, 3):
            result = self.check("--reuse", FAKE_STATUS_FIRST_LAUNCH="1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("iOS checks already passed for these iOS files with Xcode 27.0", result.stdout)
        self.assertEqual(self.recorded(), [])
        # Without --reuse, or with another Xcode, the check runs again.
        for args, extra in (((), {}), (("--reuse",), {"FAKE_XCODE_VERSION": "Xcode 27.1\nBuild version 27B5"})):
            with self.subTest(args=args, extra=extra):
                self.events.unlink(missing_ok=True)
                result = self.check(*args, **extra)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.steps()[:2], ["xcodebuild", "swift"])

    def test_runs_outside_the_git_repository_that_launched_it(self):
        # Git exports GIT_DIR and its other repository variables to hooks and to
        # git rebase --exec. The check's records and its tools' own Git commands,
        # such as SwiftPM's package checkouts, find their repositories by directory.
        self.committed_checkout()
        other = self.repo.parent / "other"
        subprocess.run(["git", "init", "--quiet", str(other)], env=self.env, check=True, capture_output=True)
        result = self.check(GIT_DIR=str(other / ".git"), GIT_WORK_TREE=str(other),
                            GIT_INDEX_FILE=str(other / ".git/index"), GIT_PREFIX="ios/")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.steps()[:2], ["xcodebuild", "swift"])
        self.assertIn("Recorded this pass for these iOS files", result.stdout)
        self.assertEqual(len(list((self.repo / ".git/screenr-ios-checks").glob("*.json"))), 1)
        self.assertFalse((other / ".git/screenr-ios-checks").exists())

    def test_a_pass_with_uncommitted_ios_files_is_not_recorded_or_reused(self):
        self.committed_checkout()
        self.assertEqual(self.check().returncode, 0)
        # Markdown in a folder under ios/ can be in a SwiftPM target, which warns about it.
        for name in ("ios/App.swift", "ios/Draft.swift", "ios/ScreenrKit/Sources/ScreenrKit/Notes.md",
                     "bin/format-swift"):
            with self.subTest(name=name):
                (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
                original = (self.repo / name).read_text() if (self.repo / name).exists() else None
                (self.repo / name).write_text("// draft\n")
                self.events.unlink(missing_ok=True)
                result = self.check("--reuse")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.steps()[:2], ["xcodebuild", "swift"])
                self.assertEqual(result.stdout.splitlines()[:2], [UNCOMMITTED, "Took iOS check slot 1 of 3."])
                self.assertIn("This pass is not recorded for reuse", result.stdout)
                if original is None:
                    (self.repo / name).unlink()
                else:
                    (self.repo / name).write_text(original)
        self.assertEqual(len(list((self.repo / ".git/screenr-ios-checks").glob("*.json"))), 1)

    def test_a_pass_on_files_committed_after_the_check_started_is_not_recorded(self):
        self.committed_checkout()
        (self.repo / "ios/App.swift").write_text("// draft\n")
        release = self.events.parent / "release-tests"
        check = self.start(FAKE_HOLD_TEST=str(release))
        self.wait_for(release.with_name("release-tests.started"), "the check's test run", check)
        subprocess.run(["git", "-c", "user.name=Check", "-c", "user.email=check@example.invalid", "commit", "--quiet",
                        "--all", "--message", "Draft"], cwd=self.repo, env=self.env, check=True, capture_output=True)
        release.write_text("done")
        output, error = check.communicate(timeout=HANG_SECONDS)
        self.assertEqual(check.returncode, 0, error)
        lines = output.splitlines()
        self.assertEqual(lines[0], UNCOMMITTED)
        self.assertEqual(lines[-1], "This pass is not recorded for reuse, since ios/ or bin/format-swift differed from "
                                    "HEAD or was not in Git when the check started, or changed while it ran.")
        self.assertFalse((self.repo / ".git/screenr-ios-checks").exists())

    def test_ipad_runs_only_ui_tests_on_an_ipad_simulator_without_screenshots_or_a_record(self):
        self.committed_checkout()
        result = self.check("--ipad", FAKE_SCREENSHOT="feed")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[:2], [IPAD_ONLY, "Took iOS check slot 1 of 3."])
        self.assertIn("iPad UI tests passed with no warnings", result.stdout)
        self.assertNotIn("Recorded ", result.stdout)
        # No pre-push pass record and no iPad screenshots.
        self.assertFalse((self.repo / ".git/screenr-ios-checks").exists())
        self.assertFalse((self.repo / "ios/build/check/screenshots").exists())
        events = self.recorded()
        # Package resolution, clone the iPad template, UI tests on clones of it, shutdown, delete.
        self.assertEqual(self.steps(), ["xcodebuild", "simctl clone", "xcodebuild", "simctl shutdown",
                                        "simctl delete"])
        self.assertEqual(events[1][:4], ["xcrun", "simctl", "clone", "IPAD-TEMPLATE-UDID"])
        self.assertIn("-only-testing:ScreenrUITests", events[2])

    def test_ipad_rejects_simulator_and_reuse_flags(self):
        for extra in (("--simulator", "MY-UDID"), ("--reuse",)):
            with self.subTest(extra=extra):
                result = self.check("--ipad", *extra)
                self.assertEqual(result.returncode, 2)
                self.assertIn("--ipad cannot be used with", result.stderr)


if __name__ == "__main__":
    unittest.main()
