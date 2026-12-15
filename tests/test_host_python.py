"""Hold the ops Python scripts to the production host's Python, which runs them (#601).

The host runs ops/receive-release and the monitoring units on its own /usr/bin/python3, the Python of the
Ubuntu release that ops/provision.sh requires, while the other checks run the newest Python. These tests parse
every ops script at the host's version, and keep CI's static job running the tests of each script on that
Python. See docs/development-workflow.md#host-python.
"""
import ast
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
# The python3 of each Ubuntu release that ops/provision.sh may require.
UBUNTU_PYTHON = {'24.04': (3, 12)}


def ops_python_scripts():
    """Each file in ops/ that the host runs with Python: a .py file, or one whose shebang names Python."""
    return [path for path in sorted((ROOT / 'ops').iterdir()) if path.is_file()
            and (path.suffix == '.py' or re.match(rb'#![^\n]*python', path.read_bytes()))]


class HostPythonTests(unittest.TestCase):
    def host_python(self):
        release = re.search(r'^test "\$VERSION_ID" = (\S+)$', (ROOT / 'ops/provision.sh').read_text(), re.M)[1]
        self.assertIn(release, UBUNTU_PYTHON, f'ops/provision.sh requires Ubuntu {release}: add its python3 to '
                      'UBUNTU_PYTHON, and to the static job in .github/workflows/check.yml')
        return UBUNTU_PYTHON[release]

    def test_every_ops_python_script_parses_on_the_host_python(self):
        # Syntax newer than the host's, such as 3.14's unparenthesized `except A, B:`, would stop the script there.
        version = self.host_python()
        scripts = ops_python_scripts()
        self.assertIn(ROOT / 'ops/receive-release', scripts)
        for script in scripts:
            with self.subTest(script=script.name):
                ast.parse(script.read_bytes(), str(script), feature_version=version)

    def test_ci_runs_the_tests_of_every_ops_python_script_on_the_host_python(self):
        # A newer Python's API in a tested path, such as 3.13's copy.replace, fails there instead of on the host.
        workflow = (ROOT / '.github/workflows/check.yml').read_text()
        static = re.search(r'^  static:\n((?:(?:    .*)?\n)*)', workflow, re.M)[1]
        steps = re.split(r'^      - ', static, flags=re.M)[1:]
        setups = [step for step in steps if 'uses: actions/setup-python@' in step]
        self.assertEqual(len(setups), 1, 'The static job sets up the host Python in one step.')
        setup = setups[0]
        self.assertIn('          python-version: "%d.%d"\n' % self.host_python(), setup)
        # The other checks keep the runner's newest Python.
        self.assertIn('          update-environment: false\n', setup)
        path = '${{ steps.%s.outputs.python-path }}' % re.search(r'^        id: (\S+)$', setup, re.M)[1]
        runs = [step for step in steps if path in step]
        self.assertEqual(len(runs), 1, f'One static job step runs tests on {path}.')
        run = runs[0]
        self.assertIn(f'          HOST_PYTHON: {path}\n', run)
        command = run.split('        run: >-\n', 1)[1].split()
        self.assertEqual(command[:3], ['"$HOST_PYTHON"', '-B', 'bin/_python_tests.py'])
        tests = [(ROOT / 'tests' / f'{name}.py').read_text() for name in command[3:]]
        for script in ops_python_scripts():
            with self.subTest(script=script.name):
                self.assertTrue(any(script.name in test for test in tests),
                                f'Name the test that runs ops/{script.name} in the static job host Python step.')


if __name__ == '__main__':
    unittest.main()
