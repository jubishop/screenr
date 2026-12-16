#!/usr/bin/env python3
"""Fail when a Screenr service's run peaked near its MemoryMax or was OOM-killed.

Runs daily. Reads each service's current run, and the journal from where the
previous check stopped, or the last day on the first run: systemd's line for
each run that stopped, with its memory peak, systemd's OOM-kill messages, and
the kernel's oom-kill lines. A run's limit is 75% of its MemoryMax, or 4 MiB
past its MemoryHigh where MemoryHigh is above that. There, the current run's
memory the kernel cannot reclaim, read from its cgroup's memory.stat, is also
held to 75% of its MemoryMax. A failure starts the failure alert, which emails
the owner. Each run above a limit is reported once.
"""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

LIMIT = 75
MIB = 1 << 20
# Unless the host runs short of memory, the kernel reclaims a unit's file
# cache, such as PostgreSQL's data and WAL files, only once the unit's usage
# reaches its MemoryHigh, so cache alone can carry a long run's peak up to
# MemoryHigh. Where MemoryHigh sits above 75% of
# MemoryMax, a peak counts only once it passes MemoryHigh by more than reclaim
# lets usage overshoot: a few 64-page charge batches on the host's two CPUs,
# and 16 KiB when the database's cache reached it on 2026-12-12. Without swap,
# such a peak means memory the kernel cannot reclaim.
RECLAIM_SLACK = 4 * MIB
# A peak cannot tell cache apart, but memory.stat can at the moment of the
# check. Without swap the kernel cannot reclaim anon or shmem, nor kernel
# memory but for reclaimable slab. file includes shmem, so file cache counts
# only through shmem. A leak grows over days, so a daily sample sees it pass
# 75% of MemoryMax before the run's peak passes MemoryHigh.
UNRECLAIMABLE = ('anon', 'shmem', 'kernel', 'slab_reclaimable')
CGROUPS = Path('/sys/fs/cgroup')
DAY = 86400
UNIT = re.compile(r'screenr-[a-z0-9-]+\.service')
# systemd's catalog IDs for a run's resource use, logged when the run ends, and
# for a process of a unit killed by the OOM killer. systemd 255 logs the memory
# peak it last read for the unit, which each service's ExecStopPost= reads as
# the run ends. A run logs its line only when it ends, possibly weeks later, so
# the check also reads each current run's peak.
RESOURCES = 'ae8f7b866b0347b9af31fe1c80b127c0'
OOM = 'fe6faa94e7774663a0da52717891d8ef'
# The kernel's summary of each OOM kill names the killed task's cgroup.
KERNEL_OOM = re.compile(r'oom-kill:.*[:,]task_memcg=(?P<memcg>[^,]+),task=(?P<task>[^,]*),pid=(?P<pid>\d+)')
# -k and -b need the boot ID, which the sandbox's ProcSubset=pid hides, so the
# kernel's lines are read with a _TRANSPORT=kernel match instead.
JOURNALCTL = ('journalctl', '--quiet', '--no-pager', '--output=json')


def journal(*arguments):
    """Return the matching journal entries as dicts."""
    output = subprocess.run((*JOURNALCTL, *arguments), check=True, stdout=subprocess.PIPE,
                            encoding='utf-8', errors='replace', timeout=300).stdout
    return [json.loads(line) for line in output.splitlines() if line]


class Limit:
    """The memory, in bytes, above which a service's run is reported: its peak, and where that is
    held to MemoryHigh, the memory it holds now that the kernel cannot reclaim."""

    def __init__(self, maximum, high):
        self.maximum = maximum
        if high is not None and high * 100 > maximum * LIMIT:
            self.peak, self.name = high + RECLAIM_SLACK, f'its {high / MIB:.0f} MiB MemoryHigh'
            self.unreclaimable = maximum * LIMIT // 100
        else:
            # A peak held to 75% already holds the run's unreclaimable memory, which it includes.
            self.peak, self.name = maximum * LIMIT // 100, f'the {LIMIT}% limit'
            self.unreclaimable = None

    def over(self, peak):
        return peak > self.peak

    def usage(self, peak):
        return f'{peak / MIB:.1f} MiB, {peak * 100 / self.maximum:.0f}% of its {self.maximum / MIB:.0f} MiB MemoryMax'


