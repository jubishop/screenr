"""The systemd units and settings that a deployment installs on Screenr's host, as tests read them.

The vps-service deploy kit renders the application's units and its backup jobs from .project-starter.json, and installs
Screenr's own units from ops/host/, so this renders both with the kit's own code. The bundle's tests, in Project
Starter, cover the kit itself; Screenr's cover its settings and its files in ops/host/.
"""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / 'ops/vps-service'
HOST_FILES = ROOT / 'ops/host'
sys.path[:0] = [str(KIT), str(ROOT / 'bin')]
import _vps_kit as kit  # noqa: E402
import _vps_service  # noqa: E402

# As the kit's settings.json holds them, without the settings that only the repository's own commands read.
SETTINGS = json.loads(_vps_service.settings_text((ROOT / '.project-starter.json').read_text()))
OWN = {path.name: path.read_text() for path in HOST_FILES.iterdir() if path.suffix in ('.service', '.timer')}
UNITS = {**kit.render_units(SETTINGS), **{name: kit.render_own_unit(name, text) for name, text in OWN.items()}}
SERVICES = sorted(name for name in UNITS if name.endswith('.service'))
# Only these run as screenr, from the release the deploy key uploads.
APPLICATION = ('screenr-web.service', 'screenr-worker.service')


def parse(text):
    """Parse a systemd file into {section: {key: [values]}}."""
    sections, current = {}, None
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('['):
            current = sections.setdefault(line.strip('[]'), {})
            continue
        key, value = line.split('=', 1)
        current.setdefault(key, []).append(value)
    return sections


def unit_file(name):
    return parse(UNITS[name])


def words(unit, section, key):
    return ' '.join(unit_file(unit).get(section, {}).get(key, [])).split()


def daily_utc_seconds(timer):
    day, clock, zone = unit_file(timer)['Timer']['OnCalendar'][0].split()
    if day != '*-*-*' or zone != 'UTC':
        raise AssertionError(f'{timer} is not a daily UTC timer')
    hours, minutes, seconds = map(int, clock.split(':'))
    return hours * 3600 + minutes * 60 + seconds
