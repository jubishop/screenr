"""Exercise the deploy key's forced command against disposable host directories.

The receiver is the only command that the production deploy key can run as
root. These tests load it from ops/, point its host paths at a temporary
directory, and replace the installed deploy kit's scripts with recorders.
"""
import contextlib
import fcntl
import gzip
import hashlib
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
from unittest import mock

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bin'))
from _deploy_kit import kit_digest  # noqa: E402

REVISION = 'a' * 40
OTHER = 'b' * 40
# bin/deploy-ci deletes the release artifact before uploading it, so a retry
# must rebuild it: rerunning only the deploy job cannot download it.
RETRY = 'Re-run all jobs'

# Stands in for systemctl, systemd-run, and journalctl. The receiver gives
# them only its fixed environment, so each finds its fixture from its own
# path, FIXTURE/bin/NAME, and logs its arguments to FIXTURE/calls. The journal
# keeps a unit's lines in FIXTURE/journal/FIELD=VALUE, by the field that
# systemd-run's LogExtraFields gives them, and a cursor counts lines.
FAKE_SYSTEMD = f'HANG_SECONDS = {HANG_SECONDS}\n' + r'''
import json, os, signal, subprocess, sys, time
from pathlib import Path
invoked = Path(sys.argv[0])
name, args, base = invoked.name, sys.argv[1:], invoked.parent.parent
with (base / 'calls').open('a') as log:
    log.write(json.dumps([name, *args]) + '\n')

def follower_logged(field):
    lines = (base / 'calls').read_text().splitlines(keepends=True)
    calls = [json.loads(line) for line in lines if line.endswith('\n')]
    return any(call[0] == 'journalctl' and '--follow' in call and field in call for call in calls)

def follower_running(field):
    # The receiver starts the follower and this command, so they share a parent.
    listing = subprocess.run(['ps', '-A', '-ww', '-o', 'ppid=,command='], capture_output=True, text=True,
                             check=True).stdout.splitlines()
    return any(line.split(None, 1)[0] == str(os.getppid()) and '--follow' in line.split() and field in line.split()
               for line in listing)

if name == 'systemctl':
    # show --property=LoadState --value UNIT, for the units in FIXTURE/loaded-units.
    loaded = base / 'loaded-units'
    print('loaded' if loaded.exists() and args[-1] in loaded.read_text().split() else 'not-found')
elif name == 'systemd-run':
    # Like a transient unit, the command gets only the --setenv environment,
    # no input, the journal for its output, and a session of its own.
    options = args[:next(index for index, arg in enumerate(args) if not arg.startswith('--'))]
    environment = dict(option.split('=', 2)[1:] for option in options if option.startswith('--setenv='))
    field = next(option.split('=', 2)[2] for option in options if option.startswith('--property=LogExtraFields='))
    # The receiver starts the follower first, but a loaded machine can start
    # its Python late, and a follower stopped before it logs its call leaves
    # no record (#845). So the unit runs once the follower has logged its call
    # or has ended.
    deadline = time.monotonic() + HANG_SECONDS
    while not follower_logged(field) and follower_running(field) and time.monotonic() < deadline:
        time.sleep(0.01)
    (base / 'journal').mkdir(exist_ok=True)
    with (base / 'journal' / field).open('ab') as journal:
        unit = subprocess.run(args[len(options):], env=environment, stdin=subprocess.DEVNULL, stdout=journal,
                              stderr=journal, cwd='/', start_new_session=True)
    sys.exit(unit.returncode)
elif args != ['--sync']:
    # Show the field's lines after the cursor file's count. Following, show
    # new lines until SIGTERM, at most the count in FIXTURE/follower-shows,
    # as a stream behind the journal would; then record the count.
    follow = '--follow' in args
    cursor = Path(next(arg for arg in args if arg.startswith('--cursor-file=')).partition('=')[2])
    lines = base / 'journal' / next(arg for arg in args if not arg.startswith('--'))
    shown = int(cursor.read_text()) if cursor.exists() else 0
    cap = base / 'follower-shows'
    limit = int(cap.read_text()) if follow and cap.exists() else None
    stopped, parent = [], os.getppid()
    signal.signal(signal.SIGTERM, lambda *_: stopped.append(True))
    while not stopped:
        entries = lines.read_bytes().splitlines(keepends=True) if lines.exists() else []
        for line in [entry for entry in entries if entry.endswith(b'\n')][shown:limit]:
            sys.stdout.buffer.write(line)
            sys.stdout.buffer.flush()
            shown += 1
        if not follow or os.getppid() != parent:
            break
        time.sleep(0.01)
    if shown:
        cursor.write_text(str(shown))
'''

# Runs the receiver as the forced command does, in a process of its own whose
# output is the SSH session's, with the module paths in its second argument.
FORCED_COMMAND = '''
import json, sys
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
loader = SourceFileLoader('receive_release', sys.argv[1])
receiver = module_from_spec(spec_from_loader('receive_release', loader))
loader.exec_module(receiver)
for name, value in json.loads(sys.argv[2]).items():
    setattr(receiver, name, Path(value))
receiver.os.geteuid = lambda: 0
sys.argv = ['screenr-receive-release']
sys.exit(receiver.main())
'''