def unreclaimable_parts(group):
    """Return a cgroup's anon, shmem, and kernel memory but for reclaimable slab, in bytes."""
    path = CGROUPS / group.lstrip('/') / 'memory.stat'
    with open(path, encoding='ascii') as lines:
        stat = dict(line.split(' ', 1) for line in lines if ' ' in line)
    try:
        anon, shmem, kernel, slab = (int(stat[field]) for field in UNRECLAIMABLE)
    except (KeyError, ValueError):
        raise ValueError(f'{path} has no {", ".join(UNRECLAIMABLE)} byte counts') from None
    return anon, shmem, kernel - slab


def service(unit):
    """Return a service's Limit, and if active, its current run's invocation ID, memory peak, and
    unreclaimable memory where its Limit holds that."""
    output = subprocess.run(['systemctl', 'show', unit, '--property=LoadState,MemoryMax,MemoryHigh,ActiveState,'
                             'InvocationID,MemoryPeak,ControlGroup'],
                            check=True, stdout=subprocess.PIPE, text=True, timeout=30).stdout
    state = dict(line.split('=', 1) for line in output.splitlines() if '=' in line)
    if state.get('LoadState') != 'loaded':
        raise ValueError(f'{unit} is {state.get("LoadState") or "unknown"}, not loaded')
    if not state.get('MemoryMax', '').isdigit():
        raise ValueError(f'{unit} has no MemoryMax to compare its peaks with')
    high = int(state['MemoryHigh']) if state.get('MemoryHigh', '').isdigit() else None
    limit, current = Limit(int(state['MemoryMax']), high), None
    if state.get('ActiveState') == 'active' and state.get('InvocationID') and state.get('MemoryPeak', '').isdigit():
        held = None
        if limit.unreclaimable is not None:
            if not state.get('ControlGroup', '').startswith('/'):
                raise ValueError(f'{unit} is active without a cgroup to read its memory from')
            held = unreclaimable_parts(state['ControlGroup'])
        current = state['InvocationID'], int(state['MemoryPeak']), held
    return limit, current


def load(path):
    """Return the saved end of the previous check, in microseconds, and the runs it reported."""
    try:
        state = json.loads(path.read_text())
        until = microseconds(datetime.datetime.fromisoformat(state['checked_until']).timestamp())
        reported = state['reported']
        if not isinstance(reported, list) or not all(isinstance(run, str) for run in reported):
            raise TypeError
        return until, set(reported)
    except FileNotFoundError:
        return None, set()
    except (KeyError, TypeError, ValueError):
        raise ValueError(f'Invalid saved state in {path}') from None


def save(path, until, reported):
    moment = datetime.datetime.fromtimestamp(until / 1_000_000, datetime.timezone.utc)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix='.state-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w') as output:
            json.dump({'checked_until': moment.isoformat(), 'reported': sorted(reported)}, output)
            output.write('\n')
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def microseconds(seconds):
    return round(seconds * 1_000_000)


def when(entry):
    moment = datetime.datetime.fromtimestamp(int(entry['__REALTIME_TIMESTAMP']) / 1_000_000,
                                             datetime.timezone.utc)
    return moment.strftime('%Y-%m-%d %H:%M:%S UTC')


def window(since, until, *arguments):
    """Return the entries after since and up to until, both in microseconds."""
    entries = journal(f'--since=@{since / 1_000_000:.6f}', f'--until=@{until / 1_000_000:.6f}', *arguments)
    return [entry for entry in entries if since < int(entry['__REALTIME_TIMESTAMP']) <= until]


