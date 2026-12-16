"""Check the saved state that the deploy kit's checkers share through ops/_state.py."""
import json
import os
from pathlib import Path
import runpy
import stat
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
STATE = runpy.run_path(str(ROOT / 'ops/_state.py'))
# Each checker's save, called with a state it can write.
SAVES = {
    'check-memory.py': lambda save, path: save(path, 1_793_900_000_000_000, {'run'}),
    'check-crashes.py': lambda save, path: save(path, 1_793_900_000_000_000, {}),
    'check-backup-size.py': lambda save, path: save(path, {'bytes': 1}),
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

    def test_each_checker_syncs_its_state_and_then_the_directory_that_names_it(self):
        # Without the directory's sync, a crash after the rename can bring
        # back the previous state, and a check would report a problem again.
        for name, save in SAVES.items():
            with self.subTest(checker=name):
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