def systemd_fakes(base):
    """Install FAKE_SYSTEMD in BASE/bin and return the receiver's paths to it."""
    (base / 'bin').mkdir()
    fake = base / 'bin/systemd'
    fake.write_text(f'#!{sys.executable}\n{FAKE_SYSTEMD}')
    fake.chmod(0o755)
    paths = {'SYSTEMCTL': base / 'bin/systemctl', 'SYSTEMD_RUN': base / 'bin/systemd-run',
             'JOURNALCTL': base / 'bin/journalctl'}
    for path in paths.values():
        path.symlink_to(fake)
    return paths


def forced_command(paths):
    """The command line that runs the receiver with PATHS, for SSH_ORIGINAL_COMMAND in its environment."""
    return [sys.executable, '-I', '-c', FORCED_COMMAND, str(ROOT / 'ops/receive-release'),
            json.dumps({name: str(path) for name, path in paths.items()})]


def load_receiver():
    loader = SourceFileLoader('receive_release', str(ROOT / 'ops/receive-release'))
    spec = spec_from_loader('receive_release', loader)
    assert spec
    module = module_from_spec(spec)
    loader.exec_module(module)
    return module


def file_member(name, content=b'', mode=0o644):
    member = tarfile.TarInfo(name)
    member.size = len(content)
    member.mode = mode
    return member, content


def directory_member(name, mode=0o755):
    member = tarfile.TarInfo(name)
    member.type = tarfile.DIRTYPE
    member.mode = mode
    return member, None


def link_member(name, target, kind=tarfile.SYMTYPE):
    member = tarfile.TarInfo(name)
    member.type = kind
    member.linkname = target
    member.mode = 0o777
    return member, None


def release_members(revision=REVISION):
    """The shape of a packaged release, including its relative links."""
    return [directory_member('./'),
            file_member('./REVISION', (revision + '\n').encode()),
            file_member('./server.js', b'// server'),
            directory_member('./node_modules'),
            directory_member('./node_modules/.bin'),
            directory_member('./node_modules/tsx'),
            file_member('./node_modules/tsx/cli.mjs', b'// cli', 0o755),
            link_member('./node_modules/.bin/tsx', '../tsx/cli.mjs'),
            directory_member('./.next'),
            directory_member('./.next/node_modules'),
            link_member('./.next/node_modules/pg-587764f78a6c7a9c', '../../node_modules/pg'),
            directory_member('./node_modules/pg'),
            directory_member('./ops'),
            file_member('./ops/backup.sh', b'#!/bin/sh\n')]


def header(name, size, typeflag):
    """A raw ustar header block, for headers that tarfile will not write."""
    block = bytearray(512)
    block[0:len(name)] = name
    block[100:108] = b'0000644\0'
    block[108:116] = block[116:124] = b'0000000\0'
    block[124:136] = b'%011o\0' % size
    block[136:148] = b'00000000000\0'
    block[148:156] = b' ' * 8
    block[156:157] = typeflag
    block[257:265] = b'ustar  \0'
    block[148:156] = b'%06o\0 ' % sum(block)
    return bytes(block)


def header_bomb(path, size, typeflag=b'L'):
    """Write a small gzip archive whose first header claims SIZE bytes of name or attributes."""
    with gzip.open(path, 'wb', compresslevel=1) as output:
        output.write(header(b'././@LongLink', size, typeflag))
        chunk = b'a' * (1 << 20)
        for start in range(0, size, len(chunk)):
            output.write(chunk[:min(len(chunk), size - start)])
        output.write(b'\0' * ((512 - size % 512) % 512 + 1024))


def archive_bytes(members):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
        for member, content in members:
            archive.addfile(member, io.BytesIO(content) if content is not None else None)
    return buffer.getvalue()


class ReceiverTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.receiver = load_receiver()
        self.screenr = self.base / 'opt/screenr'
        (self.screenr / 'releases' / OTHER).mkdir(parents=True)
        (self.screenr / 'releases' / OTHER / 'REVISION').write_text(OTHER + '\n')
        (self.screenr / 'current').symlink_to(self.screenr / 'releases' / OTHER)
        self.kit = self.base / 'kit'
        self.kit.mkdir()
        self.record = self.base / 'record'
        # Recorders stand in for the installed kit's scripts. They receive
        # only the receiver's fixed environment, so they log to a fixed path.
        (self.kit / 'deploy-release.sh').write_text(
            f'printf "%s\\n" "deploy-release" "$@" "PATH=$PATH" >> {self.record}\n'
            f'[ ! -e {self.base / "deploy-fails"} ] || exit "$(cat {self.base / "deploy-fails"})"\n')
        (self.kit / 'prune-releases.py').write_text(
            'import os, sys\n'
            f'open({str(self.record)!r}, "a").write("\\n".join(["prune-releases", *sys.argv[1:]]) + "\\n")\n'
            f'sys.exit(1 if os.path.exists({str(self.base / "prune-fails")!r}) else 0)\n')
        for name in ('activate.sh', 'host-config.py', 'Caddyfile', 'postgresql.conf', 'screenr-web.service'):
            (self.kit / name).write_text(f'# {name}\n')
        self.upload = self.base / 'var/lib/screenr-deploy/release.tar.gz'
        self.upload.parent.parent.mkdir(parents=True)
        self.postgresql_status = self.base / 'var/lib/screenr-postgresql-updates/status.json'
        self.paths = {'SCREENR': self.screenr, 'KIT': self.kit, 'UPLOAD': self.upload, 'PYTHON': Path(sys.executable),
                      'POSTGRESQL_STATUS': self.postgresql_status, **systemd_fakes(self.base)}
        for name, value in self.paths.items():
            patcher = mock.patch.object(self.receiver, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch.object(self.receiver.os, 'geteuid', return_value=0)
        self.geteuid = patcher.start()
        self.addCleanup(patcher.stop)
        # The receiver caps its own memory; never cap the test runner's.
        patcher = mock.patch.object(self.receiver.resource, 'setrlimit')
        self.setrlimit = patcher.start()
        self.addCleanup(patcher.stop)

    def kit_files(self):
        files = {path.name: path.read_bytes() for path in self.kit.iterdir()}
        files['receive-release'] = (ROOT / 'ops/receive-release').read_bytes()
        return files

    def receive(self, command, stdin=b''):
        stdout, stderr = io.StringIO(), io.StringIO()
        # The forced command runs the receiver without arguments.
        with (mock.patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': command}),
              mock.patch.object(sys, 'argv', ['screenr-receive-release']),
              mock.patch.object(sys, 'stdin', mock.Mock(buffer=io.BytesIO(stdin))),
              contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr)):
            status = self.receiver.main()
        return status, stdout.getvalue(), stderr.getvalue()

    def recorded(self):
        return self.record.read_text().splitlines() if self.record.exists() else []

    def upload_archive(self, members=None, revision=REVISION, checksum=None):
        data = archive_bytes(release_members() if members is None else members)
        checksum = checksum or hashlib.sha256(data).hexdigest()
        return (*self.receive(f'upload {revision} {checksum}', data), data, checksum)


class ProtocolTests(ReceiverTests):
    def test_refuses_every_other_command(self):
        checksum = 'c' * 64
        for command in ('', 'id', 'sh -c id', 'status; id', 'status && id', 'status\nid', 'status ',
                        ' status', 'STATUS', 'discard now', 'upload', f'upload {REVISION}',
                        f'upload {REVISION} {checksum} extra', f'deploy {REVISION} {checksum}',
                        f'deploy {REVISION} {checksum} {checksum} extra', f'finalize {REVISION.upper()}',
                        f'finalize {REVISION[:39]}', f'finalize ../../../etc/{REVISION}',
                        f'finalize {REVISION}\n', 'scp -t /tmp', 'rsync --server . /tmp',
                        'cat /opt/screenr/current/REVISION', 'python3 -c "print(1)"',
                        f'deploy $(id) {checksum} {checksum}', 'internal-sftp', 'postgresql-status now',
                        'postgresql-status ', 'postgresql-status; id', 'postgresql',
                        f'extract {self.upload} /opt/screenr/releases/{REVISION} {REVISION}'):
            with self.subTest(command=command):
                status, stdout, stderr = self.receive(command, b'payload')
                self.assertEqual(status, 1)
                self.assertIn('Refused', stderr)
                self.assertEqual(stdout, '')
                self.assertEqual(self.recorded(), [])
                self.assertFalse(self.upload.exists())

    def test_runs_only_as_root(self):
        self.geteuid.return_value = 1000
        status, stdout, stderr = self.receive('status')
        self.assertEqual(status, 1)
        self.assertIn('root', stderr)
        self.assertEqual(stdout, '')


