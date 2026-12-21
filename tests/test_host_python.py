"""Hold the Python code to the production host's Python, which runs the ops scripts and is its minimum (#601, #873).

The host runs the deploy kit, in ops/vps-service/, and Screenr's own scripts, in ops/host/, on its own
/usr/bin/python3, the Python of the Ubuntu release that ops/provision.sh requires, and bin/check-application
requires that Python or later for the rest, while the other checks run the newest Python. These tests parse every
ops script at the host's version, and keep CI's static job running every test, with each of Screenr's own
scripts', on that Python. See docs/development-workflow.md#host-python.
"""
import ast
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
# The python3 of each Ubuntu release that ops/provision.sh may require.
UBUNTU_PYTHON = {'24.04': (3, 12)}
# The oldest Python that bin/check-application runs the checks on (#662).
PYTHON_MINIMUM = next(ast.literal_eval(node.value)
                      for node in ast.parse((ROOT / 'bin/check-application').read_text()).body
                      if isinstance(node, ast.Assign) and getattr(node.targets[0], 'id', None) == 'PYTHON_MINIMUM')


def ops_python_scripts():
    """Each file that the host runs with Python: a .py file, or one whose shebang names Python."""
    return [path for folder in ('ops/host', 'ops/vps-service') for path in sorted((ROOT / folder).iterdir())
            if path.is_file()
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
        self.assertIn(ROOT / 'ops/vps-service/receive-release', scripts)
        for script in scripts:
            with self.subTest(script=script.name):
                ast.parse(script.read_bytes(), str(script), feature_version=version)

    def test_ci_runs_every_python_test_on_the_host_python_which_is_the_minimum(self):
        # A newer Python's API in a tested path, such as 3.13's copy.replace, would fail only on the host, or for
        # someone on the minimum Python (#873).
        workflow = (ROOT / '.github/workflows/check.yml').read_text()
        static = re.search(r'^  static:\n((?:(?:    .*)?\n)*)', workflow, re.M)[1]
        steps = re.split(r'^      - ', static, flags=re.M)[1:]
        setups = [step for step in steps if 'uses: actions/setup-python@' in step]
        self.assertEqual(len(setups), 1, 'The static job sets up the host Python in one step.')
        setup = setups[0]
        version = tuple(map(int, re.search(r'^          python-version: "(\d+)\.(\d+)"$', setup, re.M).groups()))
        self.assertEqual(version, self.host_python(), "The static job sets up the host's python3.")
        self.assertEqual(version, PYTHON_MINIMUM, "The host's python3 is bin/check-application's PYTHON_MINIMUM, "
                         'and the static job sets up both.')
        # The other checks keep the runner's newest Python.
        self.assertIn('          update-environment: false\n', setup)
        path = '${{ steps.%s.outputs.python-path }}' % re.search(r'^        id: (\S+)$', setup, re.M)[1]
        runs = [step for step in steps if path in step]
        self.assertEqual(len(runs), 1, f'One static job step runs tests on {path}.')
        run = runs[0]
        self.assertIn(f'          MINIMUM_PYTHON: {path}\n', run)
        # Every test, with no names to leave any out.
        command = run.split('        run: >-\n', 1)[1].split()
        self.assertEqual(command, ['"$MINIMUM_PYTHON"', '-B', 'bin/_python_tests.py'])

    def test_a_test_names_each_of_screenrs_python_scripts(self):
        # So CI runs each script's tests on the host's Python, as it runs every test there.
        tests = [path.read_text() for path in (ROOT / 'tests').glob('test_*.py') if path.name != Path(__file__).name]
        # Project Starter runs the deploy kit's own tests on the host's Python.
        for script in (path for path in ops_python_scripts() if path.parent.name == 'host'):
            with self.subTest(script=script.name):
                self.assertTrue(any(script.name in test for test in tests), f'Test ops/host/{script.name} in tests/.')


if __name__ == '__main__':
    unittest.main()
