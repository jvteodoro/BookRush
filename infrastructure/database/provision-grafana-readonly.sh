#!/usr/bin/env bash
# Reconciles the read-only PostgreSQL role used by Grafana business dashboards.
# The role can read the `reporting` schema only: never behavior, catalog, reader_state or other
# operational schemas. Credentials come from the protected environment; nothing is printed.
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
env_file="${BOOKRUSH_ENV_FILE:-$root_dir/.env}"

if [[ ! -f "$env_file" ]]; then
  echo "Arquivo .env ausente: $env_file" >&2
  exit 2
fi

set -a
# shellcheck disable=SC1090
source "$env_file"
set +a

: "${POSTGRES_DB:?POSTGRES_DB deve estar definido no .env}"
: "${POSTGRES_USER:?POSTGRES_USER deve estar definido no .env}"
: "${OBS_GRAFANA_REPORTING_USER:?OBS_GRAFANA_REPORTING_USER deve estar definido no .env}"
: "${OBS_GRAFANA_REPORTING_PASSWORD:?OBS_GRAFANA_REPORTING_PASSWORD deve estar definido no .env}"

if [[ ! "$OBS_GRAFANA_REPORTING_USER" =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; then
  echo "OBS_GRAFANA_REPORTING_USER deve ser um identificador PostgreSQL simples." >&2
  exit 2
fi

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD deve estar definido no .env}"
trap 'unset PGPASSWORD OBS_GRAFANA_REPORTING_PASSWORD' EXIT

compose=(docker compose --env-file "$env_file" -f "$root_dir/infrastructure/compose.yaml")

"${compose[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 \
  -v db_name="$POSTGRES_DB" \
  -v readonly_user="$OBS_GRAFANA_REPORTING_USER" \
  -v readonly_password="$OBS_GRAFANA_REPORTING_PASSWORD" \
  -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L',
              :'readonly_user', :'readonly_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'readonly_user')
\gexec

SELECT format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L CONNECTION LIMIT 5',
              :'readonly_user', :'readonly_password')
\gexec

SELECT format('ALTER ROLE %I SET statement_timeout = %L', :'readonly_user', '10s')
\gexec

SELECT format('ALTER ROLE %I SET default_transaction_read_only = on', :'readonly_user')
\gexec

SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'readonly_user')
\gexec

-- Only the reporting schema. Revoke any leftover grant on the other schemas first.
SELECT format('REVOKE ALL ON SCHEMA %I FROM %I', nspname, :'readonly_user')
FROM pg_namespace
WHERE nspname NOT IN ('reporting', 'pg_catalog', 'information_schema', 'pg_toast')
  AND nspname NOT LIKE 'pg_temp%' AND nspname NOT LIKE 'pg_toast_temp%'
\gexec

SELECT format('GRANT USAGE ON SCHEMA reporting TO %I', :'readonly_user')
\gexec

SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA reporting TO %I', :'readonly_user')
\gexec

SELECT format('GRANT SELECT ON ALL SEQUENCES IN SCHEMA reporting TO %I', :'readonly_user')
\gexec

SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA reporting GRANT SELECT ON TABLES TO %I',
              current_user, :'readonly_user')
\gexec
SQL

echo "Conta somente leitura do Grafana (schema reporting) reconciliada sem expor a senha."