class StatusTests(ReceiverTests):
    def status(self):
        status, stdout, stderr = self.receive('status')
        self.assertEqual(status, 0, stderr)
        return json.loads(stdout)

    def test_reports_active_revision_and_installed_kit(self):
        self.assertEqual(self.status(), {'active': OTHER, 'kit': kit_digest(self.kit_files())})

    def test_kit_digest_changes_with_any_kit_file(self):
        before = self.status()['kit']
        (self.kit / 'screenr-web.service').write_text('# changed\n')
        self.assertNotEqual(self.status()['kit'], before)
        (self.kit / 'screenr-new.timer').write_text('# added\n')
        self.assertEqual(self.status()['kit'], kit_digest(self.kit_files()))

    def test_new_host_has_no_active_release(self):
        # A provisioned host that never activated a release.
        (self.screenr / 'current').unlink()
        (self.screenr / 'releases' / OTHER / 'REVISION').unlink()
        (self.screenr / 'releases' / OTHER).rmdir()
        self.assertIsNone(self.status()['active'])

    def test_missing_active_revision_on_used_host_fails_closed(self):
        def remove_release(screenr, rename=None):
            (screenr / 'releases' / OTHER / 'REVISION').unlink()
            if rename:
                (screenr / 'releases' / OTHER).rename(screenr / 'releases' / rename)
            else:
                (screenr / 'releases' / OTHER).rmdir()

        damages = {
            'dangling active link': remove_release,
            'active link removed': lambda screenr: (screenr / 'current').unlink(),
            'active manifest removed': lambda screenr: (screenr / 'releases' / OTHER / 'REVISION').unlink(),
            'unreadable manifest': lambda screenr: (screenr / 'releases' / OTHER / 'REVISION').write_text('x\n'),
            'other release directory': lambda screenr: ((screenr / 'current').unlink(),
                                                        remove_release(screenr, 'bootstrap')),
            'releases directory missing': lambda screenr: ((screenr / 'current').unlink(), remove_release(screenr),
                                                           (screenr / 'releases').rmdir()),
        }
        for name, damage in damages.items():
            with self.subTest(name=name):
                self.setUp()
                damage(self.screenr)
                status, stdout, stderr = self.receive('status')
                self.assertEqual(status, 1)
                self.assertIn('Could not read the active production revision', stderr)
                self.assertEqual(stdout, '')


class PostgresqlStatusTests(ReceiverTests):
    """.github/workflows/postgresql-updates.yml reads ops/update-postgresql.py's last status."""

    def test_prints_the_updaters_status(self):
        status = {'result': 'blocked', 'message': 'Upgrading would remove postgresql-contrib.',
                  'checked': '2026-11-22T10:05:00+00:00', 'last_success': '2026-11-18T10:05:00+00:00',
                  'trouble_since': '2026-11-19', 'pending': {}}
        self.postgresql_status.parent.mkdir(parents=True)
        self.postgresql_status.write_text(json.dumps(status, indent=2))
        code, stdout, stderr = self.receive('postgresql-status')
        self.assertEqual(code, 0, stderr)
        self.assertEqual(json.loads(stdout), status)
        self.assertEqual(self.recorded(), [])

    def test_missing_or_invalid_status_fails(self):
        cases = ((None, 'has recorded no status yet'), ('not json', 'not valid JSON'),
                 ('[1]', 'not a JSON object'))
        for content, message in cases:
            with self.subTest(content=content):
                if content is not None:
                    self.postgresql_status.parent.mkdir(parents=True, exist_ok=True)
                    self.postgresql_status.write_text(content)
                code, stdout, stderr = self.receive('postgresql-status')
                self.assertEqual(code, 1)
                self.assertEqual(stdout, '')
                self.assertIn(message, stderr)


