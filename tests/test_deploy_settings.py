"""Check what Screenr's vps-service settings and its own files in ops/host/ make a deployment install.

A deployment installs these units, restarts the web and worker under them, and requires the settings' pages, so a
setting that stops either service, or loses what one needs, takes production down. Project Starter's tests cover how the
deploy kit renders, installs, and rolls back units, and its sandbox; these keep what Screenr decided about its own.
"""
import json
from pathlib import Path
import re
import unittest

from _host_units import (APPLICATION, HOST_FILES, KIT, OWN, ROOT, SERVICES, SETTINGS, UNITS, daily_utc_seconds, kit,
                         parse, unit_file, words)

KIT_PATH = '/usr/local/lib/screenr-deploy/'
CURRENT = '/opt/screenr/current'
NODE = '/opt/node/current/bin/node'
DATABASE = 'screenr-db.service'
# apt and dpkg need root and write system directories, so the PostgreSQL updater runs unsandboxed, as the server does.
UNSANDBOXED = (DATABASE, 'screenr-postgresql-updates.service')
JOBS = sorted(set(SERVICES) - set(APPLICATION) - set(UNSANDBOXED))
# Settings that would cut off loopback PostgreSQL, R2, Resend, or TMDB.
NETWORK_LIMITS = ('PrivateNetwork', 'IPAddressDeny', 'IPAddressAllow', 'RestrictNetworkInterfaces')
# The Markdown that the runbook test scans.
RUNBOOKS = ('docs/**/*.md', 'memory/**/*.md', '*.md')
ALERT = 'screenr-alert@.service'


def triggers(workflow):
    """Return a workflow's on: block, without comment lines."""
    text = re.sub(r'^ *#.*\n', '', workflow.read_text(), flags=re.M)
    return 'on:\n' + text.split('\non:\n', 1)[1].split('\n\n', 1)[0] + '\n'


class HostFileTests(unittest.TestCase):
    def test_the_deploy_kit_accepts_the_settings_and_host_files(self):
        # bin/install-deploy-kit and bin/deploy-ci refuse others, which would stop every deployment.
        self.assertFalse([path.name for path in HOST_FILES.iterdir() if path.is_dir() and path.name != '__pycache__'])
        kit.check_own_files(SETTINGS, {path.name: path.read_bytes() for path in HOST_FILES.iterdir()
                                       if path.is_file()})

    def test_privileged_units_run_only_system_programs_and_kit_scripts(self):
        # The deploy key can upload any release, so units with root, the database user, or the backup secrets run
        # only system programs and the root-installed deploy kit, never files from the release.
        installed = {*OWN, *(path.name for path in HOST_FILES.iterdir()), *kit.SCRIPTS}
        for unit in sorted(set(SERVICES) - set(APPLICATION)):
            service = unit_file(unit)['Service']
            self.assertNotEqual(service.get('User'), ['screenr'], unit)
            commands = [line for key, lines in service.items() if key.startswith('Exec') for line in lines]
            self.assertTrue(commands, unit)
            for command in commands:
                with self.subTest(unit=unit, command=command):
                    argv = command.lstrip('-@:+!').split()
                    self.assertTrue(argv[0].startswith(('/usr/bin/', '/bin/', '/usr/lib/postgresql/')), command)
                    for word in argv[1:]:
                        if word.startswith('/'):
                            self.assertTrue(word.startswith((KIT_PATH, '/var/lib/screenr/')), word)
                            if word.startswith(KIT_PATH):
                                self.assertIn(word.removeprefix(KIT_PATH), installed)

    def test_the_deploy_key_reads_the_updaters_status(self):
        # bin/postgresql-update-report reads it through the postgresql-status command.
        path = Path(SETTINGS['statusFiles']['postgresql-status'])
        state = unit_file('screenr-postgresql-updates.service')['Service']['StateDirectory']
        self.assertEqual([path.parent.name], state)
        self.assertIn(path.name, (HOST_FILES / 'update-postgresql.py').read_text())


