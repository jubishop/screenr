"""The deploy kit: the checked ops/ files that root runs or compares during deployment.

bin/install-deploy-kit installs the kit on the host from a Git revision.
bin/deploy-ci computes the same digest from the revision it deploys, and
ops/receive-release refuses to deploy when the installed kit differs.
"""
import hashlib
import io
from pathlib import PurePosixPath
import re
import tarfile

# The receiver is installed at /usr/local/sbin/screenr-receive-release; the
# other files go to /usr/local/lib/screenr-deploy.
RECEIVER = 'receive-release'
# Root runs these during deployment. Activation and the runbooks run release
# scripts as screenr through run-release-script.sh.
DEPLOY_SCRIPTS = (RECEIVER, 'deploy-release.sh', 'activate.sh', 'run-release-script.sh', 'host-config.py',
                  'prune-releases.py')
# Screenr's units run these as root, as screenr-db, or with the backup
# secrets, so they never come from the release that the deploy key uploads.
# _state.py is the saved state that the checkers and the PostgreSQL updater among them import.
SERVICE_SCRIPTS = ('backup.sh', 'restore-check.sh', 'failure-alert.py', 'check-backup-age.py',
                   'check-backup-size.py', 'update-postgresql.py', 'check-memory.py', 'check-crashes.py',
                   '_state.py')
SCRIPTS = DEPLOY_SCRIPTS + SERVICE_SCRIPTS
# Deployment compares these with the shared host configuration but never installs them.
SHARED = ('Caddyfile', 'postgresql.conf')
# Deployment installs these in /etc/systemd with the units: the web's journal namespace settings.
JOURNALD = ('journald@screenr-web.conf',)
UNIT = re.compile(r'screenr-[A-Za-z0-9@_.-]+\.(service|timer)')


def kit_digest(files):
    """Digest {name: bytes} the way ops/receive-release digests the installed kit."""
    listing = ''.join(f'{hashlib.sha256(data).hexdigest()}  {name}\n' for name, data in sorted(files.items()))
    return hashlib.sha256(listing.encode()).hexdigest()


def checked_kit(ops_tar):
    """Return the kit's files from a `git archive --format=tar REVISION ops/` stream."""
    files = {}
    with tarfile.open(fileobj=io.BytesIO(ops_tar)) as tree:
        for member in tree.getmembers():
            path = PurePosixPath(member.name)
            if member.isfile() and path.parent == PurePosixPath('ops') and (
                    path.name in SCRIPTS + SHARED + JOURNALD or UNIT.fullmatch(path.name)):
                files[path.name] = tree.extractfile(member).read()
    missing = [f'ops/{name}' for name in SCRIPTS + SHARED + JOURNALD if name not in files]
    if missing:
        raise ValueError(f"Missing checked deploy kit files: {', '.join(missing)}")
    if not any(UNIT.fullmatch(name) for name in files):
        raise ValueError('Missing checked deploy kit files: the revision defines no Screenr units.')
    return files