class UploadTests(ReceiverTests):
    def test_valid_release_is_stored_for_deployment(self):
        status, stdout, stderr, data, checksum = self.upload_archive()
        self.assertEqual(status, 0, stderr)
        self.assertEqual(self.upload.read_bytes(), data)
        self.assertEqual(self.upload.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.upload.parent.stat().st_mode & 0o777, 0o700)
        self.assertEqual(sorted(path.name for path in self.upload.parent.iterdir()), ['release.tar.gz'])
        self.assertIn(REVISION, stdout)

    def test_new_upload_replaces_the_previous_one(self):
        self.upload_archive()
        members = release_members() + [file_member('./extra.js', b'// extra')]
        status, stdout, stderr, data, checksum = self.upload_archive(members)
        self.assertEqual(status, 0, stderr)
        self.assertEqual(self.upload.read_bytes(), data)

    def assert_rejected(self, result, message):
        status, stdout, stderr = result[:3]
        self.assertEqual(status, 1, stdout)
        self.assertIn(message, stderr)
        self.assertFalse(self.upload.exists())
        self.assertEqual(list(self.upload.parent.iterdir()) if self.upload.parent.exists() else [], [])
        self.assertEqual(self.recorded(), [])

    def test_checksum_mismatch_is_rejected(self):
        self.upload_archive()
        self.assert_rejected(self.upload_archive(checksum='c' * 64), 'checksum')

    def test_oversized_upload_is_rejected(self):
        with mock.patch.object(self.receiver, 'ARCHIVE_LIMIT', 1024):
            members = release_members() + [file_member('./big.bin', os.urandom(4096))]
            self.assert_rejected(self.upload_archive(members), 'exceeds')

    def test_unsafe_or_incomplete_archives_are_rejected(self):
        cases = {
            'absolute path': [file_member('/etc/cron.d/screenr', b'* * * * * root id\n')],
            'parent path': [file_member('./../escape', b'x')],
            'nested parent path': [file_member('./node_modules/../../escape', b'x')],
            'hard link': [link_member('./hard', 'server.js', tarfile.LNKTYPE)],
            'character device': [(tarfile.TarInfo('./device'), None)],
            'fifo': [(tarfile.TarInfo('./fifo'), None)],
            'setuid file': [file_member('./tool', b'x', 0o4755)],
            'setgid directory': [directory_member('./shared', 0o2755)],
            'world-writable file': [file_member('./open.js', b'x', 0o666)],
            'world-writable directory': [directory_member('./open', 0o777)],
            'absolute link': [link_member('./etc', '/etc')],
            'escaping link': [link_member('./up', '../other')],
            'deep escaping link': [link_member('./node_modules/.bin/up', '../../../x')],
            'empty link': [link_member('./empty', '')],
            'link through a link': [link_member('./here', '.'), link_member('./up', 'here/..')],
            'link into a link': [link_member('./modules', 'node_modules'),
                                 link_member('./tool', 'modules/tsx/cli.mjs')],
            'member through a link': [link_member('./modules', 'node_modules'),
                                      file_member('./modules/injected.js', b'x')],
            'duplicate member': [file_member('./server.js', b'// replaced')],
            'release cache link': [link_member('./.next/cache', '../node_modules')],
            'poster cache mount point link': [directory_member('./.next/cache'),
                                              link_member('./.next/cache/images', '../../node_modules')],
            'pending marker': [file_member('./.deployment-pending')],
            'success marker': [link_member('./.deployment-success', 'server.js')],
        }
        cases['character device'][0][0].type = tarfile.CHRTYPE
        cases['fifo'][0][0].type = tarfile.FIFOTYPE
        for name, extra in cases.items():
            with self.subTest(name=name):
                self.assert_rejected(self.upload_archive(release_members() + extra), 'Release archive')

    def test_release_build_directory_cannot_be_a_link(self):
        members = [entry for entry in release_members() if not entry[0].name.startswith('./.next')]
        self.assert_rejected(self.upload_archive(members + [link_member('./.next', 'node_modules')]),
                             'Release archive')

    def test_release_identity_files_are_required(self):
        without = lambda name: [entry for entry in release_members() if entry[0].name != name]  # noqa: E731
        cases = {
            'missing revision': without('./REVISION'),
            'missing server': without('./server.js'),
            'revision link': without('./REVISION') + [link_member('./REVISION', 'server.js')],
            'server directory': without('./server.js') + [directory_member('./server.js')],
            'other revision': release_members(OTHER),
        }
        for name, members in cases.items():
            with self.subTest(name=name):
                self.assert_rejected(self.upload_archive(members), 'Release archive')

    def test_unreadable_upload_is_rejected(self):
        data = b'not a gzip archive'
        checksum = hashlib.sha256(data).hexdigest()
        self.assert_rejected(self.receive(f'upload {REVISION} {checksum}', data), 'Release archive')

    def test_archive_size_limits(self):
        with mock.patch.object(self.receiver, 'MEMBER_LIMIT', 5):
            self.assert_rejected(self.upload_archive(), 'entries')
        with mock.patch.object(self.receiver, 'CONTENT_LIMIT', 8):
            self.assert_rejected(self.upload_archive(), 'unpacks')

    def test_upload_waits_for_no_one_holding_the_deploy_lock(self):
        with (self.screenr / 'deploy.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            result = self.upload_archive()
            self.assert_rejected(result, 'holds /opt/screenr/deploy.lock')
            self.assertIn(RETRY, result[2])

    def test_transfer_runs_without_the_deploy_lock(self):
        # A slow or stalled client must not block deployments, cleanup, or restores.
        data = archive_bytes(release_members())
        free = []

        class Stream(io.BytesIO):
            def read(stream, size=-1):
                with (self.screenr / 'deploy.lock').open('a') as lock:
                    try:
                        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        free.append(True)
                    except BlockingIOError:
                        free.append(False)
                return super().read(size)

        stdout, stderr = io.StringIO(), io.StringIO()
        checksum = hashlib.sha256(data).hexdigest()
        with (mock.patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': f'upload {REVISION} {checksum}'}),
              mock.patch.object(sys, 'argv', ['screenr-receive-release']),
              mock.patch.object(sys, 'stdin', mock.Mock(buffer=Stream(data))),
              contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr)):
            self.assertEqual(self.receiver.main(), 0, stderr.getvalue())
        self.assertTrue(free)
        self.assertTrue(all(free))
        self.assertEqual(self.upload.read_bytes(), data)

    def test_one_transfer_at_a_time(self):
        nested = []

        class Stream(io.BytesIO):
            def read(stream, size=-1):
                if not nested:
                    nested.append(self.upload_archive()[:3])
                return super().read(size)

        data = archive_bytes(release_members())
        checksum = hashlib.sha256(data).hexdigest()
        stderr = io.StringIO()
        with (mock.patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': f'upload {REVISION} {checksum}'}),
              mock.patch.object(sys, 'argv', ['screenr-receive-release']),
              mock.patch.object(sys, 'stdin', mock.Mock(buffer=Stream(data))),
              contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(stderr)):
            self.assertEqual(self.receiver.main(), 0, stderr.getvalue())
        status, stdout, error = nested[0]
        self.assertEqual(status, 1)
        self.assertIn('Another upload', error)
        self.assertIn(RETRY, error)
        self.assertEqual(self.upload.read_bytes(), data)

    def test_stalled_transfer_ends_at_the_deadline(self):
        # Only the deadline ends the read before a hang would, and only the
        # deadline's error names its 1 second; a read that ended on its own
        # would fail the checksum instead.
        class Stalled(io.BytesIO):
            def read(stream, size=-1):
                time.sleep(HANG_SECONDS)
                return b''

        with mock.patch.object(self.receiver, 'TRANSFER_SECONDS', 1):
            stdout, stderr = io.StringIO(), io.StringIO()
            with (mock.patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': f'upload {REVISION} {"c" * 64}'}),
                  mock.patch.object(sys, 'argv', ['screenr-receive-release']),
                  mock.patch.object(sys, 'stdin', mock.Mock(buffer=Stalled())),
                  contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr)):
                result = (self.receiver.main(), stdout.getvalue(), stderr.getvalue())
        self.assert_rejected(result, '1 seconds')

    def test_partial_upload_left_by_a_killed_receiver_is_replaced(self):
        self.upload.parent.mkdir(mode=0o700)
        (self.upload.parent / 'release.tar.gz.partial').write_bytes(b'interrupted')
        status, stdout, stderr, data, checksum = self.upload_archive()
        self.assertEqual(status, 0, stderr)
        self.assertEqual(sorted(path.name for path in self.upload.parent.iterdir()), ['release.tar.gz'])

    def test_upload_caps_its_memory(self):
        self.upload_archive()
        self.setrlimit.assert_called_with(self.receiver.resource.RLIMIT_AS,
                                          (self.receiver.MEMORY_LIMIT, self.receiver.MEMORY_LIMIT))
        self.assertLessEqual(self.receiver.MEMORY_LIMIT, 768 * 1024 * 1024)

    def test_oversized_extended_headers_are_refused_before_they_are_read(self):
        for typeflag in (b'L', b'K', b'x', b'g'):
            with self.subTest(typeflag=typeflag):
                bomb = self.base / 'bomb.tar.gz'
                header_bomb(bomb, 16 * 1024 * 1024, typeflag)
                data = bomb.read_bytes()
                self.assertLess(len(data), 256 * 1024)
                result = self.receive(f'upload {REVISION} {hashlib.sha256(data).hexdigest()}', data)
                self.assert_rejected(result, 'extended header')

    def test_sparse_files_are_refused(self):
        sparse = file_member('./sparse.bin', b'x')
        sparse[0].type = tarfile.GNUTYPE_SPARSE
        self.assert_rejected(self.upload_archive(release_members() + [sparse]), 'Release archive')

    @unittest.skipUnless(sys.platform == 'linux', 'Only Linux enforces RLIMIT_AS.')
    def test_memory_cap_stops_any_other_oversized_read(self):
        # With the header check disabled, the address-space cap still turns a
        # small archive's 256 MiB header into a clean refusal.
        bomb = self.base / 'bomb.tar.gz'
        header_bomb(bomb, 256 * 1024 * 1024)
        driver = '''
import os, resource, sys
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
loader = SourceFileLoader('receiver', sys.argv[1])
receiver = module_from_spec(spec_from_loader('receiver', loader))
loader.exec_module(receiver)
receiver.HEADER_LIMIT = 1 << 40
receiver.MEMORY_LIMIT = 128 * 1024 * 1024
receiver.SCREENR, receiver.UPLOAD = Path(sys.argv[2]), Path(sys.argv[3])
receiver.os.geteuid = lambda: 0
os.environ['SSH_ORIGINAL_COMMAND'] = sys.argv[4]
sys.argv = ['screenr-receive-release']
status = receiver.main()
print(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024)
sys.exit(status)
'''
        checksum = hashlib.sha256(bomb.read_bytes()).hexdigest()
        with bomb.open('rb') as stdin:
            result = subprocess.run([sys.executable, '-I', '-c', driver, str(ROOT / 'ops/receive-release'),
                                     str(self.screenr), str(self.upload), f'upload {REVISION} {checksum}'],
                                    stdin=stdin, capture_output=True, text=True, timeout=HANG_SECONDS)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('memory', result.stderr)
        self.assertLess(int(result.stdout.split()[-1]), 128 * 1024 * 1024)
        self.assertFalse(self.upload.exists())