def inspect(services, since, until, reported):
    """Return the summary lines, the problems, and the runs still going that are reported or above a limit."""
    problems, summary, going = [], [], set()
    for unit, (limit, current) in services.items():
        if current:
            invocation, peak, held = current
            # A reported run stays reported while it runs, though its sample may dip.
            known = invocation in reported
            found = []
            if limit.over(peak):
                found.append(f'{unit}: the current run has peaked at {limit.usage(peak)}, above {limit.name}')
            if held is not None and sum(held) > limit.unreclaimable:
                found.append(f"{unit}: the current run's unreclaimable memory is {limit.usage(sum(held))}, "
                             f'above the {LIMIT}% limit')
            if known or found:
                going.add(invocation)
            if not known:
                problems.extend(found)
            summary.append(f'{unit}: current run {limit.usage(peak)}' + (', already reported' if known else ''))
            if held is not None:
                anon, shmem, kernel = held
                summary.append(f'{unit}: unreclaimable now {limit.usage(sum(held))}: {anon / MIB:.1f} MiB anon, '
                               f'{shmem / MIB:.1f} MiB shmem, {kernel / MIB:.1f} MiB kernel')
        else:
            summary.append(f'{unit}: not running')
    systemd = window(since, until, '_PID=1', f'MESSAGE_ID={RESOURCES}', f'MESSAGE_ID={OOM}',
                     *(f'UNIT={unit}' for unit in services))
    kernel = window(since, until, '--output-fields=MESSAGE', '_TRANSPORT=kernel')
    peaks = {unit: [] for unit in services}
    for entry in systemd:
        unit = entry.get('UNIT')
        if unit not in services:
            continue
        if entry.get('MESSAGE_ID') == OOM:
            problems.append(f'{unit}: systemd reports a process killed by the OOM killer at {when(entry)}')
        elif str(entry.get('MEMORY_PEAK', '')).isdigit():
            peak, limit = int(entry['MEMORY_PEAK']), services[unit][0]
            peaks[unit].append(peak)
            if limit.over(peak) and entry.get('INVOCATION_ID') not in reported | going:
                problems.append(f'{unit}: a run that ended at {when(entry)} peaked at {limit.usage(peak)}, '
                                f'above {limit.name}')
    for entry in kernel:
        match = KERNEL_OOM.search(entry.get('MESSAGE') if isinstance(entry.get('MESSAGE'), str) else '')
        unit = match and next((part for part in match['memcg'].split('/') if part in services), None)
        if unit:
            problems.append(f'{unit}: the kernel OOM-killed {match["task"]} (pid {match["pid"]}) '
                            f'at {when(entry)}')
    for unit, values in peaks.items():
        runs = len(values)
        summary.append(f'{unit}: highest peak {services[unit][0].usage(max(values))}, in {runs} '
                       f'run{"s" if runs > 1 else ""} that ended' if values
                       else f'{unit}: no run that ended logged its peak')
    return summary, problems, going


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--dry-run', action='store_true',
                        help='report without saving where this check stopped or what it reported')
    parser.add_argument('units', nargs='+', metavar='unit')
    arguments = parser.parse_args()
    for unit in arguments.units:
        if not UNIT.fullmatch(unit):
            print(f'Refusing to check {unit!r}: not a Screenr service', file=sys.stderr)
            return 2
    path = Path(os.environ.get('STATE_DIRECTORY', '/var/lib/screenr-memory-check')) / 'state.json'
    try:
        until = microseconds(time.time())
        since, reported = load(path)
        if since is None or since > until:
            since = until - DAY * 1_000_000
        services = {unit: service(unit) for unit in arguments.units}
        # Without the systemd-journal group, journalctl can show no entries and
        # still succeed. PID 1 logs every day, so the journal always has some.
        if not journal('--lines=1', '_PID=1'):
            raise ValueError('cannot read the system journal; the check needs the systemd-journal group')
        summary, problems, going = inspect(services, since, until, reported)
        if not arguments.dry_run:
            save(path, until, going)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(f'Memory check failed: {error}', file=sys.stderr)
        return 1
    start = datetime.datetime.fromtimestamp(since / 1_000_000, datetime.timezone.utc)
    print(f'Checked the current runs, and the journal since {start:%Y-%m-%d %H:%M:%S} UTC')
    for line in summary:
        print(line)
    if problems:
        for line in problems:
            print(line, file=sys.stderr)
        return 1
    print(f'No run peaked above its limit ({LIMIT}% of its MemoryMax, or {RECLAIM_SLACK // MIB} MiB past its '
          f'MemoryHigh where that is higher), no current run held unreclaimable memory above {LIMIT}% of its '
          'MemoryMax, and the journal shows no OOM kill')
    return 0


if __name__ == '__main__':
    sys.exit(main())
