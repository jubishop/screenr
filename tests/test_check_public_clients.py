"""Check the live site's answers to Python's standard HTTP client, against a local stand-in for it."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import threading
import unittest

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
    def check(self, answers, refused_agent=None):
        """Run the check against a site with these answers, which refuses clients named refused_agent."""
        class Site(BaseHTTPRequestHandler):
            def do_GET(self):
                agent = self.headers.get('User-Agent', '')
                refused = refused_agent and agent.startswith(refused_agent)
                status, kind, body = REFUSED if refused else answers[self.path]
                self.send_response(status)
                self.send_header('Content-Type', kind)
                self.end_headers()
                self.wfile.write(body.encode())

            def log_message(self, *arguments):
                pass

        with ThreadingHTTPServer(('127.0.0.1', 0), Site) as site:
            threading.Thread(target=site.serve_forever, daemon=True).start()
            try:
                return subprocess.run([str(CHECK), f'http://127.0.0.1:{site.server_port}'], capture_output=True,
                                      text=True, timeout=HANG_SECONDS)
            finally:
                site.shutdown()

    def test_passes_when_every_answer_comes_from_screenr(self):
        result = self.check(ANSWERS)
        self.assertEqual((result.returncode, result.stderr), (0, ''))

    def test_fails_when_cloudflare_refuses_the_default_user_agent(self):
        result = self.check(ANSWERS, refused_agent='Python-urllib/')
        self.assertEqual(result.returncode, 1)
        for path in ANSWERS:
            with self.subTest(path=path):
                self.assertIn(f'{path} answered 403 text/plain; charset=UTF-8: error code: 1010\n', result.stderr)
        self.assertIn('Browser Integrity Check', result.stderr)

    def test_fails_when_the_api_answers_without_its_own_json(self):
        # A refusal at the edge can carry the status that the API would, but not its JSON.
        for answer in ((401, 'text/html', '<h1>Unauthorized</h1>'), (401, JSON, '[]'), (401, JSON, '{"error": ""}'),
                       (200, JSON, '{}')):
            with self.subTest(answer=answer):
                result = self.check({**ANSWERS, '/api/v1/me': answer})
                self.assertEqual(result.returncode, 1)
                self.assertIn(f'/api/v1/me answered {answer[0]} {answer[1]}: {answer[2]}\n', result.stderr)
                self.assertNotIn('/docs/recommendations', result.stderr)

    def test_fails_when_the_site_does_not_answer(self):
        result = subprocess.run([str(CHECK), 'http://127.0.0.1:1'], capture_output=True, text=True,
                                timeout=HANG_SECONDS)
        self.assertEqual(result.returncode, 1)
        self.assertIn('http://127.0.0.1:1/api/v1/me did not answer: ', result.stderr)


if __name__ == '__main__':
    unittest.main()