class DatabaseTests(unittest.TestCase):
    def test_units_ordered_after_the_network_also_pull_it_in(self):
        # After= only orders units. Without Wants=, nothing has to start network-online.target.
        ordered = [unit for unit in SERVICES if 'network-online.target' in words(unit, 'Unit', 'After')]
        self.assertLessEqual({*APPLICATION, 'screenr-backup.service', 'screenr-restore-check.service'}, set(ordered))
        for unit in ordered:
            with self.subTest(unit=unit):
                self.assertIn('network-online.target', words(unit, 'Unit', 'Wants'))

    def test_database_dependents_start_once_postgresql_accepts_connections(self):
        service = unit_file(DATABASE)['Service']
        # The postmaster is the main process, and it notifies systemd itself once it accepts connections.
        self.assertEqual(service.get('Type'), ['notify'])
        self.assertTrue(service['ExecStart'][0].startswith('/usr/lib/postgresql/18/bin/postgres '))
        # Crash recovery can outlast systemd's 90-second default. A start timeout would stop recovery and restart it
        # from the beginning.
        self.assertEqual(service.get('TimeoutStartSec'), ['infinity'])
        dependents = [unit for unit in SERVICES if DATABASE in words(unit, 'Unit', 'Requires')]
        self.assertLessEqual({*APPLICATION, 'screenr-backup.service', 'screenr-restore-check.service'},
                             set(dependents))
        for unit in dependents:
            with self.subTest(unit=unit):
                self.assertIn(DATABASE, words(unit, 'Unit', 'After'))

    def test_postgresql_stops_its_own_processes_in_order(self):
        service = unit_file(DATABASE)['Service']
        # Only the postmaster receives SIGINT, PostgreSQL's fast shutdown, and it stops its child processes in order.
        # The default control-group mode would send the signal to every PostgreSQL process at once.
        self.assertEqual(service.get('KillMode'), ['mixed'])
        self.assertEqual(service.get('KillSignal'), ['SIGINT'])
        # systemd kills the processes that remain after a finite stop timeout.
        self.assertNotIn('SendSIGKILL', service)
        self.assertRegex(service['TimeoutStopSec'][0], r'^[1-9][0-9]*$')

    def test_no_unit_takes_the_database_files_for_its_own_user(self):
        # PostgreSQL's data directory is in /var/lib/screenr. With StateDirectory=screenr, systemd gives that whole tree
        # to the unit's user at the unit's next start, and PostgreSQL, which runs as screenr-db, can't read it.
        data = unit_file(DATABASE)['Service']['ExecStart'][0].split()[-1]
        self.assertEqual(data, '/var/lib/screenr/postgres')
        self.assertEqual(SETTINGS['postgresqlConf'], data + '/postgresql.conf')
        for unit in SERVICES:
            with self.subTest(unit=unit):
                self.assertNotIn('screenr', words(unit, 'Service', 'StateDirectory'))
        self.assertEqual(kit.state_directory(SETTINGS), [])


class ApplicationTests(unittest.TestCase):
    def test_application_units_run_release_code_as_screenr(self):
        for name in APPLICATION:
            with self.subTest(unit=name):
                service = unit_file(name)['Service']
                self.assertEqual(service['User'], ['screenr'])
                self.assertEqual(service['WorkingDirectory'], [CURRENT])
                self.assertTrue(service['ExecStart'][0].startswith(NODE + ' '))
                # V8's JIT writes executable memory.
                self.assertNotIn('MemoryDenyWriteExecute', service)

    def test_services_reach_the_network_they_need(self):
        for name in sorted({*APPLICATION, *JOBS}):
            with self.subTest(unit=name):
                service = unit_file(name)['Service']
                # Loopback and socket PostgreSQL, D-Bus, and HTTPS to Resend, TMDB, APNs, and R2.
                self.assertEqual(sorted(words(name, 'Service', 'RestrictAddressFamilies')),
                                 ['AF_INET', 'AF_INET6', 'AF_UNIX'])
                for key in NETWORK_LIMITS:
                    self.assertNotIn(key, service)
        # Without HOSTNAME, Next listens on every interface, and lists them at startup, which needs the netlink sockets
        # that the sandbox refuses.
        self.assertIn('HOSTNAME=127.0.0.1', unit_file('screenr-web.service')['Service']['Environment'])

    def test_web_keeps_optimized_posters_in_one_directory_for_every_release(self):
        # Next always writes optimized posters to .next/cache/images, and activation gives each release an empty
        # .next/cache. The web mounts one cache directory there instead, so a deploy or rollback keeps the posters
        # already optimized, and retained releases hold no copies (#423). Image cache keys hold only the URL, width,
        # quality, and format, so releases can share entries; the rest of .next/cache belongs to one build.
        web, worker = (unit_file(name)['Service'] for name in APPLICATION)
        cache = CURRENT + '/.next/cache'
        self.assertEqual(web.get('ReadWritePaths'), [cache])
        self.assertEqual(web.get('CacheDirectory'), ['screenr/images'])
        self.assertEqual(web.get('CacheDirectoryMode'), ['0700'])
        self.assertEqual(web.get('BindPaths'), [f'/var/cache/screenr/images:{cache}/images'])
        # Only the web writes files.
        for key in ('ReadWritePaths', 'CacheDirectory', 'BindPaths'):
            self.assertNotIn(key, worker)

    def test_next_stops_cleanly_on_sigterm(self):
        # Next reports a graceful SIGTERM shutdown as exit code 143, which the crash check would otherwise report.
        self.assertEqual(unit_file('screenr-web.service')['Service'].get('SuccessExitStatus'), ['143'])

    def test_worker_restart_wait_grows_to_five_minutes(self):
        # Each worker crash sends a Sentry report, so a crash loop's restart wait grows from 5 seconds to 5 minutes to
        # bound the reports (#632).
        worker = unit_file('screenr-worker.service')
        service = worker['Service']
        self.assertEqual(service.get('Restart'), ['on-failure'])
        self.assertEqual(service.get('RestartSec'), ['5'])
        # systemd 255 multiplies the wait by the same factor at each automatic restart: about 5, 10, 20, 39, 77, and
        # 152 seconds, then 5 minutes, until a deploy resets the count.
        self.assertEqual(service.get('RestartSteps'), ['6'])
        self.assertEqual(service.get('RestartMaxDelaySec'), ['5min'])
        self.assertEqual(worker['Unit'].get('StartLimitIntervalSec'), ['60'])
        self.assertEqual(worker['Unit'].get('StartLimitBurst'), ['5'])

    def test_activation_checks_the_settings_and_then_migrates(self):
        self.assertEqual([command[-1] for command in SETTINGS['activation']],
                         ['scripts/validate-config.ts', 'scripts/migrate.ts'])

    def test_a_deployment_requires_the_pages_that_have_broken_unseen(self):
        checks = {check['path']: check for check in SETTINGS['healthChecks']}
        # Better Auth checks its database schema before each request, so a signed-out session request fails while the
        # health endpoint's SELECT 1 still passes (#186).
        self.assertEqual(checks['/api/auth/get-session'].get('equals'), 'null')
        # Cloudflare's email obfuscation rewrites the address for browsers that Screenr's policy keeps from running
        # its script, so the public page must keep the plain link (#655).
        self.assertEqual(checks['/privacy'].get('contains'), 'href="mailto:screenr@jubishop.com"')
        self.assertEqual(checks['/privacy'].get('excludes'), '__cf_email__')
        self.assertEqual(checks['/'].get('contains'), 'Download on the App Store')


