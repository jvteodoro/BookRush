#!/usr/bin/env python3
"""Early build/verify failures retain their cause without logging nonexistent containers."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class MetadataHarnessTest(unittest.TestCase):
    def fail_at(self, stage, code):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            docker = folder / 'docker'
            docker.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$HARNESS_CALLS"
if [[ "$1" == build && "$FAIL_STAGE" == build ]]; then exit "$FAIL_CODE"; fi
if [[ "$1" == run && "$*" == *'mvn -B verify'* ]]; then exit "$FAIL_CODE"; fi
if [[ "$1 $2" == 'container inspect' ]]; then exit 1; fi
if [[ "$1" == logs ]]; then echo 'unexpected missing-container logs' >&2; exit 1; fi
exit 0
''')
            docker.chmod(0o755)
            env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}',
                       HARNESS_CALLS=str(folder / 'calls'), FAIL_STAGE=stage, FAIL_CODE=str(code))
            result = subprocess.run(['bash', 'scripts/test-book-metadata-e2e.sh'], cwd=ROOT,
                                    env=env, capture_output=True, text=True)
            calls = (folder / 'calls').read_text().splitlines()
            self.assertEqual(result.returncode, code)
            self.assertIn('Book metadata E2E failed during:', result.stderr)
            self.assertIn('reader-state-service', result.stderr)
            self.assertNotIn('missing-container', result.stderr)
            self.assertFalse(any(call.startswith('logs ') for call in calls))
            self.assertTrue(any(call.startswith('rm -fv ') for call in calls))
            self.assertTrue(any(call.startswith('network rm ') for call in calls))
            self.assertTrue(any(call.startswith('image rm ') for call in calls))
            return result.stderr

    def test_build_failure_preserves_status_and_cleans_without_container_log_noise(self):
        self.assertIn('build test image', self.fail_at('build', 23))

    def test_maven_failure_preserves_status_and_cleans_without_container_log_noise(self):
        self.assertIn('Maven verify', self.fail_at('verify', 37))


if __name__ == '__main__':
    unittest.main()
