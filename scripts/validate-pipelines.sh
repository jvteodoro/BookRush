#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"
fail() { echo "pipeline validation: $*" >&2; exit 1; }

test -f Jenkinsfile || fail 'Jenkinsfile ausente'
test -f infrastructure/jenkins/bookrush.Jenkinsfile || fail 'cópia do Jenkinsfile ausente'
cmp -s Jenkinsfile infrastructure/jenkins/bookrush.Jenkinsfile || fail 'Jenkinsfiles principais divergem'
grep -Fq "booleanParam(name: 'RUN_INFRA_CONTRACTS'" Jenkinsfile || fail 'Jenkinsfile principal sem opção RUN_INFRA_CONTRACTS'
grep -Fq "BooleanParameterDefinition('RUN_INFRA_CONTRACTS'" infrastructure/jenkins/init.groovy.d/bookrush.groovy || fail 'bootstrap Jenkins sem definição persistente de RUN_INFRA_CONTRACTS'
grep -Fq "new BranchSpec('*/feature/premium-family')" infrastructure/jenkins/init.groovy.d/bookrush.groovy || fail 'bookrush-deploy não fixa a pipeline na branch autorizada da demonstração'
grep -Fq "ChoiceParameterDefinition('DEPLOY_ENVIRONMENT'" infrastructure/jenkins/init.groovy.d/bookrush.groovy || fail 'bootstrap Jenkins sem ambiente demo/produção'
grep -Fq "StringParameterDefinition('DEMO_ENV_CREDENTIAL_ID'" infrastructure/jenkins/init.groovy.d/bookrush.groovy || fail 'bootstrap Jenkins sem credencial demo'
grep -Fq 'deploy-demo.sh' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose sem fluxo demo'
test -f infrastructure/jenkins/deploy-demo.sh || fail 'deploy isolado demo ausente'
test -f scripts/test-premium-family-demo-smoke.sh || fail 'smoke demo ausente'
test -f scripts/test-premium-family-demo-browser.mjs || fail 'teste Chromium demo ausente'
grep -Fq 'KEYCLOAK_IMAGE' Jenkinsfile || fail 'pipeline sem build/versionamento do provider etário Keycloak'
if command -v python3 >/dev/null 2>&1; then
  python3 scripts/test-deploy-compose-images.py || fail 'contrato de imagens do deploy Compose inválido'
  python3 scripts/test-change-gate.py || fail 'regressões do change gate inválidas'
  python3 scripts/test-publishing-config.py || fail 'configuração da publicação inválida'
  python3 scripts/test-book-metadata-harness.py || fail 'diagnóstico/cleanup do E2E de metadados inválido'
  python3 scripts/test-storage-harness.py || fail 'diagnóstico/cleanup do E2E de storage inválido'
elif command -v docker >/dev/null 2>&1; then
  # O agente Jenkins tem Docker, mas não necessariamente Python. Envie apenas
  # os arquivos do teste por stdin: funciona também com daemon fora do agente,
  # sem depender de bind mounts ou instalar pacotes no host.
  tar -cf - scripts/test-deploy-compose-images.py infrastructure/jenkins/prepare-publishing-env.py infrastructure/jenkins/deploy-compose.sh infrastructure/jenkins/wait-storage-ready.sh infrastructure/jenkins/probe-reader-library.sh infrastructure/traefik/dynamic.yaml infrastructure/keycloak/request-client-token.py |
    docker run --rm -i --network none python:3.12-slim bash -lc '
      set -euo pipefail
      workspace=$(mktemp -d)
      tar -xf - -C "$workspace"
      cd "$workspace"
      python3 scripts/test-deploy-compose-images.py
    ' || fail 'contrato de imagens do deploy Compose inválido (Docker)'
else
  fail 'contrato de imagens exige Python 3 ou Docker'
fi
test -f infrastructure/jenkins/backstage.Jenkinsfile || fail 'pipeline dedicada do Backstage ausente'
test -f infrastructure/jenkins/microservice.Jenkinsfile || fail 'pipeline de microserviço ausente'
test -f infrastructure/jenkins/vertical.Jenkinsfile || fail 'pipeline de vertical ausente'
test -f infrastructure/jenkins/seaweedfs.Jenkinsfile || fail 'pipeline do SeaweedFS ausente'
test -f infrastructure/jenkins/admin-web.Jenkinsfile || fail 'pipeline do admin-web ausente'
test -f infrastructure/jenkins/observability.Jenkinsfile || fail 'pipeline de observabilidade ausente'
grep -Fq "scmFor('infrastructure/jenkins/admin-web.Jenkinsfile')" infrastructure/jenkins/init.groovy.d/bookrush.groovy || fail 'job Admin Web sem Script Path SCM válido'
grep -Fq 'https://grafana-bookrush.jteodoro.tec.br' admin-web/src/lib/config.ts || fail 'Admin Web sem URL Grafana pública segura por padrão'

