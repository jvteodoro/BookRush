#!/usr/bin/env bash
set -Eeuo pipefail
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "${DEPLOY_ENVIRONMENT:-production}" == demo ]]; then
  exec bash "${script_dir}/deploy-demo.sh"
fi
[[ "${DEPLOY_ENVIRONMENT:-production}" == production ]] || {
  echo 'DEPLOY_ENVIRONMENT deve ser demo ou production.' >&2
  exit 2
}
: "${BACKEND_IMAGE:?Imagem backend ausente}"
: "${FRONTEND_IMAGE:?Imagem frontend ausente}"
: "${INGESTION_IMAGE:?Imagem ingestion ausente}"
: "${ANALYTICS_IMAGE:?Imagem analytics ausente}"
# The protected host env may still carry the historical OFF value. The test
# phase default must be explicit in the deploy process when Jenkins does not
# provide the optional parameter; OFF remains an intentional override.
export FEED_PERSONALIZED_MODE="${FEED_PERSONALIZED_MODE:-ON}"
mode_env_file="$(mktemp /tmp/bookrush-deploy-mode.XXXXXX)"
trap 'rm -f "$mode_env_file"' EXIT
printf 'FEED_PERSONALIZED_MODE=%s\n' "$FEED_PERSONALIZED_MODE" > "$mode_env_file"
repo_dir="$(cd "${script_dir}/../.." && pwd)"
# Pass versioned routes through the container configuration. A workspace bind
# mount would resolve on the Docker host and could point at another checkout.
BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG="$(python3 "${repo_dir}/scripts/render-traefik-config.py" "${repo_dir}/infrastructure/traefik/dynamic.yaml")"
export BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG

# Uma definição antiga do job pode não conhecer os serviços adicionados pela
# branch selecionada. Preserve registry/tag e construa a revisão do checkout,
# sem recorrer a imagens :local antigas do host.
compatibility_services=()
if [[ -z "${ANALYTICS_RUNTIME_IMAGE:-}" ]]; then
  ANALYTICS_RUNTIME_IMAGE="${ANALYTICS_IMAGE/book-analytics-service/book-analytics-runtime}"
  [[ "$ANALYTICS_RUNTIME_IMAGE" != "$ANALYTICS_IMAGE" ]] || {
    echo 'Não foi possível derivar ANALYTICS_RUNTIME_IMAGE de ANALYTICS_IMAGE.' >&2
    exit 1
  }
  export ANALYTICS_RUNTIME_IMAGE
  compatibility_services+=("book-analytics-runtime|$ANALYTICS_RUNTIME_IMAGE")
fi
resolve_service_image() {
  local variable="$1" service="$2" image
  [[ -z "${!variable:-}" ]] || return 0
  [[ "$BACKEND_IMAGE" == */bookrush/catalog-service:* ]] || {
    echo "Não foi possível derivar $variable de BACKEND_IMAGE." >&2
    exit 1
  }
  image="${BACKEND_IMAGE%/bookrush/catalog-service:*}/bookrush/$service:${BACKEND_IMAGE##*:}"
  export "$variable=$image"
  compatibility_services+=("$service|$image")
}
resolve_service_image RECOMMENDATION_IMAGE recommendation-service
resolve_service_image BEHAVIOR_IMAGE behavior-service
resolve_service_image READER_BFF_IMAGE reader-bff-service
resolve_service_image READER_STATE_IMAGE reader-state-service
resolve_service_image READER_PROFILE_IMAGE reader-profile-service
resolve_service_image SOCIAL_IMAGE social-service
resolve_service_image PUBLISHER_IMAGE publisher-service

# O job parametrizado pode carregar o Jenkinsfile da main antes de fazer
# checkout de uma feature. Durante a transição para uma pipeline que publica as
# imagens administrativas, derive os nomes e construa apenas o que estiver
# ausente no daemon usado pelo deploy.
if [[ -z "${ADMIN_SERVICE_IMAGE:-}" ]]; then
  ADMIN_SERVICE_IMAGE="${BACKEND_IMAGE/bookrush\/catalog-service/bookrush\/admin-service}"
  [[ "$ADMIN_SERVICE_IMAGE" != "$BACKEND_IMAGE" ]] || { echo 'Não foi possível derivar ADMIN_SERVICE_IMAGE de BACKEND_IMAGE.' >&2; exit 1; }
  export ADMIN_SERVICE_IMAGE
fi
if [[ -z "${ADMIN_WEB_IMAGE:-}" ]]; then
  ADMIN_WEB_IMAGE="${FRONTEND_IMAGE/bookrush\/frontend/bookrush\/admin-web}"
  [[ "$ADMIN_WEB_IMAGE" != "$FRONTEND_IMAGE" ]] || { echo 'Não foi possível derivar ADMIN_WEB_IMAGE de FRONTEND_IMAGE.' >&2; exit 1; }
  export ADMIN_WEB_IMAGE
