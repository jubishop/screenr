"""Saved state for the deploy kit's checkers: check-memory.py, check-crashes.py, and check-backup-size.py.

They load this file from their own directory, the installed kit's
/usr/local/lib/screenr-deploy, by path.
"""
import json
import os
from pathlib import Path
import tempfile


def load(path, parse, missing):
    """Return parse(the JSON saved at path), or missing when nothing is saved yet.

    Unreadable JSON, or a parse that raises KeyError, TypeError, or ValueError,
    fails with one ValueError that names the file.
    """
    try:
        return parse(json.loads(path.read_text()))
    except FileNotFoundError:
        return missing
    except (KeyError, TypeError, ValueError):
        raise ValueError(f'Invalid saved state in {path}') from None


def save(path, state):
    """Replace the JSON at path with state, durably: the file and its directory are synced before this returns."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f'.{path.stem}-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w') as output:
            json.dump(state, output, indent=2)
            output.write('\n')
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(temporary).unlink(missing_ok=True)
