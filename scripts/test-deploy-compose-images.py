#!/usr/bin/env python3
"""Exercise deploy image preparation without Docker, credentials or a deployment."""
import os
import contextlib
import io
import runpy
import urllib.error
import urllib.parse
from unittest.mock import patch
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / 'infrastructure/jenkins/deploy-compose.sh'
SERVICES = {
    'BEHAVIOR_IMAGE': 'behavior-service',
    'RECOMMENDATION_IMAGE': 'recommendation-service',
    'READER_BFF_IMAGE': 'reader-bff-service',
    'READER_STATE_IMAGE': 'reader-state-service',
    'READER_PROFILE_IMAGE': 'reader-profile-service',
    'SOCIAL_IMAGE': 'social-service',
    'PUBLISHER_IMAGE': 'publisher-service',
}


class DeployImagesTest(unittest.TestCase):
    def prepare(self, explicit=False, cached=False, backend=None, fail_build=False, gpu=False, missing_image=""):
        with tempfile.TemporaryDirectory(prefix='bookrush-image-contract-') as directory:
            folder = Path(directory)
            docker = folder / 'docker'
            docker.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$CALL_LOG"
if [[ "$1" == ps ]]; then echo storage-fixture; exit 0; fi
if [[ "$1 $2" == 'inspect --format' ]]; then
  if [[ "$3" == *'.State.Status'* ]]; then echo 'running|healthy'; else echo healthy; fi
  exit 0
fi
if [[ "$1 $2" == 'image inspect' ]]; then
  [[ -z "$MISSING_IMAGE" || "$3" != "$MISSING_IMAGE" ]] || exit 1
  if [[ "$CACHED" == true || "$3" == test/* || "$3" == custom/* || "$3" == */catalog-service:* || "$3" == */frontend:* || "$3" == */book-analytics-service:* ]]; then exit 0; fi
  grep -Fxq -- "$3" "$CALL_LOG.built" 2>/dev/null
  exit
