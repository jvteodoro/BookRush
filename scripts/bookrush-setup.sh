#!/usr/bin/env bash
# Sobe a plataforma BookRush inteira a partir de um clone do repositório.
#
# Suporta Linux, macOS e Windows pelo WSL2 (execute dentro da distribuição Linux).
# Não sobrescreve um .env existente. Opções extras são repassadas ao start-environment.sh
# (por exemplo --no-build, --without-ci, --without-auth, --without-portal). Use
# --without-observability para não subir o stack de métricas.
set -Eeuo pipefail

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nERRO: %s\n' "$*" >&2; exit 2; }

platform="$(uname -s)"
case "$platform" in
  Linux)
    if grep -qi microsoft /proc/version 2>/dev/null; then platform="WSL2"; else platform="Linux"; fi ;;
  Darwin) platform="macOS" ;;
  *) fail "Sistema não suportado: $platform. No Windows use o WSL2 (Ubuntu) e rode este script dentro dele." ;;
esac
say "Sistema detectado: $platform"

command -v git >/dev/null || fail 'git não encontrado. Instale o git antes de continuar.'
command -v docker >/dev/null || fail 'Docker não encontrado. Linux: instale o Docker Engine. macOS: instale o Docker Desktop. WSL2: instale o Docker Desktop com a integração da sua distribuição.'
docker compose version >/dev/null 2>&1 || fail 'Docker Compose v2 não encontrado. Ele vem com o Docker Desktop e com o plugin docker-compose-plugin no Linux.'
docker info >/dev/null 2>&1 || fail 'O Docker não está respondendo. Inicie o Docker Desktop (macOS/WSL2) ou o serviço docker (Linux). No Linux, adicione seu usuário ao grupo docker e abra uma nova sessão.'
if ! docker buildx version >/dev/null 2>&1; then
  fail 'Docker Buildx não encontrado. Instale o plugin docker-buildx (incluído no Docker Desktop).'
fi

if [[ ! -f .env ]]; then
  say 'Criando .env a partir de .env.example (valores de desenvolvimento).'
  cp .env.example .env
  chmod 600 .env
else
  say '.env já existe; mantendo o arquivo atual.'
fi

if grep -Eq '^BOOKRUSH_REPO_ROOT=$' .env; then
  sed -i.bak "s#^BOOKRUSH_REPO_ROOT=\$#BOOKRUSH_REPO_ROOT=${repo_dir}#" .env && rm -f .env.bak
fi

with_observability=true
start_args=()
for arg in "$@"; do
  if [[ "$arg" == --without-observability ]]; then with_observability=false; else start_args+=("$arg"); fi
done

kc_image="$(grep -E '^KEYCLOAK_IMAGE=' .env | cut -d= -f2-)"
if [[ "$kc_image" == bookrush/keycloak:* ]]; then
  say 'Construindo a imagem do Keycloak com o provider de perfil de idade (como na produção).'
  docker build -t "$kc_image" -f infrastructure/keycloak/age-provider/Dockerfile "$repo_dir"
fi

say 'Subindo a plataforma (primeira execução pode levar bastante tempo: são muitas imagens).'
bash infrastructure/bootstrap/start-environment.sh --env-file "$repo_dir/.env" "${start_args[@]}"

say 'Reconciliando o Keycloak (realms, clientes e escopos, como na produção).'
bash infrastructure/keycloak/reconcile.sh --env-file "$repo_dir/.env"

say 'Criando o papel somente leitura do Grafana no PostgreSQL (schema reporting).'
bash infrastructure/database/provision-grafana-readonly.sh

if [[ "$with_observability" == true ]]; then
  say 'Subindo a observabilidade (Grafana, Prometheus, Loki, Tempo, Alloy e exporters).'
  OBSERVABILITY_ENV_FILE="$repo_dir/.env" bash infrastructure/jenkins/deploy-observability.sh
fi

say 'Pronto. Endereços locais:'
cat <<'URLS'
  Frontend:      http://127.0.0.1:18080
  Gateway:       http://127.0.0.1:18081
  Keycloak:      http://127.0.0.1:18088
  Jenkins:       http://127.0.0.1:18082
  pgAdmin:       http://127.0.0.1:18083
  Ingestão:      http://127.0.0.1:18090
  Grafana:       http://127.0.0.1:13000 (quando a observabilidade estiver ativa)
URLS