class DeployTests(ReceiverTests):
    """The kit's deployment script runs as its own unit, and the session sees its journal lines."""

    def forced(self, command):
        """Run the receiver for COMMAND in a process of its own, as the deploy key's session does."""
        result = subprocess.run(forced_command(self.paths), env={**os.environ, 'SSH_ORIGINAL_COMMAND': command},
                                stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=HANG_SECONDS)
        return result.returncode, result.stdout, result.stderr

    def deploy(self, kit=None):
        status, stdout, stderr, data, checksum = self.upload_archive()
        self.assertEqual(status, 0, stderr)
        kit = kit or kit_digest(self.kit_files())
        return (*self.forced(f'deploy {REVISION} {checksum} {kit}'), checksum)

    def calls(self, name):
        path = self.base / 'calls'
        calls = [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
        return [call[1:] for call in calls if call[0] == name]

    def field(self):
        """Return the journal field that the last deployment's unit gives its lines."""
        run = self.calls('systemd-run')[-1]
        return next(option.partition('LogExtraFields=')[2] for option in run[:run.index('/bin/sh')]
                    if option.startswith('--property=LogExtraFields='))

    def test_runs_the_installed_deploy_script_as_its_own_unit(self):
        status, stdout, stderr, checksum = self.deploy()
        self.assertEqual(status, 0, stderr)
        kit = kit_digest(self.kit_files())
        # The unit gets only the receiver's fixed environment.
        self.assertEqual(self.recorded(), ['deploy-release', REVISION, checksum, str(self.upload), kit,
                                           'PATH=' + self.receiver.ENVIRONMENT['PATH']])
        [run] = self.calls('systemd-run')
        script = run.index('/bin/sh')
        self.assertEqual(run[script:], ['/bin/sh', str(self.kit / 'deploy-release.sh'), REVISION, checksum,
                                        str(self.upload), kit])
        field = self.field()
        self.assertRegex(field, r'^SCREENR_DEPLOYMENT=[0-9a-f]{32}$')
        # Stopping the unit must fail it, which SIGTERM would not. The field
        # is in its environment too, for ops/run-release-script.sh.
        self.assertEqual(set(run[:script]), {
            f'--unit=screenr-deploy-{REVISION}.service', '--wait', '--collect', '--quiet',
            '--property=KillSignal=SIGKILL', f'--property=LogExtraFields={field}', f'--setenv={field}',
            *(f'--setenv={name}={value}' for name, value in self.receiver.ENVIRONMENT.items())})
        # The stream and its catch-up show only this run's lines.
        self.assertEqual([[arg for arg in call if not arg.startswith('--')]
                          for call in self.calls('journalctl') if call != ['--sync']], [[field], [field]])

    def test_unit_output_reaches_the_session_once_and_in_order(self):
        (self.kit / 'deploy-release.sh').write_text('for line in one two three four; do echo "$line"; done\n'
                                                    'echo five >&2\n')
        kit = kit_digest(self.kit_files())[:12]
        # The stream can be behind the journal when the unit ends, or show
        # nothing; the receiver then shows the lines it had not.
        for shown in (None, 2, 0):
            with self.subTest(follower_shows=shown):
                if shown is not None:
                    (self.base / 'follower-shows').write_text(str(shown))
                status, stdout, stderr, checksum = self.deploy()
                self.assertEqual(status, 0, stderr)
                # The first line names the host's command for the whole log.
                self.assertEqual(stdout, f'Deploying {REVISION} with deploy kit {kit}. The host keeps its whole log: '
                                         f'journalctl --no-pager {self.field()}\none\ntwo\nthree\nfour\nfive\n')
                self.assertEqual(stderr, '')

    def test_release_scripts_get_the_deployment_field(self):
        # journald files the output of the units that ops/run-release-script.sh
        # starts under those units, so it needs the field to give their lines.
        (self.kit / 'deploy-release.sh').write_text('echo "Release scripts get $SCREENR_DEPLOYMENT."\n')
        status, stdout, stderr, checksum = self.deploy()
        self.assertEqual(status, 0, stderr)
        self.assertEqual(stdout.splitlines()[1:], [f'Release scripts get {self.field().partition("=")[2]}.'])

    def test_deploy_status_is_returned(self):
        # Status 69 tells the CI helper that production is down.
        for code in (1, 69):
            with self.subTest(code=code):
                (self.base / 'deploy-fails').write_text(str(code))
                self.assertEqual(self.deploy()[0], code)

    def test_running_deployment_of_the_revision_holds_the_lock(self):
        # A deployment of this revision whose SSH session ended still runs as its unit.
        (self.base / 'loaded-units').write_text(f'screenr-deploy-{REVISION}.service\n')
        status, stdout, stderr, checksum = self.deploy()
        self.assertEqual(status, 1)
        self.assertIn('holds /opt/screenr/deploy.lock', stderr)
        self.assertIn(RETRY, stderr)
        self.assertEqual(self.calls('systemd-run'), [])
        self.assertEqual(self.recorded(), [])

    def test_kit_mismatch_refuses_before_deploying(self):
        status, stdout, stderr, checksum = self.deploy(kit='c' * 64)
        self.assertEqual(status, 1)
        self.assertIn('bin/install-deploy-kit', stderr)
        self.assertIn(RETRY, stderr)
        self.assertEqual(self.calls('systemd-run'), [])
        self.assertEqual(self.recorded(), [])

    def test_missing_upload_refuses_before_deploying(self):
        kit = kit_digest(self.kit_files())
        status, stdout, stderr = self.receive(f'deploy {REVISION} {"c" * 64} {kit}')
        self.assertEqual(status, 1)
        self.assertIn('No uploaded release', stderr)
        self.assertIn(RETRY, stderr)
        self.assertEqual(self.calls('systemd-run'), [])
        self.assertEqual(self.recorded(), [])

    def test_kit_mode_digests_a_kit_directory_without_root(self):
        # ops/deploy-release.sh rechecks the kit under the deploy lock, and
        # bin/install-deploy-kit confirms an installation, with this mode.
        self.geteuid.return_value = 1000
        stdout, stderr = io.StringIO(), io.StringIO()
        with (mock.patch.object(sys, 'argv', ['screenr-receive-release', 'kit', str(self.kit)]),
              contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr)):
            self.assertEqual(self.receiver.main(), 0, stderr.getvalue())
        self.assertEqual(stdout.getvalue(), kit_digest(self.kit_files()) + '\n')

    def test_unexpected_kit_entry_fails_closed(self):
        (self.kit / 'nested').mkdir()
        status, stdout, stderr = self.receive('status')
        self.assertEqual(status, 1)
        self.assertIn('deploy kit', stderr)