fi
if [[ "$1" == build ]]; then
  [[ "$FAIL_BUILD" != true ]] || exit 1
  while (($#)); do
    if [[ "$1" == -t ]]; then printf '%s\\n' "$2" >> "$CALL_LOG.built"; break; fi
    shift
  done
  exit 0
fi
if [[ "$1" == compose ]]; then exit 0; fi
exit 99
''')
            docker.chmod(0o755)
            awk = folder / 'awk'
            awk.write_text('#!/bin/bash\necho https://storage.example.test\n')
            awk.chmod(0o755)
            # Stop before reading previous containers or accessing Keycloak.
            preparation = SCRIPT.read_text().split('\nold_backend=', 1)[0]
            preparation = preparation.replace(
                'script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
                'script_dir="$TEST_SCRIPT_DIR"')
            protected = folder / 'fixture.env'
            protected.write_text('PUBLISHER_INGESTION_CALLBACK_TOKEN=fixture-internal-token\n')
            preparation = preparation.replace('/run/bookrush.env', str(protected))
            runner = folder / 'prepare.sh'
            runner.write_text(preparation + '\nenv | sort | sed -n \'/^[A-Z_]*_IMAGE=/p\'\n')
            env = {key: value for key, value in os.environ.items()
                   if not key.endswith('_IMAGE')}
            env.update(PATH=f'{folder}:{env["PATH"]}', CALL_LOG=str(folder / 'calls'),
                       TEST_SCRIPT_DIR=str(SCRIPT.parent), CACHED=str(cached).lower(),
                       FAIL_BUILD=str(fail_build).lower(), ANALYTICS_GPU=str(gpu).lower(),
                       MISSING_IMAGE=missing_image,
                       BACKEND_IMAGE=backend or 'registry.example:5000/team/bookrush/catalog-service:42-abcdef0',
                       FRONTEND_IMAGE='registry.example:5000/team/bookrush/frontend:42-abcdef0',
                       FAMILY_IMAGE='test/family:42', SUBSCRIPTION_IMAGE='test/subscription:42',
                       BOOK_CONTENT_IMAGE='test/content:42',
                       KEYCLOAK_IMAGE='test/keycloak:42', INGESTION_IMAGE='test/ingestion:42', ANALYTICS_IMAGE='registry.example:5000/team/bookrush/book-analytics-service:42-abcdef0',
                       ADMIN_SERVICE_IMAGE='test/admin:42', ADMIN_WEB_IMAGE='test/admin-web:42')
            if explicit:
                env['ANALYTICS_RUNTIME_IMAGE'] = 'custom/runtime:selected'
                env.update({key: f'custom/{service}:selected' for key, service in SERVICES.items()})
            result = subprocess.run(['bash', str(runner)], env=env, text=True, capture_output=True)
            calls = (folder / 'calls').read_text() if (folder / 'calls').exists() else ''
            return result, calls

    def test_old_pipeline_builds_missing_images_from_selected_checkout(self):
        result, calls = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        for variable, service in SERVICES.items():
            image = f'registry.example:5000/team/bookrush/{service}:42-abcdef0'
            self.assertIn(f'{variable}={image}', result.stdout)
            self.assertIn(f'build -t {image} -f {ROOT}/services/{service}/Dockerfile {ROOT}', calls)
        self.assertEqual(calls.count('build -t'), 8)

    def test_runtime_cpu_is_built_before_compose_validation(self):
        result, calls = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = f'build -t registry.example:5000/team/bookrush/book-analytics-runtime:42-abcdef0 {ROOT}/services/book-analytics-runtime'
        self.assertIn(expected, calls)
        self.assertLess(calls.index(expected), calls.index('compose '))
        self.assertNotIn('--build-arg', calls)

    def test_runtime_gpu_uses_cuda_requirements(self):
        result, calls = self.prepare(gpu=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('build --build-arg ANALYTICS_RUNTIME_REQUIREMENTS=requirements.cuda.txt -t ', calls)

    def test_missing_explicit_image_stops_before_compose(self):
        images = ['custom/runtime:selected', 'test/ingestion:42',
                  'registry.example:5000/team/bookrush/catalog-service:42-abcdef0',
                  'registry.example:5000/team/bookrush/frontend:42-abcdef0']
        images.extend(f'custom/{service}:selected' for service in SERVICES.values())
        for image in images:
            with self.subTest(image=image):
                result, calls = self.prepare(explicit=True, missing_image=image)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Imagem de deploy ausente no daemon:', result.stderr)
                self.assertNotIn('compose ', calls)
                self.assertNotIn('build ', calls)

    def test_explicit_images_are_preserved_without_builds(self):
        result, calls = self.prepare(explicit=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('build -t', calls)
        for variable, service in SERVICES.items():
            self.assertIn(f'{variable}=custom/{service}:selected', result.stdout)

    def test_existing_derived_images_are_reused(self):
        result, calls = self.prepare(cached=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls.count('image inspect registry.example'), 19)
        self.assertNotIn('build -t', calls)

    def test_unrecognized_backend_fails_before_docker(self):
        result, calls = self.prepare(backend='custom/catalog:42')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Não foi possível derivar RECOMMENDATION_IMAGE', result.stderr)
        self.assertEqual(calls, '')

    def test_build_failure_stops_preparation(self):
        result, calls = self.prepare(fail_build=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls.count('build -t'), 1)



class ClientTokenTest(unittest.TestCase):
    def request(self, response=None, error=None):
        output, errors = io.StringIO(), io.StringIO()
        env = {'KEYCLOAK_URL': 'http://keycloak:8080',
               'KEYCLOAK_REALM': 'bookrush-platform',
               'KEYCLOAK_CLIENT_ID': 'bookrush-ingestion-admin',
               'KEYCLOAK_CLIENT_SECRET': 'fixture+secret&=value'}
        with patch.dict(os.environ, env), patch('urllib.request.urlopen') as urlopen:
            if error:
                urlopen.side_effect = error
            else:
                urlopen.return_value.__enter__.return_value = io.BytesIO(response)
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                with self.assertRaises(SystemExit) as stopped:
                    runpy.run_path(str(ROOT / 'infrastructure/keycloak/request-client-token.py'), run_name='__main__')
            request = urlopen.call_args.args[0]
        self.assertNotIn(env['KEYCLOAK_CLIENT_SECRET'], errors.getvalue())
        self.assertNotIn('fixture-token', errors.getvalue())
        return stopped.exception.code, output.getvalue(), errors.getvalue(), request

    def test_token_request_and_form_encoding(self):
        code, output, errors, request = self.request(b'{"access_token":"fixture-token"}')
        self.assertEqual(code, 0)
        self.assertEqual(output, 'fixture-token\n')
        self.assertEqual(errors, '')
        self.assertEqual(request.full_url, 'http://keycloak:8080/realms/bookrush-platform/protocol/openid-connect/token')
        self.assertEqual(urllib.parse.parse_qs(request.data.decode()), {
            'grant_type': ['client_credentials'], 'client_id': ['bookrush-ingestion-admin'],
            'client_secret': ['fixture+secret&=value']})

    def test_http_rejection_is_reported_without_body(self):
        error = urllib.error.HTTPError('http://keycloak/token', 401, 'fixture-token', {}, io.BytesIO(b'fixture+secret&=value'))
        code, output, errors, _ = self.request(error=error)
        self.assertEqual(code, 1)
        self.assertEqual(output, '')
        self.assertIn('HTTP 401', errors)

    def test_connection_failure_is_reported(self):
        code, output, errors, _ = self.request(error=urllib.error.URLError('fixture-token'))
        self.assertEqual(code, 1)
        self.assertEqual(output, '')
        self.assertIn('falha de conexão', errors)

    def test_invalid_payloads_fail_without_token(self):
        for payload in (b'not-json', b'{}', b'[]', b'{"access_token":123}', b'{"access_token":""}'):
            with self.subTest(payload=payload):
                code, output, errors, _ = self.request(payload)
                self.assertEqual(code, 1)
                self.assertEqual(output, '')
                self.assertTrue(errors)

class StorageReadinessTest(unittest.TestCase):
    def check(self, states='running|healthy', containers='renamed-storage-id', diagnostic_failure=False, recover=False, start_failure=False):
        with tempfile.TemporaryDirectory(prefix='bookrush-storage-preflight-') as directory:
            folder = Path(directory)
            docker = folder / 'docker'
            docker.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$CALL_LOG"
if [[ "$1" == ps ]]; then printf "%s" "$CONTAINERS"; exit 0; fi
if [[ "$1" == start ]]; then [[ "$START_FAILURE" != true ]]; exit; fi
if [[ "$1" == logs ]]; then
  [[ "$DIAGNOSTIC_FAILURE" != true ]] || exit 124
  echo 'fatal: no space left on device'
  echo 'password=fixture-sensitive-value'
  echo 'Authorization: Bearer fixture-sensitive-value'
  echo 'url=https://user:fixture-sensitive-value@storage.example'
  exit 0
fi
if [[ "$1 $2" == 'system df' ]]; then echo 'Images usage fixture'; exit 0; fi
if [[ "$3" == storage=* ]]; then echo 'storage=fixture oom=false error=fixture-start-error'; exit 0; fi
if [[ "$3" == *'.State.Health.Log'* ]]; then echo 'exit=1 output=connection refused'; exit 0; fi
count=0; [[ ! -f "$COUNTER" ]] || read -r count < "$COUNTER"
IFS=";" read -ra states <<< "$HEALTH_STATES"
index=$count; ((index < ${#states[@]})) || index=$((${#states[@]}-1))
printf "%s" "${states[$index]}"
printf "%s\\n" "$((count+1))" > "$COUNTER"
''')
            docker.chmod(0o755)
            sleep = folder / 'sleep'; sleep.write_text('#!/bin/bash\nexit 0\n'); sleep.chmod(0o755)
            env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}', CONTAINERS=containers,
                       HEALTH_STATES=states, COUNTER=str(folder / 'counter'), CALL_LOG=str(folder / 'calls'),
                       DIAGNOSTIC_FAILURE=str(diagnostic_failure).lower(), START_FAILURE=str(start_failure).lower())
            result = subprocess.run(['bash', str(ROOT / 'infrastructure/jenkins/wait-storage-ready.sh'), '6', 'bookrush', str(recover).lower()],
                                    env=env, text=True, capture_output=True)
            result.calls = (folder / 'calls').read_text().splitlines()
            return result

    def test_recognizes_renamed_healthy_storage_by_compose_identity(self):
        self.assertEqual(self.check().returncode, 0)

    def test_waits_for_starting_or_transient_unhealthy_storage_to_recover(self):
        for states in ('running|starting;running|healthy', 'running|unhealthy;running|healthy'):
            result = self.check(states)
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_persistent_failure_is_not_bypassed(self):
        for states in ('running|unhealthy', 'running|starting', 'exited|unhealthy', 'running|missing'):
            result = self.check(states)
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertIn('deploy bloqueado sem alterar volumes', result.stderr)

    def test_missing_or_ambiguous_storage_is_actionable(self):
        for containers in ('', 'storage-one\nstorage-two'):
            result = self.check(containers=containers)
            self.assertEqual(result.returncode, 1)
            self.assertIn('esperado exatamente um', result.stderr)

    def test_failure_reports_diagnostics_without_credentials_or_mutations(self):
        result = self.check('exited|starting')
        self.assertEqual(result.returncode, 1)
        for detail in ('oom=false', 'fixture-start-error', 'connection refused',
                       'no space left on device', 'Images usage fixture', 'pode diferir do host Docker'):
            self.assertIn(detail, result.stderr)
        self.assertNotIn('fixture-sensitive-value', result.stderr)
        self.assertIn('linha omitida', result.stderr)
        self.assertTrue(all(call.startswith(('ps ', 'inspect ', 'logs ', 'system df')) for call in result.calls))

    def test_diagnostic_failure_keeps_deploy_blocked_and_continues_reporting(self):
        result = self.check('exited|starting', diagnostic_failure=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn('Images usage fixture', result.stderr)
        self.assertIn('deploy bloqueado sem alterar volumes', result.stderr)

    def test_deploy_recovers_existing_stopped_container_once(self):
        result = self.check('exited|starting;running|starting;running|healthy', recover=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.calls.count('start renamed-storage-id'), 1)
        self.assertTrue(all(call.startswith(('ps ', 'inspect ', 'start ')) for call in result.calls))

    def test_recovery_failure_and_repeated_exit_remain_blocked(self):
        for states, start_failure in [('exited|starting', False), ('exited|starting', True),
                                      ('exited|starting;running|unhealthy', False)]:
            with self.subTest(states=states, start_failure=start_failure):
                result = self.check(states, recover=True, start_failure=start_failure)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertEqual(result.calls.count('start renamed-storage-id'), 1)
                self.assertIn('deploy bloqueado sem alterar volumes', result.stderr)

    def test_recovery_does_not_restart_running_or_invalid_storage(self):
        for states in ('running|healthy', 'running|unhealthy', 'exited|missing', 'dead|unhealthy'):
            result = self.check(states, recover=True)
            self.assertFalse(any(call.startswith('start ') for call in result.calls))



class GatewayRoutesTest(unittest.TestCase):
    def test_library_probe_rejects_cors_and_dependency_failures_without_mutating_books(self):
        with tempfile.TemporaryDirectory(prefix='bookrush-library-probe-') as directory:
            folder = Path(directory)
            docker = folder / 'docker'
            docker.write_text('#!/bin/bash\nprintf "%s\\n" "$*" >> "$CALL_LOG"\nprintf "%s" "$HTTP_STATUS"\n')
            docker.chmod(0o755)
            sleep = folder / 'sleep'
            sleep.write_text('#!/bin/bash\nexit 0\n')
            sleep.chmod(0o755)
            for status, expected_status, requests in [('200', 0, 3), ('403', 1, 1), ('502', 1, 12)]:
                with self.subTest(status=status):
                    log = folder / ('calls-' + status)
                    env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}',
                               CALL_LOG=str(log), HTTP_STATUS=status)
                    result = subprocess.run(['bash', str(ROOT / 'infrastructure/jenkins/probe-reader-library.sh'),
                                             'fixture-network'], env=env, text=True, capture_output=True)
                    self.assertEqual(result.returncode, expected_status, result.stderr)
                    calls = log.read_text().splitlines()
                    self.assertEqual(len(calls), requests)
                    self.assertTrue(all('-X OPTIONS ' in call for call in calls))
                    if status == '200':
                        for method in ('GET', 'PUT', 'DELETE'):
                            self.assertTrue(any('Access-Control-Request-Method: ' + method in call for call in calls))

    def test_gateway_file_must_match_the_selected_revision(self):
        function = SCRIPT.read_text().split('verify_gateway_routes() {', 1)[1].split('\n}\n', 1)[0]
        with tempfile.TemporaryDirectory(prefix='bookrush-gateway-contract-') as directory:
            folder = Path(directory)
            docker = folder / 'docker'
            docker.write_text('#!/bin/bash\nprintf "%s" "$ACTUAL_ROUTES"\n')
            docker.chmod(0o755)
            for actual, expected_status in [('selected revision', 0), ('stale host routes', 1)]:
                with self.subTest(actual=actual):
                    env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}',
                               ACTUAL_ROUTES=actual, BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG='selected revision')
                    result = subprocess.run(['bash', '-c', 'verify_gateway_routes() {' + function + '\n}\nverify_gateway_routes'],
                                            env=env, text=True, capture_output=True)
                    self.assertEqual(result.returncode, expected_status, result.stderr)

    def test_rollback_restores_previous_routes_before_recreating_services(self):
        function = SCRIPT.read_text().split('rollback() {', 1)[1].split('\n}\n', 1)[0]
        with tempfile.TemporaryDirectory(prefix='bookrush-gateway-rollback-') as directory:
            folder = Path(directory)
            compose = folder / 'compose'
            compose.write_text('#!/bin/bash\nprintf "%s" "$BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG" > "$OUTPUT_ROUTES"\n')
            compose.chmod(0o755)
            old_routes = 'http:\n  routers:\n    previous: {}'
            env = dict(os.environ, BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG='new routes',
                       old_gateway_config=old_routes, TEST_COMPOSE=str(compose), OUTPUT_ROUTES=str(folder / 'routes'))
            for service in ('backend', 'frontend', 'ingestion', 'analytics', 'analytics_runtime', 'behavior',
                            'recommendation', 'reader_bff', 'reader_state', 'reader_profile', 'social', 'admin_service', 'admin_web'):
                env['old_' + service] = 'fixture/' + service + ':previous'
            result = subprocess.run(['bash', '-c', 'compose=("$TEST_COMPOSE"); compose_services=(reverse-proxy frontend);\n'
                                     + 'rollback() {' + function + '\n}\nrollback'], env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((folder / 'routes').read_text(), old_routes)


if __name__ == '__main__':
    unittest.main()
