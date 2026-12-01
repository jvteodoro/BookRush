#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
env_file="$repo_dir/.env"
while (($#)); do
  case "$1" in
    --env-file) env_file="$(readlink -f "$2")"; shift 2;;
    -h|--help) echo 'Uso: infrastructure/keycloak/reconcile.sh [--env-file FILE]'; exit 0;;
    *) echo "Opção desconhecida: $1" >&2; exit 2;;
  esac
done
[[ -f "$env_file" ]] || { echo "Arquivo ausente: $env_file" >&2; exit 2; }
set -a
# Load only the protected runtime file into the child environment; never print
# it or pass the expanded values to `docker compose config`.
. "$env_file"
set +a
grep -Eq '^KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD=.+$' "$env_file" || {
  echo 'KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD ausente; não iniciar reconcile parcial.' >&2; exit 2;
}
command -v docker >/dev/null || { echo 'Docker ausente.' >&2; exit 2; }
docker info >/dev/null 2>&1 || { echo 'Usuário sem acesso ao Docker.' >&2; exit 2; }
export BOOKRUSH_REPO_ROOT="$repo_dir"
export KEYCLOAK_CONFIG_CLI_USER="$(id -u):$(id -g)"
config_dir="$(mktemp -d "${TMPDIR:-/tmp}/bookrush-keycloak-config.XXXXXX")"
chmod 700 "$config_dir"
cleanup() { rm -rf -- "$config_dir"; }
trap cleanup EXIT
python3 "$repo_dir/infrastructure/keycloak/render-config.py" \
  "$repo_dir/infrastructure/keycloak" "$config_dir"
export KEYCLOAK_CONFIG_DIR="$config_dir"
docker compose --project-name bookrush --env-file "$env_file" \
  -f "$repo_dir/infrastructure/compose.yaml" --profile auth --profile iam-reconcile \
  run --rm keycloak-config-cli
if [[ "${KEYCLOAK_AGE_PROFILE_ENABLED:-false}" == "true" ]]; then
  export KEYCLOAK_AGE_ADMIN_URL="${KEYCLOAK_AGE_ADMIN_URL:-http://127.0.0.1:${BOOKRUSH_KEYCLOAK_PORT:-18088}}"
  python3 "$repo_dir/infrastructure/keycloak/reconcile-age-profile.py"
fi
if [[ "${KEYCLOAK_ADMIN_SERVICE_GRANT_ROLES:-true}" == "true" ]]; then
  export KEYCLOAK_ADMIN_TOKEN_URI="${KEYCLOAK_ADMIN_TOKEN_URI:-http://127.0.0.1:${BOOKRUSH_KEYCLOAK_PORT:-18088}/realms/bookrush/protocol/openid-connect/token}"
  export KEYCLOAK_ADMIN_BASE="${KEYCLOAK_ADMIN_BASE:-http://127.0.0.1:${BOOKRUSH_KEYCLOAK_PORT:-18088}/admin/realms/bookrush}"
  export KEYCLOAK_ADMIN_CLIENT_ID="${KEYCLOAK_ADMIN_CLIENT_ID:-bookrush-admin-service}"
  export KEYCLOAK_ADMIN_CLIENT_SECRET="${KEYCLOAK_ADMIN_CLIENT_SECRET:-}"
  [[ -n "$KEYCLOAK_ADMIN_CLIENT_SECRET" ]] || { echo 'KEYCLOAK_ADMIN_CLIENT_SECRET ausente; não conceder roles do admin-service.' >&2; exit 2; }
  # The grant needs curl and jq and reaches Keycloak by its network name, so it runs inside
  # the BookRush network instead of on the host, where that name does not resolve.
  # Inside the Jenkins container the workspace exists only in that container, so share its volumes
  # (as the other deploy scripts do); on a host, bind the repository directly.
  if docker inspect "${HOSTNAME:-}" >/dev/null 2>&1; then
    mount=(--volumes-from "$HOSTNAME")
  else
    mount=(-v "$repo_dir:$repo_dir:ro")
  fi
  docker run --rm --network "${BOOKRUSH_NETWORK_NAME:-bookrush_bookrush}" \
    "${mount[@]}" -w "$repo_dir" \
    -e KEYCLOAK_ADMIN_TOKEN_URI -e KEYCLOAK_ADMIN_BASE -e KEYCLOAK_ADMIN_CLIENT_ID \
    -e KEYCLOAK_ADMIN_CLIENT_SECRET -e KEYCLOAK_CONFIG_CLI_ADMIN_USER \
    -e KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD -e KEYCLOAK_ADMIN \
    alpine:3.20 sh -c "apk add --no-cache bash curl jq >/dev/null && bash '$repo_dir/infrastructure/keycloak/grant-admin-service-roles.sh'"
fi
if [[ -n "${ADMIN_WEB_ADMIN_PASSWORD:-}" ]]; then
  # Local bootstrap of the platform administrator (production grants it through deploy-compose.sh).
  KEYCLOAK_URL="http://127.0.0.1:${BOOKRUSH_KEYCLOAK_PORT:-18088}" \
  KEYCLOAK_USER="${KEYCLOAK_CONFIG_CLI_ADMIN_USER:-${KEYCLOAK_ADMIN:-admin}}" \
  KEYCLOAK_PASSWORD="${KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD:-}" \
  ADMIN_WEB_ADMIN_USERNAME="${ADMIN_WEB_ADMIN_USERNAME:-admin}" \
    python3 "$repo_dir/infrastructure/keycloak/grant-admin-console-access.py"
fi