for file in scripts/test-book-metadata-e2e.sh scripts/test-book-ratings-e2e.sh scripts/test-profile-search-e2e.sh scripts/test-deploy-compose-config.sh scripts/validate-change.sh scripts/validate-pipelines.sh scripts/test-portal.sh scripts/test-storage.sh scripts/test-keycloak-realms.sh scripts/test-keycloak-reconcile.sh scripts/test-keycloak-access-lifecycle.sh scripts/test-keycloak-user-management.sh scripts/test-microservice.sh scripts/test-reader-bff-e2e.sh scripts/test-vertical.sh scripts/vertical-services.sh scripts/deploy-compose-service.sh scripts/deploy-kubernetes-service.sh infrastructure/jenkins/deploy-compose.sh infrastructure/jenkins/deploy-seaweedfs.sh infrastructure/jenkins/deploy-observability.sh infrastructure/nginx/install-bookrush-grafana-vhost.sh infrastructure/bootstrap/start-environment.sh infrastructure/bootstrap/start-jenkins.sh; do
  test -f "$file" || fail "script referenciado não existe: $file"
  bash -n "$file" || fail "sintaxe inválida: $file"
done

for pipeline in Jenkinsfile infrastructure/jenkins/bookrush.Jenkinsfile infrastructure/jenkins/backstage.Jenkinsfile infrastructure/jenkins/microservice.Jenkinsfile infrastructure/jenkins/vertical.Jenkinsfile infrastructure/jenkins/seaweedfs.Jenkinsfile; do
  grep -Fq 'bash scripts/validate-change.sh --ci --offline' "$pipeline" || fail "$pipeline sem gate offline no agente"
  grep -Fq "timeout(time: 5, unit: 'MINUTES')" "$pipeline" || fail "$pipeline sem limite de tempo no gate"
  if grep 'validate-change.sh' "$pipeline" | grep -Eq 'docker run|apt-get|pip install'; then
    fail "$pipeline instala dependências ou encapsula o gate em container efêmero"
  fi
done
grep -Fq 'python3-yaml python3-jsonschema' infrastructure/jenkins/Dockerfile || fail 'imagem do agente sem dependências do gate analytics'

