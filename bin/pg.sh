#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd -P)"
name="${PG_CONTAINER_NAME:-confirm-action-password-pg16}"
port="${DB_PORT:-55434}"
owner_label=io.kevinjohn.confirm-action-password.test-root
mode_label=io.kevinjohn.confirm-action-password.mode
invocation_label=io.kevinjohn.confirm-action-password.invocation
invocation_id="$$-${RANDOM}-${RANDOM}"
command="${1:-}"

fail() { echo "$*" >&2; exit 1; }

case "$command" in
  start|stop) [ "$#" -eq 1 ] || fail 'Usage: pg.sh {start|stop|test [arguments]}' ;;
  test) shift ;;
  *) fail 'Usage: pg.sh {start|stop|test [arguments]}' ;;
esac
[[ "$name" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ ]] || fail 'PG_CONTAINER_NAME must be a Docker container name'
cd "$root"

if [ "$command" = stop ]; then
  ids="$(docker container ls -aq --no-trunc --filter "name=^/${name//./[.]}$" \
    --filter "label=$owner_label=$root" --filter "label=$mode_label=start")"
  if [ -n "$ids" ]; then docker container rm -fv "$ids"; fi
  exit
fi
if ! [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  fail 'DB_PORT must be an integer from 1 to 65535'
fi

container=''
child=''
create_output=''
pending_signal=''
launching_command=false
retiring_child=false

# ShellCheck does not follow the EXIT trap into this function.
# shellcheck disable=SC2329
remove_invocation_container() {
  local ids id
  ids="$(docker container ls -aq --no-trunc --filter "label=$owner_label=$root" \
    --filter "label=$invocation_label=$invocation_id")" || return 1
  if [ -n "$ids" ]; then
    while IFS= read -r id; do
      [ -z "$id" ] || docker container rm -fv "$id" >/dev/null || return 1
    done <<<"$ids"
  fi
}

signal_status() {
  case "$1" in
    HUP) echo 129 ;;
    INT) echo 130 ;;
    TERM) echo 143 ;;
  esac
}

run_tracked_command() {
  local result timeout='' started=0 tracked_pid
  if [[ "${1:-}" =~ ^[0-9]+$ ]]; then timeout=$1; shift; fi
  launching_command=true
  "$@" &
  child=$!
  tracked_pid=$child
  launching_command=false
  result=0
  if [ -n "$pending_signal" ]; then exit "$(signal_status "$pending_signal")"; fi
  if [ -n "$timeout" ]; then
    started=$SECONDS
    while jobs -pr | grep -Fx "$child" >/dev/null; do
      if (( SECONDS - started >= timeout )); then
        echo "Docker container create timed out after ${timeout}s" >&2
        result=124
        break
      fi
      sleep 0.1
    done
  fi
  if [ -z "$timeout" ] || ! [ "$result" = 124 ]; then
    if wait "$tracked_pid"; then result=0; else result=$?; fi
  else
    if ! reap_child_group; then
      echo "Cleanup failed for PostgreSQL command process group $child" >&2
      exit 124
    fi
    wait "$tracked_pid" 2>/dev/null || true
  fi
  if ! reap_child_group; then
    echo "Cleanup failed for PostgreSQL test process group $child" >&2
    if [ "$result" -eq 0 ]; then result=1; fi
    exit "$result"
  fi
  if [ -n "$pending_signal" ]; then result=$(signal_status "$pending_signal"); fi
  return "$result"
}

reap_child_group() {
  local attempt retiring_pid
  if [ -z "$child" ]; then return 0; fi
  retiring_pid=$child
  retiring_child=true
  if ! kill -0 -- "-$child" 2>/dev/null; then
    child=''
    retiring_child=false
    return 0
  fi
  kill -TERM -- "-$child" 2>/dev/null || true
  for ((attempt = 0; attempt < 50; attempt++)); do
    if ! kill -0 -- "-$child" 2>/dev/null; then
      child=''
      retiring_child=false
      return 0
    fi
    sleep 0.1
  done
  if (( attempt == 50 )); then
    kill -KILL -- "-$child" 2>/dev/null || true
    for ((attempt = 0; attempt < 50; attempt++)); do
      if ! kill -0 -- "-$child" 2>/dev/null; then
        child=''
        retiring_child=false
        return 0
      fi
      sleep 0.1
    done
  fi
  child="$retiring_pid"
  retiring_child=false
  return 1
}