class JobTests(unittest.TestCase):
    def test_jobs_run_sandboxed_and_hidden_from_other_applications(self):
        self.assertLessEqual({ALERT, 'screenr-backup-age.service', 'screenr-backup-size.service',
                              'screenr-backup.service', 'screenr-memory-check.service', 'screenr-crash-check.service',
                              'screenr-restore-check.service'}, set(JOBS))
        source = unit_file('screenr-worker.service')['Service']
        shared = {line.partition('=')[0] for line in kit.SANDBOX}
        for unit in JOBS:
            with self.subTest(unit=unit):
                service = unit_file(unit)['Service']
                self.assertEqual({key: service.get(key) for key in shared}, {key: source.get(key) for key in shared})
                self.assertEqual(service.get('MemoryDenyWriteExecute'), ['true'])
        self.assertEqual(set(kit.isolated_units(UNITS)), {*APPLICATION, *JOBS})

    def test_every_monitored_unit_starts_the_alert_on_failure(self):
        monitored = [name for name in SERVICES if name != ALERT]
        self.assertLessEqual({*APPLICATION, DATABASE}, set(monitored))
        for name in monitored:
            with self.subTest(unit=name):
                self.assertEqual(unit_file(name)['Unit'].get('OnFailure'), ['screenr-alert@%n.service'])
        # The alert reads systemd's state over D-Bus, which a dynamic user can't reach on the host.
        self.assertEqual(unit_file(ALERT)['Service']['User'], ['screenr-db'])

    def test_each_of_screenrs_own_jobs_says_what_its_failure_means(self):
        subjects = {name: kit.own_alert(text) for name, text in OWN.items()
                    if name.endswith('.service') and name != DATABASE}
        self.assertEqual(set(subjects), {'screenr-crash-check.service', 'screenr-memory-check.service',
                                         'screenr-postgresql-updates.service'})
        for name, words_ in subjects.items():
            with self.subTest(unit=name):
                self.assertIsNotNone(words_)
        # A crash loop's email gives the worker's recovery, and a memory problem's the page that decides what to do.
        self.assertIn('systemctl reset-failed screenr-worker && systemctl restart screenr-worker',
                      subjects['screenr-crash-check.service'][1])
        links = re.findall(r'https://github\.com/jubishop/screenr/blob/main/(\S+)#([\w-]+)',
                           ' '.join(summary for _, summary in subjects.values()))
        self.assertGreaterEqual(len(links), 3)
        for page, anchor in links:
            with self.subTest(page=page, anchor=anchor):
                headings = [re.sub(r'[^\w -]', '', heading).strip().lower().replace(' ', '-') for heading in
                            re.findall(r'^#+ (.+)$', (ROOT / page).read_text(), re.M)]
                self.assertIn(anchor, headings)

    def test_stale_backup_check_catches_the_first_missed_daily_backup(self):
        # The next check after one missed backup must see an age over 30 hours, even when the last backup started at
        # the end of its randomized delay.
        backup, check = daily_utc_seconds('screenr-backup.timer'), daily_utc_seconds('screenr-backup-age.timer')
        delay = {'10m': 600}[unit_file('screenr-backup.timer')['Timer']['RandomizedDelaySec'][0]]
        offset = (check - backup) % 86400
        self.assertGreater(86400 + offset - delay, 30 * 3600)

    def test_backups_use_the_server_that_screenr_runs(self):
        server, conf = SETTINGS['backup']['postgresql'], kit.postgresql_settings(
            (HOST_FILES / kit.POSTGRESQL_CONF).read_text(), strict=True)
        service = unit_file(DATABASE)['Service']
        self.assertEqual((str(server['port']), server['socket']), (conf['port'], conf['unix_socket_directories']))
        self.assertEqual([server['user']], service['User'])
        self.assertIn(f'/usr/lib/postgresql/{server["version"]}/bin/postgres', service['ExecStart'][0])
        self.assertEqual(server['unit'], DATABASE)