grep -Fq 'bash scripts/validate-change.sh --ci' Jenkinsfile || fail 'Jenkinsfile principal sem change gate'
grep -Fq 'bash scripts/test-portal.sh --validation-only' Jenkinsfile || fail 'pipeline principal exporta imagem Backstage durante validação'
grep -Fq 'bash scripts/validate-change.sh --ci' infrastructure/jenkins/backstage.Jenkinsfile || fail 'pipeline Backstage sem change gate'
grep -Fq 'bash scripts/test-portal.sh' infrastructure/jenkins/backstage.Jenkinsfile || fail 'pipeline Backstage sem validação do portal'
grep -Fq 'bash scripts/test-deploy-compose-config.sh' Jenkinsfile || fail 'pipeline principal sem teste do merge Compose'
grep -Fq 'bash scripts/test-profile-search-e2e.sh' Jenkinsfile || fail 'pipeline principal sem E2E de busca de pessoas'
grep -Fq 'scripts/test-storage.sh' Jenkinsfile || fail 'pipeline principal sem validação de storage'
grep -Fq 'bash scripts/test-keycloak-reconcile.sh' Jenkinsfile || fail 'pipeline principal sem validação de reconcile Keycloak'
grep -Fq 'bash scripts/test-keycloak-access-lifecycle.sh' Jenkinsfile || fail 'pipeline principal sem validação de ciclo de acesso Keycloak'
grep -Fq 'bash scripts/test-keycloak-user-management.sh' Jenkinsfile || fail 'pipeline principal sem validação de gerenciamento de usuários Keycloak'
grep -Fq 'bash scripts/test-admin-user-management-e2e.sh' Jenkinsfile || fail 'pipeline principal sem E2E do gerenciamento de usuários'
grep -Fq 'resolver 127.0.0.11' admin-web/nginx.conf || fail 'admin-web não resolve dinamicamente o admin-service durante deploy'
grep -Fq 'proxy_pass $admin_service;' admin-web/nginx.conf || fail 'admin-web sem proxy dinâmico para a API administrativa'
grep -Fq 'location /api/admin/' admin-web/nginx.conf || fail 'admin-web sem proxy para a facade reporting /api/admin'
grep -Fq 'admin-reporting-api:' infrastructure/traefik/dynamic.yaml || fail 'Traefik sem rota da facade reporting /api/admin'
grep -Fq 'admin-reporting-rate-limit:' infrastructure/traefik/dynamic.yaml || fail 'reporting sem rate limit no gateway'
grep -Fq 'ADMIN_SERVICE_IMAGE="${BACKEND_IMAGE/bookrush\/catalog-service/bookrush\/admin-service}"' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose sem fallback transitório da imagem admin-service'
grep -Fq 'ADMIN_WEB_IMAGE="${FRONTEND_IMAGE/bookrush\/frontend/bookrush\/admin-web}"' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose sem fallback transitório da imagem admin-web'
test -f infrastructure/keycloak/read-client-secret.py || fail 'resolvedor seguro do segredo admin-service ausente'
test -f infrastructure/keycloak/grant-admin-console-access.py || fail 'reconcile de acesso humano ao Admin Console ausente'
grep -Fq 'grant-admin-console-access.py' scripts/reconcile-keycloak-agent.sh || fail 'reconcile persistente não concede acesso ao usuário do Admin Console'
grep -Fq 'grant-admin-console-access.py' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não garante acesso humano ao Admin Console'
grep -Fq 'grant-user-management-roles.py' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não reconcilia roles do gerenciamento de usuários'
grep -Fq 'KEYCLOAK_ADMIN_BASE=http://keycloak:8080/admin/realms/bookrush' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não fixa o realm de produto do admin-service'
grep -Fq 'export KEYCLOAK_ADMIN_TOKEN_URI KEYCLOAK_ADMIN_BASE KEYCLOAK_ADMIN_CLIENT_ID' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não injeta o mesmo contrato Keycloak validado no admin-service'
grep -Fq 'if ! verify_admin_runtime_config; then' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não verifica a configuração efetiva do admin-service'
grep -Fq 'live_admin_client_secret="$(docker run' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não consulta o segredo reconciliado do admin-service'
grep -Fq 'KEYCLOAK_ADMIN_CLIENT_SECRET="${live_admin_client_secret:-$configured_admin_client_secret}"' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose não prioriza o segredo vigente do Keycloak'
grep -Fq 'if ! probe_user_management; then' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose sem smoke autenticado de gerenciamento de usuários'
grep -Fq "'http://admin-web/api/v1/admin/users?page=0&size=1'" infrastructure/jenkins/deploy-compose.sh || fail 'smoke de usuários não atravessa o proxy da revisão do admin-web'
grep -Fq 'if ! probe_catalog; then' infrastructure/jenkins/deploy-compose.sh || fail 'deploy Compose sem retry do smoke de catálogo'
grep -Fq 'scripts/test-microservice.sh' infrastructure/jenkins/microservice.Jenkinsfile || fail 'pipeline de microserviço sem executor'
grep -Fq 'scripts/test-vertical.sh' infrastructure/jenkins/vertical.Jenkinsfile || fail 'pipeline de vertical sem executor'
grep -Fq 'scripts/deploy-compose-service.sh' infrastructure/jenkins/microservice.Jenkinsfile || fail 'pipeline de microserviço sem deploy Compose'
grep -Fq 'scripts/deploy-kubernetes-service.sh' infrastructure/jenkins/microservice.Jenkinsfile || fail 'pipeline de microserviço sem deploy Kubernetes'
grep -Fq 'scripts/deploy-compose-service.sh' infrastructure/jenkins/vertical.Jenkinsfile || fail 'pipeline de vertical sem deploy Compose'
grep -Fq 'bash scripts/test-storage.sh' infrastructure/jenkins/seaweedfs.Jenkinsfile || fail 'pipeline SeaweedFS sem teste de storage'
grep -Fq 'deploy-seaweedfs.sh' infrastructure/jenkins/seaweedfs.Jenkinsfile || fail 'pipeline SeaweedFS sem deploy dedicado'
grep -Fq 'deploy-observability.sh' infrastructure/jenkins/observability.Jenkinsfile || fail 'pipeline observabilidade sem deploy dedicado'
grep -Fq 'docker build --target build' infrastructure/jenkins/admin-web.Jenkinsfile || fail 'pipeline admin-web sem build validado'
grep -Fq 'docker push "$ADMIN_WEB_IMAGE"' infrastructure/jenkins/admin-web.Jenkinsfile || fail 'pipeline admin-web sem publicação da imagem'
grep -Fq 'PUBLISH exige REGISTRY' infrastructure/jenkins/admin-web.Jenkinsfile || fail 'pipeline admin-web sem guarda de publicação'
grep -Fq 'bash scripts/test-book-ratings-e2e.sh' Jenkinsfile || fail 'pipeline principal sem E2E de avaliações'
grep -Fq 'bash scripts/test-book-metadata-e2e.sh' Jenkinsfile || fail 'pipeline principal sem E2E de categorias e livros vistos'

grep -Fq 'env.PUBLISHER_IMAGE =' Jenkinsfile || fail 'pipeline não versiona publisher-service'
grep -Fq 'scripts/test-publishing-e2e.sh' Jenkinsfile || fail 'pipeline não testa publicação ponta a ponta'
grep -Fq 'resolve_service_image PUBLISHER_IMAGE publisher-service' infrastructure/jenkins/deploy-compose.sh || fail 'deploy antigo não resolve a imagem publisher'
grep -Fq 'publisher-service:' infrastructure/jenkins/deploy-images.compose.yaml || fail 'publisher fora do override de imagens'

echo 'Pipeline contracts: OK'