# ShellCheck does not follow the signal traps into this function.
# shellcheck disable=SC2329
handle_signal() {
  if [ "$launching_command" = true ] || [ "$retiring_child" = true ]; then
    if [ -z "$pending_signal" ]; then pending_signal="$1"; fi
  else
    exit "$(signal_status "$1")"
  fi
}
# ShellCheck does not follow the EXIT trap into this function.
# shellcheck disable=SC2329
cleanup() {
  local result=$1
  trap - EXIT
  trap '' HUP INT TERM
  if [ -n "$child" ] && ! reap_child_group; then
    echo "Cleanup failed for PostgreSQL test process group $child" >&2
    if [ "$result" -eq 0 ]; then result=1; fi
    wait "$child" 2>/dev/null || true
    child=''
  fi
  if [ -n "$container" ]; then
    if ! docker container rm -fv "$container" >/dev/null; then
      echo "Cleanup failed for PostgreSQL container $container; retrying by invocation label" >&2
      if ! remove_invocation_container; then
        echo "Cleanup failed for PostgreSQL invocation $invocation_id" >&2
        if [ "$result" -eq 0 ]; then result=1; fi
      fi
    fi
  elif ! remove_invocation_container; then
    echo "Cleanup failed for PostgreSQL invocation $invocation_id" >&2
    if [ "$result" -eq 0 ]; then result=1; fi
  fi
  if [ -n "$create_output" ] && ! rm -f "$create_output"; then
    echo "Cleanup failed to remove temporary Docker create output $create_output" >&2
    if [ "$result" -eq 0 ]; then result=1; fi
  fi
  exit "$result"
}
trap 'cleanup "$?"' EXIT
trap 'handle_signal HUP' HUP
trap 'handle_signal INT' INT
trap 'handle_signal TERM' TERM

set -m
if ! docker image inspect postgres:16 >/dev/null 2>&1; then
  pull_status=0
  run_tracked_command docker image pull postgres:16 || pull_status=$?
  if [ "$pull_status" -ne 0 ]; then exit "$pull_status"; fi
fi

create_output="$(mktemp "${TMPDIR:-/tmp}/confirm-action-postgres-create.XXXXXX")" ||
  fail 'Could not create temporary Docker output file'
create_status=0
run_tracked_command 60 docker container create --pull=never --name "$name" \
  --label "$owner_label=$root" --label "$invocation_label=$invocation_id" \
  --label "$mode_label=$command" --publish "127.0.0.1:$port:5432" \
  --env POSTGRES_USER=package_test --env POSTGRES_PASSWORD=package_test \
  --env POSTGRES_DB=package_test postgres:16 >"$create_output" || create_status=$?
if [ "$create_status" -ne 0 ]; then exit "$create_status"; fi
container="$(cat "$create_output")"
if ! rm -f "$create_output"; then fail "Could not remove temporary Docker create output $create_output"; fi
create_output=''
if [ -z "$container" ]; then fail 'Docker container create returned no container id'; fi
docker container start "$container" >/dev/null

ready=false
for ((attempt = 0; attempt < 30; attempt++)); do
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -t 1 -U package_test -d package_test; then
    ready=true
    break
  fi
  sleep 1
done
if [ "$ready" != true ]; then
  docker container logs "$container" >&2
  fail "PostgreSQL 16 failed to become ready in $name"
fi
docker exec "$container" postgres --version
echo "PostgreSQL listening on 127.0.0.1:$port ($name)"

if [ "$command" = start ]; then
  container=''
  trap - EXIT
  exit
fi

# Managed tests use only the connection settings of their container.
for variable in $(compgen -v PG); do unset "$variable"; done
export DB_CLIENT=pg DB_HOST=127.0.0.1 DB_PORT="$port"
export DB_USER=package_test DB_PASSWORD=package_test DB_DATABASE=package_test
pending_signal=''
result=0
run_tracked_command pnpm test "$@" || result=$?
exit "$result"