fi
: "${ADMIN_SERVICE_IMAGE:?Imagem admin-service ausente}"
: "${ADMIN_WEB_IMAGE:?Imagem admin-web ausente}"
: "${BEHAVIOR_IMAGE:?Imagem behavior ausente}"
compose=(docker compose --project-name bookrush -f "$repo_dir/infrastructure/compose.yaml" -f "${script_dir}/deploy-images.compose.yaml" --env-file /run/bookrush.env --env-file "$mode_env_file" --profile auth)
if [[ "${ANALYTICS_GPU:-false}" == "true" ]]; then
  compose+=( -f "${script_dir}/../compose.analytics-gpu.yaml" )
  export ANALYTICS_NLI_ENABLED=true
  export ANALYTICS_NLI_BATCH_SIZE="${ANALYTICS_NLI_BATCH_SIZE:-8}"
  export ANALYTICS_EMBEDDINGS_BATCH_SIZE="${ANALYTICS_EMBEDDINGS_BATCH_SIZE:-4}"
fi
storage_public_endpoint="$(awk -F= '$1 == "STORAGE_PUBLIC_ENDPOINT" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
if [[ -z "$storage_public_endpoint" || "$storage_public_endpoint" =~ ^https?://(localhost|127\.0\.0\.1)(:|/|$) || "$storage_public_endpoint" != https://* ]]; then
  echo 'STORAGE_PUBLIC_ENDPOINT deve ser uma URL HTTPS pública do endpoint S3; localhost não pode ser usado em produção.' >&2
  exit 1
fi
bash "${script_dir}/wait-storage-ready.sh" 180 bookrush true
for entry in "${compatibility_services[@]}"; do
  service="${entry%%|*}"
  image="${entry#*|}"
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    echo "Imagem $image ausente; construindo compatibilidade do $service." >&2
    if [[ "$service" == book-analytics-runtime ]]; then
      runtime_build_args=()
      if [[ "${ANALYTICS_GPU:-false}" == true ]]; then
        runtime_build_args+=(--build-arg ANALYTICS_RUNTIME_REQUIREMENTS=requirements.cuda.txt)
      fi
      docker build "${runtime_build_args[@]}" -t "$image" "$repo_dir/services/$service"
    else
      docker build -t "$image" -f "$repo_dir/services/$service/Dockerfile" "$repo_dir"
    fi
  fi
done
if ! docker image inspect "$ADMIN_SERVICE_IMAGE" >/dev/null 2>&1; then
  echo "Imagem $ADMIN_SERVICE_IMAGE ausente; construindo compatibilidade do admin-service." >&2
  docker build -t "$ADMIN_SERVICE_IMAGE" -f "$repo_dir/services/admin-service/Dockerfile" "$repo_dir"
fi
if ! docker image inspect "$ADMIN_WEB_IMAGE" >/dev/null 2>&1; then
  echo "Imagem $ADMIN_WEB_IMAGE ausente; construindo compatibilidade do admin-web." >&2
  docker build -t "$ADMIN_WEB_IMAGE" -f "$repo_dir/admin-web/Dockerfile" "$repo_dir"
fi
# Não inicie uma recriação parcial se a pipeline não entregou todas as imagens.
# Este preflight também detecta builds feitos em um daemon diferente do deploy.
missing_images=false
for variable in FAMILY_IMAGE SUBSCRIPTION_IMAGE PUBLISHER_IMAGE BOOK_CONTENT_IMAGE KEYCLOAK_IMAGE BACKEND_IMAGE FRONTEND_IMAGE INGESTION_IMAGE ANALYTICS_IMAGE ANALYTICS_RUNTIME_IMAGE BEHAVIOR_IMAGE RECOMMENDATION_IMAGE READER_BFF_IMAGE READER_STATE_IMAGE READER_PROFILE_IMAGE SOCIAL_IMAGE ADMIN_SERVICE_IMAGE ADMIN_WEB_IMAGE; do
  if ! docker image inspect "${!variable:-}" >/dev/null 2>&1; then
    echo "Imagem de deploy ausente no daemon: $variable=${!variable:-ausente}. Verifique a etapa Imagens e o daemon Docker do agente." >&2
    missing_images=true
  fi
done
if $missing_images; then exit 1; fi
python3 "$script_dir/prepare-publishing-env.py" /run/bookrush.env "$mode_env_file"
"${compose[@]}" config --quiet
old_backend="$(docker inspect --format '{{.Config.Image}}' bookrush-catalog-service-1 2>/dev/null || true)"
old_frontend="$(docker inspect --format '{{.Config.Image}}' bookrush-frontend-1 2>/dev/null || true)"
old_ingestion="$(docker inspect --format '{{.Config.Image}}' bookrush-book-ingestion-service-1 2>/dev/null || true)"
old_analytics="$(docker inspect --format '{{.Config.Image}}' bookrush-book-analytics-service-1 2>/dev/null || true)"
old_analytics_runtime="$(docker inspect --format '{{.Config.Image}}' bookrush-book-analytics-runtime-1 2>/dev/null || true)"
old_recommendation="$(docker inspect --format '{{.Config.Image}}' bookrush-recommendation-service-1 2>/dev/null || true)"
old_behavior="$(docker inspect --format '{{.Config.Image}}' bookrush-behavior-service-1 2>/dev/null || true)"
old_reader_bff="$(docker inspect --format '{{.Config.Image}}' bookrush-reader-bff-service-1 2>/dev/null || true)"
old_reader_state="$(docker inspect --format '{{.Config.Image}}' bookrush-reader-state-service-1 2>/dev/null || true)"
old_reader_profile="$(docker inspect --format '{{.Config.Image}}' bookrush-reader-profile-service-1 2>/dev/null || true)"
old_social="$(docker inspect --format '{{.Config.Image}}' bookrush-social-service-1 2>/dev/null || true)"
old_admin_service="$(docker inspect --format '{{.Config.Image}}' bookrush-admin-service-1 2>/dev/null || true)"
old_admin_web="$(docker inspect --format '{{.Config.Image}}' bookrush-admin-web-1 2>/dev/null || true)"
old_publisher="$(docker inspect --format '{{.Config.Image}}' bookrush-publisher-service-1 2>/dev/null || true)"
old_gateway_config="$(docker exec bookrush-reverse-proxy-1 sh -ec '
  if [ -s /tmp/bookrush-traefik-dynamic.yaml ]; then
    cat /tmp/bookrush-traefik-dynamic.yaml
  else
    cat /etc/traefik/dynamic.yaml
  fi
' 2>/dev/null || true)"
keycloak_state="$(docker inspect --format '{{.State.Status}}' bookrush-keycloak-1 2>/dev/null || true)"
diagnose() {
  docker logs --tail=70 bookrush-reverse-proxy-1 >&2 || true
  for service in bookrush-keycloak-1 bookrush-catalog-service-1 bookrush-book-ingestion-service-1 bookrush-book-analytics-service-1 bookrush-book-analytics-runtime-1 bookrush-behavior-service-1 bookrush-recommendation-service-1 bookrush-reader-bff-service-1 bookrush-reader-state-service-1 bookrush-reader-profile-service-1 bookrush-social-service-1 bookrush-admin-service-1 bookrush-admin-web-1 bookrush-publisher-service-1 bookrush-frontend-1; do
    echo "--- diagnóstico $service ---" >&2
    docker inspect --format 'state={{.State.Status}} exitCode={{.State.ExitCode}} error={{.State.Error}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}} image={{.Config.Image}}' "$service" >&2 || true
    if [[ "$service" == bookrush-admin-service-1 ]]; then
      # User-management failures can emit one Spring stack trace per probe.
      # Keep enough context to include the exception header and its root cause.
      docker logs --since=15m --tail=1200 --timestamps "$service" >&2 || true
    else
      docker logs --tail=120 --timestamps "$service" >&2 || true
    fi
  done
}
premium_services=(book-content-service publisher-service subscription-service family-service)
declare -A previous_premium_images=()
rollback_services=(reverse-proxy catalog-service book-ingestion-service book-analytics-runtime book-analytics-service behavior-service recommendation-service reader-bff-service reader-state-service reader-profile-service social-service admin-service admin-web frontend)
for service in "${premium_services[@]}"; do
  image="$(docker inspect --format '{{.Config.Image}}' "bookrush-$service-1" 2>/dev/null || true)"
  if [[ -n "$image" ]]; then
    previous_premium_images["$service"]="$image"
    rollback_services+=("$service")
  fi
done
compose_services=(subscription-service family-service publisher-service reverse-proxy catalog-service book-ingestion-service book-content-service book-analytics-runtime book-analytics-service behavior-service recommendation-service reader-bff-service reader-state-service reader-profile-service social-service admin-service admin-web frontend)
report_release_events() {
  local event_type="$1" status="$2" use_previous="${3:-false}"
  [[ -n "${JENKINS_RELEASE_REPORTING_CLIENT_SECRET:-}" ]] || return 0
  local entry service variable previous_variable image_ref digest duration_ms=''
  if [[ "$status" != STARTED && -n "${deploy_started_at_ms:-}" ]]; then
    duration_ms=$(( $(date +%s%3N) - deploy_started_at_ms ))
    (( duration_ms >= 0 )) || duration_ms=0
  fi
  local -a managed_images=(
    'publisher-service|PUBLISHER_IMAGE|old_publisher'
    'catalog-service|BACKEND_IMAGE|old_backend'
    'frontend|FRONTEND_IMAGE|old_frontend'
    'book-ingestion-service|INGESTION_IMAGE|old_ingestion'
    'book-analytics-service|ANALYTICS_IMAGE|old_analytics'
    'book-analytics-runtime|ANALYTICS_RUNTIME_IMAGE|old_analytics_runtime'
    'behavior-service|BEHAVIOR_IMAGE|old_behavior'
    'recommendation-service|RECOMMENDATION_IMAGE|old_recommendation'
    'reader-bff-service|READER_BFF_IMAGE|old_reader_bff'
    'reader-state-service|READER_STATE_IMAGE|old_reader_state'
    'reader-profile-service|READER_PROFILE_IMAGE|old_reader_profile'
    'social-service|SOCIAL_IMAGE|old_social'
    'admin-service|ADMIN_SERVICE_IMAGE|old_admin_service'
    'admin-web|ADMIN_WEB_IMAGE|old_admin_web'
  )
  for entry in "${managed_images[@]}"; do
    IFS='|' read -r service variable previous_variable <<< "$entry"
    if [[ "$use_previous" == true ]]; then
      image_ref="${!previous_variable:-}"
    else
      image_ref="${!variable:-}"
    fi
    [[ -n "$image_ref" ]] || continue
    digest="$(docker image inspect --format '{{.Id}}' "$image_ref" 2>/dev/null || true)"
    "$repo_dir/scripts/publish-release-event.sh" "$event_type" "$status" "$service" "$image_ref" "$digest" "$duration_ms" \
      || echo "Release reporting failed for $event_type $service; continuing deployment." >&2
  done
}
if [[ -n "$keycloak_state" ]]; then
  if [[ "$keycloak_state" != running ]]; then
    docker start bookrush-keycloak-1 >/dev/null
  fi
  keycloak_networked="$(docker network inspect bookrush_bookrush --format '{{range .Containers}}{{if eq .Name \"bookrush-keycloak-1\"}}yes{{end}}{{end}}' 2>/dev/null || true)"
  if [[ -z "$keycloak_networked" ]]; then
    # A stale Compose view can race with the daemon's endpoint list. If the
    # endpoint already exists, the container is effectively connected and the
    # deploy must continue without trying to recreate Keycloak.
    docker network connect bookrush_bookrush bookrush-keycloak-1 2>&1 || true
  fi
  echo 'Keycloak persistente existente detectado; preservando o container durante este deploy.' >&2
else
  compose_services=(keycloak "${compose_services[@]}")
fi

# Reconcile may create or rotate the credential in a persistent Keycloak. Read
# the live client secret after reconcile whenever administrator credentials are
# available; an env-file value is only a fallback. Never print either value.
xtrace_was_enabled=false
[[ $- == *x* ]] && xtrace_was_enabled=true
set +x
configured_admin_client_secret="${KEYCLOAK_ADMIN_CLIENT_SECRET:-}"
if [[ -z "$configured_admin_client_secret" ]]; then
  configured_admin_client_secret="$(awk -F= '$1 == "KEYCLOAK_ADMIN_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
fi
configured_behavior_s2s_client_secret="${BEHAVIOR_S2S_CLIENT_SECRET:-}"
if [[ -z "$configured_behavior_s2s_client_secret" ]]; then
  configured_behavior_s2s_client_secret="$(awk -F= '$1 == "BEHAVIOR_S2S_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
fi
configured_analytics_s2s_client_secret="${FEED_ANALYTICS_RANKING_CLIENT_SECRET:-${FEED_EXCERPTS_CLIENT_SECRET:-}}"
if [[ -z "$configured_analytics_s2s_client_secret" ]]; then
  configured_analytics_s2s_client_secret="$(awk -F= '$1 == "FEED_EXCERPTS_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
fi
keycloak_admin_user="$(awk -F= '$1 == "KEYCLOAK_CONFIG_CLI_ADMIN_USER" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
keycloak_admin_password="$(awk -F= '$1 == "KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
keycloak_admin_user="${keycloak_admin_user:-admin}"
admin_web_admin_username="$(awk -F= '$1 == "ADMIN_WEB_ADMIN_USERNAME" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
admin_web_admin_username="${admin_web_admin_username:-$keycloak_admin_user}"
# The admin-service manages product users. Keep every step (role repair,
# secret lookup and Compose interpolation) pinned to that same realm/client;
# stale protected-env values must not redirect only the application to the
# platform realm after the product-realm preflight has succeeded.
KEYCLOAK_ADMIN_TOKEN_URI=http://keycloak:8080/realms/bookrush/protocol/openid-connect/token
KEYCLOAK_ADMIN_BASE=http://keycloak:8080/admin/realms/bookrush
KEYCLOAK_ADMIN_CLIENT_ID=bookrush-admin-service
export KEYCLOAK_ADMIN_TOKEN_URI KEYCLOAK_ADMIN_BASE KEYCLOAK_ADMIN_CLIENT_ID
live_admin_client_secret=""
live_behavior_s2s_client_secret=""
live_analytics_s2s_client_secret=""
live_catalog_product_access_client_secret=""
if [[ -n "$keycloak_admin_password" ]]; then
  # config-cli can leave role mappings unchanged for an existing service
  # account. Reapply the minimum product-realm roles immediately before this
  # revision starts, without rotating credentials or touching users/sessions.
  docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/grant-user-management-roles.py"
  docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    -e ADMIN_WEB_ADMIN_USERNAME="$admin_web_admin_username" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/grant-admin-console-access.py"
  live_admin_client_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush \
    -e KEYCLOAK_CLIENT_ID="$KEYCLOAK_ADMIN_CLIENT_ID" \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
  live_behavior_s2s_client_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush-platform \
    -e KEYCLOAK_CLIENT_ID=bookrush-recommendation-behavior-s2s \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
  live_analytics_s2s_client_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush-platform \
    -e KEYCLOAK_CLIENT_ID=bookrush-recommendation-s2s \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
  live_catalog_product_access_client_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush-platform \
    -e KEYCLOAK_CLIENT_ID=bookrush-catalog-product-access-s2s \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
fi
KEYCLOAK_ADMIN_CLIENT_SECRET="${live_admin_client_secret:-$configured_admin_client_secret}"
BEHAVIOR_S2S_CLIENT_SECRET="${live_behavior_s2s_client_secret:-$configured_behavior_s2s_client_secret}"
FEED_EXCERPTS_CLIENT_SECRET="${live_analytics_s2s_client_secret:-$configured_analytics_s2s_client_secret}"
FEED_ANALYTICS_RANKING_CLIENT_SECRET="$FEED_EXCERPTS_CLIENT_SECRET"
CATALOG_PRODUCT_ACCESS_CLIENT_SECRET="${live_catalog_product_access_client_secret:-}"
[[ -n "$CATALOG_PRODUCT_ACCESS_CLIENT_SECRET" ]] || { echo "Segredo do cliente bookrush-catalog-product-access-s2s não lido do Keycloak." >&2; exit 2; }
export CATALOG_PRODUCT_ACCESS_CLIENT_SECRET

# Reader BFF supervision client: the live secret wins, so this deploy and the
# Keycloak client always agree after reconcile (the agent generates it on a new
# environment). The configured value is only a fallback when admin access is missing.
live_reader_bff_supervision_secret=""
configured_reader_bff_supervision_secret="${READER_BFF_SUPERVISION_CLIENT_SECRET:-}"
if [[ -z "$configured_reader_bff_supervision_secret" ]]; then
  configured_reader_bff_supervision_secret="$(awk -F= '$1 == "READER_BFF_SUPERVISION_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
fi
if [[ -n "$keycloak_admin_password" && "${KEYCLOAK_READING_SUPERVISION_ENABLED:-true}" == true ]]; then
  live_reader_bff_supervision_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush-platform \
    -e KEYCLOAK_CLIENT_ID=bookrush-reader-bff-supervision-s2s \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
fi
READER_BFF_SUPERVISION_CLIENT_SECRET="${live_reader_bff_supervision_secret:-$configured_reader_bff_supervision_secret}"
export READER_BFF_SUPERVISION_CLIENT_SECRET

# Product access clients of reader-state and social: same rule as the reader BFF.
# The live Keycloak secret wins; the configured value is only a fallback.
live_reader_state_product_access_secret=""
live_social_product_access_secret=""
configured_reader_state_product_access_secret="${READER_STATE_PRODUCT_ACCESS_CLIENT_SECRET:-}"
if [[ -z "$configured_reader_state_product_access_secret" ]]; then
  configured_reader_state_product_access_secret="$(awk -F= '$1 == "READER_STATE_PRODUCT_ACCESS_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
fi
configured_social_product_access_secret="${SOCIAL_PRODUCT_ACCESS_CLIENT_SECRET:-}"
if [[ -z "$configured_social_product_access_secret" ]]; then
  configured_social_product_access_secret="$(awk -F= '$1 == "SOCIAL_PRODUCT_ACCESS_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
fi
if [[ -n "$keycloak_admin_password" ]]; then
  live_reader_state_product_access_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush-platform \
    -e KEYCLOAK_CLIENT_ID=bookrush-reader-state-s2s \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
  live_social_product_access_secret="$(docker run --rm -i --network bookrush_bookrush \
    -e KEYCLOAK_URL=http://keycloak:8080 \
    -e KEYCLOAK_REALM=bookrush-platform \
    -e KEYCLOAK_CLIENT_ID=bookrush-social-product-access-s2s \
    -e KEYCLOAK_USER="$keycloak_admin_user" \
    -e KEYCLOAK_PASSWORD="$keycloak_admin_password" \
    python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null || true)"
fi
READER_STATE_PRODUCT_ACCESS_CLIENT_SECRET="${live_reader_state_product_access_secret:-$configured_reader_state_product_access_secret}"
SOCIAL_PRODUCT_ACCESS_CLIENT_SECRET="${live_social_product_access_secret:-$configured_social_product_access_secret}"
export READER_STATE_PRODUCT_ACCESS_CLIENT_SECRET SOCIAL_PRODUCT_ACCESS_CLIENT_SECRET
if [[ "${FEED_PERSONALIZED_MODE:-ON}" == ON && -z "$BEHAVIOR_S2S_CLIENT_SECRET" ]]; then
  echo 'Não foi possível resolver o segredo vigente do cliente S2S do behavior-service.' >&2
  exit 1
fi
if [[ "${FEED_PERSONALIZED_MODE:-ON}" == ON && "${FEED_ANALYTICS_RANKING_ENABLED:-true}" == true \
    && -z "$FEED_ANALYTICS_RANKING_CLIENT_SECRET" ]]; then
  echo 'Não foi possível resolver o segredo vigente do cliente S2S do analytics ranking.' >&2
  exit 1
fi
unset keycloak_admin_password admin_web_admin_username live_admin_client_secret live_behavior_s2s_client_secret live_analytics_s2s_client_secret configured_admin_client_secret configured_behavior_s2s_client_secret configured_analytics_s2s_client_secret
[[ -n "$KEYCLOAK_ADMIN_CLIENT_SECRET" ]] || { echo 'Não foi possível resolver o segredo vigente do admin-service no Keycloak.' >&2; exit 1; }
export KEYCLOAK_ADMIN_CLIENT_SECRET
export BEHAVIOR_S2S_CLIENT_SECRET
export FEED_EXCERPTS_CLIENT_SECRET FEED_ANALYTICS_RANKING_CLIENT_SECRET
if $xtrace_was_enabled; then set -x; fi

probe_user_management() {
  local xtrace_was_enabled=false admin_user admin_password probe_secret probe_token
  local attempt status
  [[ $- == *x* ]] && xtrace_was_enabled=true
  set +x
  admin_user="$(awk -F= '$1 == "KEYCLOAK_CONFIG_CLI_ADMIN_USER" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
  admin_password="$(awk -F= '$1 == "KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD" {sub(/^[^=]*=/, ""); print; exit}' /run/bookrush.env 2>/dev/null || true)"
  admin_user="${admin_user:-admin}"
  if [[ -z "$admin_password" ]]; then
    echo 'Smoke de usuários: KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD ausente.' >&2
    return 1
  fi
  for attempt in {1..6}; do
    probe_secret="$(docker run --rm -i --network bookrush_bookrush \
      -e KEYCLOAK_URL=http://keycloak:8080 \
      -e KEYCLOAK_REALM=bookrush-platform \
      -e KEYCLOAK_CLIENT_ID=bookrush-ingestion-admin \
      -e KEYCLOAK_USER="$admin_user" \
      -e KEYCLOAK_PASSWORD="$admin_password" \
      python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/read-client-secret.py" 2>/dev/null)" && break
    echo "Smoke de usuários: Keycloak ainda indisponível para resolver o cliente (tentativa $attempt/6)." >&2
    sleep 5
  done
  if [[ -z "$probe_secret" ]]; then
    echo 'Smoke de usuários: não foi possível resolver o cliente técnico.' >&2
    return 1
  fi
  for attempt in {1..6}; do
    probe_token="$(docker run --rm -i --network bookrush_bookrush \
      -e KEYCLOAK_URL=http://keycloak:8080 \
      -e KEYCLOAK_REALM=bookrush-platform \
      -e KEYCLOAK_CLIENT_ID=bookrush-ingestion-admin \
      -e KEYCLOAK_CLIENT_SECRET="$probe_secret" \
      python:3.12-slim python3 - < "$repo_dir/infrastructure/keycloak/request-client-token.py")" && break
    echo "Smoke de usuários: token técnico ainda indisponível (tentativa $attempt/6)." >&2
    sleep 5
  done
  if [[ -z "$probe_token" ]]; then
    echo 'Smoke de usuários: o Keycloak não emitiu o token técnico.' >&2
    return 1
  fi
  status=000
  for attempt in {1..12}; do
    # Exercise the same-origin proxy shipped in the admin-web image from this
    # revision. The host Traefik file comes from a stable checkout outside the
    # Jenkins workspace and must not make a feature deploy depend on stale
    # host files.
    status="$(docker run --rm --network bookrush_bookrush curlimages/curl:8.10.1 \
      -sS -o /dev/null -w '%{http_code}' \
      -H "Authorization: Bearer $probe_token" \
      'http://admin-web/api/v1/admin/users?page=0&size=1' 2>/dev/null || true)"
    [[ "$status" == 200 ]] && break
    echo "Smoke de usuários: proxy do admin-web retornou HTTP ${status:-000} (tentativa $attempt/12)." >&2
    [[ "$status" == 401 || "$status" == 403 ]] && break
    sleep 5
  done
  unset admin_password probe_secret probe_token
  if $xtrace_was_enabled; then set -x; fi
  [[ "$status" == 200 ]]
}

verify_admin_runtime_config() {
  local xtrace_was_enabled=false runtime_env runtime_token_uri runtime_admin_base
  local runtime_client_id runtime_client_secret
  [[ $- == *x* ]] && xtrace_was_enabled=true
  set +x
  runtime_env="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' bookrush-admin-service-1)"
  runtime_token_uri="$(awk -F= '$1 == "KEYCLOAK_ADMIN_TOKEN_URI" {sub(/^[^=]*=/, ""); print; exit}' <<<"$runtime_env")"
  runtime_admin_base="$(awk -F= '$1 == "KEYCLOAK_ADMIN_BASE" {sub(/^[^=]*=/, ""); print; exit}' <<<"$runtime_env")"
  runtime_client_id="$(awk -F= '$1 == "KEYCLOAK_ADMIN_CLIENT_ID" {sub(/^[^=]*=/, ""); print; exit}' <<<"$runtime_env")"
  runtime_client_secret="$(awk -F= '$1 == "KEYCLOAK_ADMIN_CLIENT_SECRET" {sub(/^[^=]*=/, ""); print; exit}' <<<"$runtime_env")"
  unset runtime_env
  local matches=true
  [[ "$runtime_token_uri" == "$KEYCLOAK_ADMIN_TOKEN_URI" ]] || matches=false
  [[ "$runtime_admin_base" == "$KEYCLOAK_ADMIN_BASE" ]] || matches=false
  [[ "$runtime_client_id" == "$KEYCLOAK_ADMIN_CLIENT_ID" ]] || matches=false
  [[ -n "$runtime_client_secret" && "$runtime_client_secret" == "$KEYCLOAK_ADMIN_CLIENT_SECRET" ]] || matches=false
  unset runtime_client_secret
  if $xtrace_was_enabled; then set -x; fi
  if ! $matches; then
    echo "Configuração Keycloak divergente no admin-service (tokenUri=$runtime_token_uri adminBase=$runtime_admin_base clientId=$runtime_client_id)." >&2
    return 1
  fi
  echo 'Configuração Keycloak efetiva do admin-service: OK' >&2
}

verify_gateway_routes() {
  local actual
  actual="$(docker exec bookrush-reverse-proxy-1 cat /tmp/bookrush-traefik-dynamic.yaml 2>/dev/null)" || return 1
  if [[ "$actual" != "$BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG" ]]; then
    echo 'Configuração de rotas do gateway diverge da revisão selecionada.' >&2
    return 1
  fi
  echo 'Configuração de rotas efetiva do gateway: OK' >&2
}

probe_catalog() {
  local attempt
  for attempt in {1..12}; do
    if "${compose[@]}" exec -T frontend wget -q -O /dev/null http://127.0.0.1:8080/api/status; then
      return 0
    fi
    echo "Smoke do catálogo: frontend ainda indisponível (tentativa $attempt/12)." >&2
    sleep 5
  done
  return 1
}

rollback() {
  echo 'Deploy falhou; restaurando as imagens anteriores.' >&2
  rollback_status=FAILURE
  if [[ -n "$old_gateway_config" ]]; then
    BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG="$old_gateway_config"
    export BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG
  fi
  if [[ -n "$old_backend" && -n "$old_frontend" && -n "$old_ingestion" && -n "$old_analytics" && -n "$old_analytics_runtime" && -n "$old_behavior" && -n "$old_recommendation" && -n "$old_reader_bff" && -n "$old_reader_state" && -n "$old_reader_profile" && -n "$old_social" && -n "$old_admin_service" && -n "$old_admin_web" ]]; then
    for service in "${premium_services[@]}"; do
      if [[ -z "${previous_premium_images[$service]:-}" ]]; then
        "${compose[@]}" stop "$service" || return $?
      fi
    done
    FAMILY_IMAGE="${previous_premium_images[family-service]:-$FAMILY_IMAGE}" SUBSCRIPTION_IMAGE="${previous_premium_images[subscription-service]:-$SUBSCRIPTION_IMAGE}" PUBLISHER_IMAGE="${previous_premium_images[publisher-service]:-$PUBLISHER_IMAGE}" BOOK_CONTENT_IMAGE="${previous_premium_images[book-content-service]:-$BOOK_CONTENT_IMAGE}" BACKEND_IMAGE="$old_backend" FRONTEND_IMAGE="$old_frontend" INGESTION_IMAGE="$old_ingestion" ANALYTICS_IMAGE="$old_analytics" ANALYTICS_RUNTIME_IMAGE="$old_analytics_runtime" BEHAVIOR_IMAGE="$old_behavior" RECOMMENDATION_IMAGE="$old_recommendation" READER_BFF_IMAGE="$old_reader_bff" READER_STATE_IMAGE="$old_reader_state" READER_PROFILE_IMAGE="$old_reader_profile" SOCIAL_IMAGE="$old_social" ADMIN_SERVICE_IMAGE="$old_admin_service" ADMIN_WEB_IMAGE="$old_admin_web" "${compose[@]}" up -d --no-build --no-deps --force-recreate --wait --wait-timeout 180 "${rollback_services[@]}" || return $?
    rollback_status=SUCCESS
  elif [[ -n "$old_backend" && -n "$old_frontend" ]]; then
    BACKEND_IMAGE="$old_backend" FRONTEND_IMAGE="$old_frontend" "${compose[@]}" up -d --no-build --no-deps --force-recreate --wait --wait-timeout 180 reverse-proxy catalog-service frontend || return $?
  else
    echo 'Não há imagens anteriores completas para rollback; mantendo a revisão solicitada para recuperar o stack.' >&2
    "${compose[@]}" up -d --no-build --no-deps --force-recreate --wait --wait-timeout 180 "${compose_services[@]}" || return $?
  fi
  return 0
}

report_rollback_result() {
  local rollback_duration_ms=''
  if [[ -n "${deploy_started_at_ms:-}" ]]; then
    rollback_duration_ms=$(( $(date +%s%3N) - deploy_started_at_ms ))
    (( rollback_duration_ms >= 0 )) || rollback_duration_ms=0
  fi
  if rollback && [[ "$rollback_status" == SUCCESS ]]; then
    report_release_events ROLLBACK SUCCESS true
    echo 'Rollback completo concluído; o deploy será marcado como falho.' >&2
  else
    "$repo_dir/scripts/publish-release-event.sh" ROLLBACK FAILURE bookrush "" "" "$rollback_duration_ms" \
      || echo 'Release reporting failed for incomplete rollback; continuing failure handling.' >&2
    echo 'Rollback não foi concluído integralmente; a recuperação será marcada como falha.' >&2
  fi
}

echo "Iniciando deploy das imagens:" >&2
printf '  %s\n' "${BACKEND_IMAGE}" "${INGESTION_IMAGE}" "${ANALYTICS_RUNTIME_IMAGE}" "${ANALYTICS_IMAGE}" "${BEHAVIOR_IMAGE}" "${RECOMMENDATION_IMAGE}" "${READER_BFF_IMAGE}" "${READER_PROFILE_IMAGE}" "${SOCIAL_IMAGE}" "${ADMIN_SERVICE_IMAGE}" "${ADMIN_WEB_IMAGE}" "${FRONTEND_IMAGE}" >&2

# Não usar somente trap ERR: docker compose pode falhar durante --wait e o
# diagnóstico precisa ocorrer antes do rollback, preservando o exit code.
deploy_started_at_ms="$(date +%s%3N)"
report_release_events DEPLOY STARTED
if ! "${compose[@]}" up -d --no-build --no-deps --force-recreate --wait --wait-timeout 180 "${compose_services[@]}"; then
  echo 'Falha ao iniciar ou aguardar os serviços novos.' >&2
  diagnose
  report_rollback_result
  report_release_events DEPLOY FAILURE
  exit 1
fi

if ! verify_gateway_routes; then
  diagnose
  rollback
  echo 'Rollback concluído; o deploy será marcado como falho.' >&2
  exit 1
fi

if ! bash "${script_dir}/probe-reader-library.sh"; then
  diagnose
  rollback
  echo 'Rollback concluído; o deploy será marcado como falho.' >&2
  exit 1
fi

if ! verify_admin_runtime_config; then
  diagnose
  report_rollback_result
  report_release_events DEPLOY FAILURE
  exit 1
fi

if ! probe_user_management; then
  echo 'Smoke test autenticado de gerenciamento de usuários falhou.' >&2
  diagnose
  report_rollback_result
  report_release_events DEPLOY FAILURE
  exit 1
fi

if ! probe_catalog; then
  echo 'Smoke test do catálogo pelo frontend falhou.' >&2
  diagnose
  report_rollback_result
  report_release_events DEPLOY FAILURE
  exit 1
fi
report_release_events DEPLOY SUCCESS
echo 'Deploy e smoke test concluídos.' >&2
