"""Check the live site's answers to Python's standard HTTP client, against a local stand-in for it."""
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import io
import json
from pathlib import Path
import subprocess
import threading
import unittest
from unittest.mock import patch

from _fake_time import FakeTime
from _process_waits import HANG_SECONDS

CHECK = Path(__file__).resolve().parents[1] / 'bin/check-public-clients'
JSON = 'application/json'
ANSWERS = {
    '/docs/recommendations': (200, 'text/html; charset=utf-8', '<h1>Recommendations</h1>'),
    '/api/v1/openapi.json': (200, JSON, json.dumps({'openapi': '3.1.0'})),
    '/api/v1/me': (401, JSON, json.dumps({'error': 'A valid API key is required.'})),
}
# Cloudflare's answer to a client that its Browser Integrity Check refuses.
REFUSED = (403, 'text/plain; charset=UTF-8', 'error code: 1010\n')


class PublicClientTests(unittest.TestCase):
    def setUp(self):
        loader = SourceFileLoader('check_public_clients', str(CHECK))
        self.script = module_from_spec(spec_from_loader('check_public_clients', loader))
        loader.exec_module(self.script)
        self.clock = FakeTime()
        patcher = patch.object(self.script, 'time', self.clock)
        patcher.start()
        self.addCleanup(patcher.stop)

    def serve(self, answer):
        """Serve answer(path, agent) for each request; return the site's URL and the paths requested.

        An answer of None drops the connection, and a body of None ends partway.
        """
        requests = []

        class Site(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                found = answer(self.path, self.headers.get('User-Agent', ''))
                if found is None:
                    return
                status, kind, body = found
                self.send_response(status)
                self.send_header('Content-Type', kind)
                self.send_header('Content-Length', str(100 if body is None else len(body.encode())))
                self.end_headers()
                self.wfile.write(b'cut' if body is None else body.encode())

            def log_message(self, *arguments):
                pass

        site = ThreadingHTTPServer(('127.0.0.1', 0), Site)
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        threading.Thread(target=site.serve_forever, kwargs={'poll_interval': .01}, daemon=True).start()
        return f'http://127.0.0.1:{site.server_port}', requests

    def check(self, url):
        """Run the check on the fake clock; return its exit status and standard error."""
        with patch('sys.argv', [str(CHECK), url]), redirect_stdout(io.StringIO()), \
                redirect_stderr(io.StringIO()) as errors:
            return self.script.main(), errors.getvalue()

    def test_passes_when_every_answer_comes_from_screenr(self):
        url, requests = self.serve(lambda path, agent: ANSWERS[path])
        result = subprocess.run([str(CHECK), url], capture_output=True, text=True, timeout=HANG_SECONDS)
        self.assertEqual((result.returncode, result.stderr), (0, ''))
        self.assertEqual(requests, list(ANSWERS))

    def test_fails_when_cloudflare_refuses_the_default_user_agent(self):
        url, _ = self.serve(lambda path, agent: REFUSED if agent.startswith('Python-urllib/') else ANSWERS[path])
        status, errors = self.check(url)
        self.assertEqual(status, 1)
        for path in ANSWERS:
            with self.subTest(path=path):
                self.assertIn(f'{path} answered 403 text/plain; charset=UTF-8: error code: 1010\n', errors)
        self.assertEqual(errors.count('Browser Integrity Check'), 1)

    def test_fails_when_the_api_answers_without_its_own_json(self):
        # A refusal at the edge can carry the status that the API would, but not its JSON.
        for answer in ((401, 'text/html', '<h1>Unauthorized</h1>'), (401, JSON, '[]'), (401, JSON, '{"error": ""}'),
                       (200, JSON, '{}')):
            with self.subTest(answer=answer):
                url, _ = self.serve(lambda path, agent: {**ANSWERS, '/api/v1/me': answer}[path])
                status, errors = self.check(url)
                self.assertEqual(status, 1)
                self.assertIn(f'/api/v1/me answered {answer[0]} {answer[1]}: {answer[2]}\n', errors)
                self.assertNotIn('/docs/recommendations', errors)

    def test_rides_out_a_brief_error_and_asks_again_only_where_it_failed(self):
        for name, brief in (('Cloudflare error', (520, 'text/plain', 'error code: 520')), ('dropped connection', None),
                            ('answer cut short', (200, JSON, None))):
            with self.subTest(name):
                end = self.clock.now + 20
                url, requests = self.serve(lambda path, agent: brief if path == '/api/v1/openapi.json' and
                                           self.clock.now < end else ANSWERS[path])
                status, errors = self.check(url)
                self.assertEqual(status, 0, errors)
                self.assertIn('Asking again in ', errors)
                self.assertGreater(requests.count('/api/v1/openapi.json'), 2)
                self.assertEqual(requests.count('/docs/recommendations'), 1)
                self.assertEqual(requests.count('/api/v1/me'), 1)

    def test_gives_up_within_the_jobs_timeout_when_the_site_does_not_answer(self):
        status, errors = self.check('http://127.0.0.1:1')
        self.assertEqual(status, 1)
        self.assertIn('http://127.0.0.1:1/api/v1/me did not answer: ', errors)
        self.assertEqual(self.clock.now, self.script.RETRY_SECONDS)
        # The rest of the acceptance job's 2 minutes is for its setup.
        self.assertLessEqual(self.script.RETRY_SECONDS + len(ANSWERS) * self.script.REQUEST_SECONDS, 90)


if __name__ == '__main__':
    unittest.main()
