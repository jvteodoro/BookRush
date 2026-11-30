#!/usr/bin/env python3
"""Storage CI failures remain actionable after resource cleanup."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class StorageHarnessTest(unittest.TestCase):
    def run_failure(self, phase, code):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            docker = folder / 'docker'
            docker.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$CALLS"
if [[ "$1" == compose ]]; then
  case " $* " in
    *' up '* ) [[ "$FAIL_PHASE" != start ]] || exit "$FAIL_CODE" ;;
    *' down '* ) echo 'fixture cleanup output'; exit 99 ;;
    *' ps '* )
      if [[ -f "$CALLS.curl" && "$(cat "$CALLS.curl")" == 3 ]]; then echo restored-container;
      else [[ "$FAIL_PHASE" == start ]] || echo fixture-container; fi ;;
    *' port '* ) echo '127.0.0.1:43210' ;;
  esac
  exit 0
fi
if [[ "$1" == inspect ]]; then
  if [[ "$*" == *'.Config.Image'* ]]; then echo fixture-image; else echo healthy; fi
  exit 0
fi
if [[ "$1" == wait ]]; then
  if [[ "$FAIL_PHASE" == maven ]]; then echo "$FAIL_CODE"; else echo 0; fi
  exit 0
fi
if [[ "$1" == logs ]]; then
  if [[ -f "$CALLS.curl" && "$(cat "$CALLS.curl")" == 3 && "${@: -1}" != restored-container ]]; then echo 'No such container: old storage' >&2; exit 1; fi
  echo 'fixture Maven output'; exit 0
fi
if [[ "$1" == cp ]]; then printf 'url = "http://localhost:43210/canary"\\n' > "$3"; exit 0; fi
if [[ "$1" == run && "$*" == *'--entrypoint curl'* ]]; then
  count=0; [[ ! -f "$CALLS.curl" ]] || count="$(cat "$CALLS.curl")"; count=$((count+1)); echo "$count" > "$CALLS.curl"
  if [[ "$FAIL_PHASE" == restore && "$count" -lt 3 ]]; then exit 0; fi
  exit "$FAIL_CODE"
fi
if [[ "$1" == exec && "$*" == *psql* ]]; then echo 1; exit 0; fi
exit 0
''')
            docker.chmod(0o755)
            env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}', CALLS=str(folder / 'calls'),
                       FAIL_PHASE=phase, FAIL_CODE=str(code), TMPDIR=str(folder))
            result = subprocess.run(['bash', 'scripts/test-storage.sh'], cwd=ROOT, env=env,
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, code)
            self.assertIn('fixture cleanup output', result.stdout)
            self.assertNotIn('No such container', result.stderr)
            final = result.stderr.strip().splitlines()[-1]
            self.assertIn('Storage E2E failed during:', final)
            self.assertIn(f'(exit {code})', final)
            self.assertIn('down --volumes --remove-orphans', (folder / 'calls').read_text())
            self.assertEqual(list(folder.glob('bookrush-storage-test.*')), [])
            return final

    def test_startup_failure_survives_cleanup_failure(self):
        self.assertIn('start disposable', self.run_failure('start', 23))

    def test_maven_failure_survives_cleanup_failure(self):
        self.assertIn('catalog Maven', self.run_failure('maven', 37))

    def test_external_get_failure_is_identified_after_cleanup(self):
        self.assertIn('external presigned GET', self.run_failure('curl', 22))

    def test_restore_get_failure_reports_the_new_container_and_original_status(self):
        self.assertIn('presigned GET after physical restore', self.run_failure('restore', 22))


if __name__ == '__main__':
    unittest.main()