class ExtractTests(ReceiverTests):
    """ops/deploy-release.sh extracts with the receiver, so one parser checks and extracts."""

    def setUp(self):
        super().setUp()
        self.release = self.screenr / 'releases' / REVISION
        self.release.mkdir()

    def extract(self, data, revision=REVISION, destination=None):
        archive = self.base / 'release.tar.gz'
        archive.write_bytes(data)
        stderr = io.StringIO()
        argv = ['screenr-receive-release', 'extract', str(archive), str(destination or self.release), revision]
        with (mock.patch.object(sys, 'argv', argv), mock.patch.dict(os.environ, {'SSH_ORIGINAL_COMMAND': 'status'}),
              contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(stderr)):
            return self.receiver.main(), stderr.getvalue()

    def test_extracts_a_checked_release(self):
        status, stderr = self.extract(archive_bytes(release_members()))
        self.assertEqual(status, 0, stderr)
        self.setrlimit.assert_called_with(self.receiver.resource.RLIMIT_AS,
                                          (self.receiver.MEMORY_LIMIT, self.receiver.MEMORY_LIMIT))
        self.assertEqual((self.release / 'REVISION').read_text(), REVISION + '\n')
        self.assertEqual(os.readlink(self.release / 'node_modules/.bin/tsx'), '../tsx/cli.mjs')
        self.assertEqual((self.release / 'node_modules/tsx/cli.mjs').stat().st_mode & 0o7777, 0o755)
        self.assertEqual((self.release / 'server.js').stat().st_mode & 0o7777, 0o644)

    def test_unsafe_archive_extracts_nothing(self):
        for extra in ([link_member('./up', '../other')], [file_member('./tool', b'x', 0o4755)],
                      [link_member('./modules', 'node_modules'), file_member('./modules/injected.js', b'x')]):
            with self.subTest(extra=extra[0][0].name):
                status, stderr = self.extract(archive_bytes(release_members() + extra))
                self.assertEqual(status, 1)
                self.assertIn('Release archive', stderr)
                self.assertEqual(list(self.release.iterdir()), [])

    def test_only_an_empty_directory_for_the_revision_is_a_destination(self):
        data = archive_bytes(release_members())
        (self.screenr / 'releases' / 'other').mkdir()
        for destination in (self.screenr / 'releases' / 'other', self.screenr / 'releases' / OTHER,
                            self.base / REVISION):
            with self.subTest(destination=destination):
                status, stderr = self.extract(data, destination=destination)
                self.assertEqual(status, 1)
                self.assertIn('destination', stderr)
        self.assertEqual(self.extract(data, revision=OTHER, destination=self.release)[0], 1)
        self.assertEqual(list(self.release.iterdir()), [])

    def test_other_arguments_are_refused(self):
        for argv in (['screenr-receive-release', 'status'],
                     ['screenr-receive-release', 'extract', str(self.upload), str(self.release)],
                     ['screenr-receive-release', 'unpack', str(self.upload), str(self.release), REVISION]):
            with self.subTest(argv=argv), mock.patch.object(sys, 'argv', argv):
                stderr = io.StringIO()
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(stderr):
                    self.assertEqual(self.receiver.main(), 1)
                self.assertIn('Usage', stderr.getvalue())


class CleanupTests(ReceiverTests):
    def test_discard_removes_the_upload(self):
        self.upload_archive()
        status, stdout, stderr = self.receive('discard')
        self.assertEqual(status, 0, stderr)
        self.assertFalse(self.upload.exists())
        # Discarding again, or with nothing uploaded, also succeeds.
        self.assertEqual(self.receive('discard')[0], 0)

    def test_finalize_runs_the_installed_cleanup_for_the_release(self):
        status, stdout, stderr = self.receive(f'finalize {REVISION}')
        self.assertEqual(status, 0, stderr)
        self.assertEqual(self.recorded(), ['prune-releases', str(self.screenr / 'releases' / REVISION)])
        (self.base / 'prune-fails').touch()
        self.assertEqual(self.receive(f'finalize {REVISION}')[0], 1)


if __name__ == '__main__':
    unittest.main()
