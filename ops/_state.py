"""Saved state for the deploy kit's scripts that keep it.

check-memory.py, check-crashes.py, check-backup-size.py, and
update-postgresql.py import this file, and any other kit module they use, from
their own directory, the installed kit's /usr/local/lib/screenr-deploy, which
python3 -I leaves off the path. Each first sets sys.dont_write_bytecode: a run
as root, such as a dry run by hand, would otherwise write __pycache__ into the
kit, and ops/receive-release refuses to deploy while the kit holds anything
else.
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


def save(path, state, mode=0o600):
    """Replace the JSON at path with state, in a file with the given mode.

    The file and its directory are synced before this returns, so the new state survives a crash.
    """
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f'.{path.stem}-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w') as output:
            os.fchmod(output.fileno(), mode)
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
