#!/usr/bin/env bash
set -Eeuo pipefail
repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
run_dir="$(mktemp -d "${TMPDIR:-/tmp}/bookrush-storage-test.XXXXXXXX")"
project="$(basename "$run_dir" | tr '[:upper:].' '[:lower:]-')"
compose=(docker compose --project-name "$project" -f "$repo_dir/infrastructure/compose.storage-test.yaml")
phase="initialization"
stage() { phase="$1"; echo "Storage E2E: $phase"; }
cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    for service in postgres seaweedfs; do
      container="$("${compose[@]}" ps -q "$service" 2>/dev/null || true)"
      if [[ -n "$container" ]]; then docker logs --tail=80 "$container" >&2 || true; fi
    done
  fi
  if [[ -n "${test_container:-}" ]]; then
    docker rm -f "$test_container" >/dev/null 2>&1 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans || true
  if [[ -n "${backup_volume:-}" ]]; then docker volume rm "$backup_volume" || true; fi
  # Only known temporary artifacts from this invocation.
  for file in persistence-url probe-before probe-after postgres.dump; do
    if [[ -f "$run_dir/$file" ]]; then unlink "$run_dir/$file"; fi
  done
  rmdir "$run_dir" || echo "Storage E2E: temporary directory retained: $run_dir" >&2
  if (( status != 0 )); then
    echo "Storage E2E failed during: $phase (exit $status)" >&2
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
wait_for_healthy() {
  local service="$1" timeout_seconds="${2:-180}" container health deadline
  container="$("${compose[@]}" ps -q "$service")"
  test -n "$container"
  deadline=$(( $(date +%s) + timeout_seconds ))
  while (( $(date +%s) < deadline )); do
    health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || true)"
    case "$health" in
      healthy) echo "$service: healthy"; return 0 ;;
      unhealthy|dead|exited)
        echo "$service: health=$health" >&2
        docker logs --tail=120 "$container" >&2 || true
        return 1
        ;;
    esac
    echo "$service: aguardando healthcheck (estado=${health:-unknown})"
    sleep 2
  done
  echo "$service: timeout aguardando healthcheck de ${timeout_seconds}s" >&2
  docker inspect "$container" >&2 || true
  docker logs --tail=160 "$container" >&2 || true
  return 1
}

stage "start disposable PostgreSQL and SeaweedFS"
"${compose[@]}" up -d --build postgres seaweedfs
stage "PostgreSQL and S3 readiness"
wait_for_healthy postgres 180
wait_for_healthy seaweedfs 180
# Preserve the dynamically allocated port when recreating SeaweedFS.
STORAGE_TEST_PORT="$("${compose[@]}" port seaweedfs 8333 | awk -F: '{print $NF}')"
export STORAGE_TEST_PORT
export STORAGE_HOST_ENDPOINT="http://localhost:$STORAGE_TEST_PORT"
stage "build catalog test image"
"${compose[@]}" build tests
stage "catalog Maven PostgreSQL/S3 integration"
test_container="${project}-tests-run"
set +e
"${compose[@]}" run --no-deps --detach --name "$test_container" tests
start_status=$?
set -e
if (( start_status != 0 )); then
  exit "$start_status"
fi
result="$(docker wait "$test_container")"
docker logs "$test_container"
test_image="$(docker inspect --format '{{.Config.Image}}' "$test_container")"
if [[ "$result" != 0 ]]; then exit "$result"; fi
# Integration test leaves a single canary and its host-signed URL (test credentials only).
docker cp "$test_container:/workspace/persistence-url" "$run_dir/persistence-url"
# curl config avoids placing the signed capability in logs or process arguments.
# This loopback probe must reach the Docker host directly even on proxy-enabled agents.
stage "external presigned GET"
docker run --rm --network host -i --entrypoint curl "$test_image" --noproxy '*' --fail --silent --show-error --config - < "$run_dir/persistence-url" > "$run_dir/probe-before"
stage "SeaweedFS recreation"
"${compose[@]}" up -d --no-deps --force-recreate seaweedfs
wait_for_healthy seaweedfs 180
docker run --rm --network host -i --entrypoint curl "$test_image" --noproxy '*' --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 --config - < "$run_dir/persistence-url" > "$run_dir/probe-after"
cmp "$run_dir/probe-before" "$run_dir/probe-after"
echo "External presigned GET and persistence after recreation: OK"


# Consistent snapshot with no writers: test process has exited, stop storage for physical copy.
weed_container="$("${compose[@]}" ps -q seaweedfs)"
postgres_container="$("${compose[@]}" ps -q postgres)"
stage "PostgreSQL logical backup and restore"
docker exec "$postgres_container" pg_dump -U bookrush_test -d bookrush_test -Fc > "$run_dir/postgres.dump"
docker exec "$postgres_container" createdb -U bookrush_test restore_probe
docker exec -i "$postgres_container" pg_restore -U bookrush_test -d restore_probe < "$run_dir/postgres.dump"
docker exec "$postgres_container" psql -U bookrush_test -d restore_probe -Atc "SELECT count(*) FROM catalog.book_asset_version" | awk '$1 > 0 {ok=1} END {exit !ok}'
stage "SeaweedFS physical snapshot"
"${compose[@]}" stop seaweedfs
backup_volume="${project}_backup"
docker volume create "$backup_volume" > /dev/null
docker run --rm --network none --volumes-from "$weed_container":ro --mount "type=volume,src=$backup_volume,dst=/backup" --entrypoint sh "$test_image" -c 'cp -a /data/. /backup/'
# Restore into the test volume from snapshot after removing the test container.
# This volume is exclusively created by this invocation, never an application volume.
data_volume="$(docker inspect "$weed_container" --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}')"
stage "SeaweedFS physical restore"
"${compose[@]}" rm -f seaweedfs
docker volume rm "$data_volume" > /dev/null
docker volume create "$data_volume" > /dev/null
docker run --rm --network none --mount "type=volume,src=$backup_volume,dst=/backup,readonly" --mount "type=volume,src=$data_volume,dst=/data" --entrypoint sh "$test_image" -c 'cp -a /backup/. /data/'
"${compose[@]}" up -d --no-deps seaweedfs
wait_for_healthy seaweedfs 180
stage "presigned GET after physical restore"
if docker run --rm --network host -i --entrypoint curl "$test_image" --noproxy '*' --fail --silent --show-error --retry 10 --retry-all-errors --retry-delay 1 --config - < "$run_dir/persistence-url" > "$run_dir/probe-after"; then
  :
else
  restore_status=$?
  echo "SeaweedFS presigned GET failed after physical restore; container logs:" >&2
  restored_container="$("${compose[@]}" ps -q seaweedfs 2>/dev/null || true)"
  if [[ -n "$restored_container" ]]; then docker logs --tail=240 "$restored_container" >&2 || true; fi
  exit "$restore_status"
fi
cmp "$run_dir/probe-before" "$run_dir/probe-after"
echo "PostgreSQL logical restore and SeaweedFS physical restore: OK"