class JournalTests(unittest.TestCase):
    """The web's account deletion lines, and the worker's, must outlast the oldest backup, so a restore can erase those
    accounts again (#586)."""

    def test_the_application_logs_to_its_own_namespace(self):
        for name in APPLICATION:
            with self.subTest(unit=name):
                self.assertEqual(unit_file(name)['Service'].get('LogNamespace'), ['screenr-web'])
        # The memory and crash checks read these units' entries from systemd in the main journal, and their own.
        for name in OWN:
            with self.subTest(unit=name):
                self.assertNotIn('LogNamespace', unit_file(name).get('Service', {}))

    def test_namespace_keeps_lines_as_long_as_the_oldest_backup(self):
        self.assertEqual(kit.journald_name(SETTINGS), 'journald@screenr-web.conf')
        journal = parse(kit.render_journald(SETTINGS))['Journal']
        retention = re.fullmatch(r'([0-9]+)day', journal['MaxRetentionSec'][0])
        self.assertTrue(retention, journal['MaxRetentionSec'])
        # journald deletes a whole archived file once its first line is older than MaxRetentionSec, so a file's span,
        # one month unless MaxFileSec sets it, comes off the lines it is sure to keep.
        span = re.fullmatch(r'([0-9]+)day', journal.get('MaxFileSec', ['30day'])[0])
        self.assertTrue(span, journal.get('MaxFileSec'))
        kept = re.search(r"^RETENTION = \('--keep-daily', '(\d+)', '--keep-weekly', '(\d+)'\)$",
                         (KIT / 'host-job').read_text(), re.M)
        daily, weekly = map(int, kept.groups())
        self.assertGreater(int(retention[1]) - int(span[1]), daily + 7 * weekly)
        self.assertEqual(journal['SystemMaxUse'], ['128M'])
        # /var/log/syslog has no size limit of its own.
        self.assertEqual(journal['ForwardToSyslog'], ['no'])


class RunbookTests(unittest.TestCase):
    def test_runbooks_run_release_code_only_through_the_runner(self):
        # A documented systemd-run as screenr would run release code outside the sandbox. screenr-db runs only system
        # programs and kit scripts.
        unsandboxed = re.compile(r'(--uid=|User=|-u )screenr(?![\w-])')
        sources = [*(path for runbooks in RUNBOOKS for path in ROOT.glob(runbooks)), ROOT / 'ops/provision.sh',
                   *(path for path in HOST_FILES.iterdir() if path.is_file())]
        for path in sources:
            with self.subTest(path=str(path.relative_to(ROOT))):
                self.assertIsNone(unsandboxed.search(path.read_text()))

    def test_ci_runs_for_every_change(self):
        # Markdown changed alone can fail the checks: the runbook test reads the pages in RUNBOOKS (#371), and the
        # document checks read every tracked Markdown file (#439). Skipping such a change would surface its failure in
        # the next unrelated pull request, so CI's triggers filter no paths, and every pull request and push to main
        # runs (#470).
        self.assertEqual(triggers(ROOT / '.github' / 'workflows' / 'check.yml'),
                         'on:\n  push:\n    branches: [main]\n  pull_request:\n  workflow_dispatch:\n')

    def test_syncs_carry_the_trailers_that_skip_a_deployment(self):
        # bin/deployment-decision reads the trailer named for the service.
        trailers = json.loads((ROOT / '.project-starter.json').read_text())['syncCommitTrailers']
        self.assertEqual(trailers['Screenr-Deploy'], 'skip')
        self.assertTrue(trailers['Screenr-Deploy-Reason'])


if __name__ == '__main__':
    unittest.main()
