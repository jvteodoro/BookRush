#!/usr/bin/env bash
# Sobe a stack de infrastructure/compose.yaml usando apenas imagens já construídas.
# Nunca executa build: falha com a lista de imagens ausentes antes de subir qualquer container.
#
# Uso:
#   BOOKRUSH_ENV_FILE=/caminho/para/env infrastructure/jenkins/up-compose-no-build.sh [--dry-run] [serviço ...]
#
# Sem serviços, sobe a stack inteira. Com serviços, sobe só esses (e o que dependem deles
# só se não usarmos --no-deps; aqui as dependências são mantidas).
set -Eeuo pipefail

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
compose_file="$repo_dir/infrastructure/compose.yaml"
env_file="${BOOKRUSH_ENV_FILE:-}"
dry_run=0

if [[ "${1:-}" == "--dry-run" ]]; then
  dry_run=1
  shift
fi

if [[ -z "$env_file" || ! -f "$env_file" ]]; then
  echo "Defina BOOKRUSH_ENV_FILE com o arquivo de ambiente da stack (ausente: '${env_file:-<vazio>}')." >&2
  exit 2
fi

compose=(docker compose --project-name bookrush --env-file "$env_file" -f "$compose_file")

# Valida a interpolação antes de qualquer ação (variáveis obrigatórias com ':?').
"${compose[@]}" config --quiet

# Lista de imagens que a stack precisa e que precisam existir localmente.
mapfile -t images < <("${compose[@]}" config --images | sort -u)
missing=()
for image in "${images[@]}"; do
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    missing+=("$image")
  fi
done

if (( ${#missing[@]} )); then
  echo "Imagens ausentes localmente (este script não constrói imagens):" >&2
  printf '  %s\n' "${missing[@]}" >&2
  exit 3
fi

services=("$@")
cmd=("${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 180 "${services[@]}")

if (( dry_run )); then
  echo "Simulação: ${cmd[*]}"
  echo "Imagens verificadas: ${#images[@]}"
  exit 0
fi

"${cmd[@]}"
echo "Stack no ar sem build."
