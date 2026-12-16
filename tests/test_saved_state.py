"""Check how the deploy kit's Python scripts load ops/_state.py and save their state through it."""
import json
import os
from pathlib import Path
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from _process_waits import HANG_SECONDS

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bin'))
from _deploy_kit import SCRIPTS  # noqa: E402

STATE = runpy.run_path(str(ROOT / 'ops/_state.py'))
# Each kit script's save, called with a state it can write.
SAVES = {
    'check-memory.py': lambda save, path: save(path, 1_793_900_000_000_000, {'run'}),
    'check-crashes.py': lambda save, path: save(path, 1_793_900_000_000_000, {}),
    'check-backup-size.py': lambda save, path: save(path, {'bytes': 1}),
    'update-postgresql.py': lambda save, path: save(path, {'result': 'current'}),
}


class SavedStateTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)

    def synced(self, run):
        """Run `run`, and return what it synced, in order: each a 'file' or a 'directory'."""
        kinds = []
        fsync = os.fsync

        def record(descriptor):
            kinds.append('directory' if stat.S_ISDIR(os.fstat(descriptor).st_mode) else 'file')
            fsync(descriptor)
        with patch('os.fsync', record):
            run()
        return kinds

    def test_each_script_syncs_its_state_and_then_the_directory_that_names_it(self):
        # Without the directory's sync, a crash after the rename can bring
        # back the previous state, and a check would report a problem again.
        for name, save in SAVES.items():
            with self.subTest(script=name):
                checker = runpy.run_path(str(ROOT / 'ops' / name))
                path = self.directory / name / 'state.json'
                self.assertEqual(self.synced(lambda: save(checker['save'], path)), ['file', 'directory'])
                self.assertIsInstance(json.loads(path.read_text()), dict)
                self.assertEqual([item.name for item in path.parent.iterdir()], ['state.json'])

    def test_a_failed_save_keeps_the_saved_state_and_no_temporary_file(self):
        path = self.directory / 'state.json'
        STATE['save'](path, {'checked_until': 'before'})
        with patch('os.replace', side_effect=OSError('disk full')), self.assertRaises(OSError):
            STATE['save'](path, {'checked_until': 'after'})
        self.assertEqual(json.loads(path.read_text()), {'checked_until': 'before'})
        self.assertEqual([item.name for item in self.directory.iterdir()], ['state.json'])
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_save_gives_the_file_the_mode_it_names(self):
        path = self.directory / 'status.json'
        STATE['save'](path, {'result': 'current'}, mode=0o644)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o644)
        self.assertEqual(json.loads(path.read_text()), {'result': 'current'})

    def test_loading_the_kit_modules_writes_no_bytecode_into_the_kit(self):
        # Run by hand as root, a script would otherwise write __pycache__ into
        # the installed kit, and ops/receive-release would refuse every deploy.
        # -I keeps a developer's PYTHONDONTWRITEBYTECODE from hiding the
        # bytecode and, as the updater's unit does, leaves the script's
        # directory off the path.
        for name in sorted(name for name in SCRIPTS if name.endswith('.py')):
            with self.subTest(script=name):
                kit = self.directory / name / 'screenr-deploy'
                kit.mkdir(parents=True)
                for kit_file in SCRIPTS:
                    shutil.copy2(ROOT / 'ops' / kit_file, kit / kit_file)
                # Runs the module's top level, which loads every kit module it uses, but not its main().
                result = subprocess.run([sys.executable, '-I', '-c', 'import runpy, sys; runpy.run_path(sys.argv[1])',
                                         str(kit / name)], capture_output=True, text=True, timeout=HANG_SECONDS)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(sorted(path.name for path in kit.iterdir()), sorted(SCRIPTS))

    def test_load_parses_the_saved_state_or_names_the_file_it_cannot_read(self):
        path = self.directory / 'state.json'
        parse = lambda state: state['checked_until']  # noqa: E731
        self.assertEqual(STATE['load'](path, parse, 'nothing saved'), 'nothing saved')
        STATE['save'](path, {'checked_until': 'yesterday'})
        self.assertEqual(STATE['load'](path, parse, 'nothing saved'), 'yesterday')
        for text in ['not json', '{}', '[]']:
            with self.subTest(text=text):
                path.write_text(text)
                with self.assertRaisesRegex(ValueError, f'^Invalid saved state in {path}$'):
                    STATE['load'](path, parse, 'nothing saved')


if __name__ == '__main__':
    unittest.main()
