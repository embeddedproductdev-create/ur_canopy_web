#!/usr/bin/env bash
# Local runner for the Unimation stack. Written for Git Bash on Windows (also works on Linux/macOS).
#
#   ./run-app.sh <start|stop|restart|status|logs|watch|exit> [service]
#
# service: mongo | nodered | mongoui | ingest | api | web | sim
#          docker (every compose service) | all (default)
# Env:     WEB_PORT (default 4200), WATCH_INTERVAL (seconds between health checks, default 15)
#          WEB_DATA=mock runs the web app on built-in demo data instead of the API (default: api)
#          SIM=off leaves the simulator out of `all`; SIM_METERS (default 10) and SIM_DAYS (default 1)
#          size the simulated fleet. It streams in real time to the local broker so screens have data.
#
# start/restart check that Docker is running first, then keep a background watchdog that restarts
# any started service that stops. stop/exit remove services from the watchdog before stopping them.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

WEB_PORT="${WEB_PORT:-4200}"
WEB_PID_FILE="$ROOT_DIR/.app-web.pid"
WEB_LOG_FILE="$ROOT_DIR/.app-web.log"
WEB_START_TIMEOUT="${WEB_START_TIMEOUT:-180}"

# Simulator: a small fleet streaming in real time so the dashboard shows live data.
SIM_LOG_FILE="$ROOT_DIR/.app-sim.log"

# Watchdog state. RUN_APP_STATE_DIR lets tests keep their files out of the repo.
STATE_DIR="${RUN_APP_STATE_DIR:-$ROOT_DIR}"
WATCH_PID_FILE="$STATE_DIR/.app-watch.pid"
WATCH_LOG_FILE="$STATE_DIR/.app-watch.log"
WATCH_TARGETS_FILE="$STATE_DIR/.app-watch.targets"
WATCH_INTERVAL="${WATCH_INTERVAL:-15}"

# Start order. Stop and restart use the reverse. sim goes last: it needs ingest listening.
SERVICES=(mongo nodered mongoui ingest api web sim)
COMPOSE_SERVICES=(mongo nodered mongoui ingest api)

IS_WINDOWS=false
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) IS_WINDOWS=true ;; esac

usage() {
  cat <<EOF
Usage: ./run-app.sh <action> [service]

Actions:  start | stop | restart | status | logs | watch | exit
Services: mongo | nodered | mongoui | ingest | api | web | sim
          docker  every Docker service (mongo, nodered, mongoui, ingest, api)
          nodered Node-RED editor, which also hosts the MQTT broker
          mongoui MongoDB in the browser (mongo-express)
          all     everything, including the Angular web app and the simulator (default)
          sim     streams a small simulated fleet in real time (SIM=off leaves it out of 'all')

Examples:
  ./run-app.sh start            start everything
  ./run-app.sh stop             stop everything (Docker volumes are kept)
  ./run-app.sh restart web      restart only the Angular dev server
  ./run-app.sh logs ingest      follow one service's logs
  ./run-app.sh status           Docker, every service and the watchdog
  ./run-app.sh watch            (re)start the watchdog for the services started so far
  ./run-app.sh exit             stop the watchdog and every app, then quit
Run with no arguments in a terminal for a menu.

start and restart refuse to run when Docker is not running. After start, a background watchdog
checks every WATCH_INTERVAL seconds (default 15) and restarts any started service that is down.
stop removes a service from the watchdog first, so a stopped service stays stopped.

The web app uses port WEB_PORT (default 4200).
EOF
}

die() {
  echo "Error: $*" >&2
  exit 1
}

# ---------- helpers ----------

contains() {
  local needle="$1" item
  shift
  for item in "$@"; do
    [[ "$item" == "$needle" ]] && return 0
  done
  return 1
}

compose_name() {
  case "$1" in
    nodered) echo "node-red" ;;
    mongoui) echo "mongo-express" ;;
    *) echo "$1" ;;
  esac
}

service_port() {
  case "$1" in
    mongo) echo "${MONGO_PORT:-27017}" ;;
    mongoui) echo "${MONGO_EXPRESS_PORT:-8081}" ;;
    nodered) echo "${NODE_RED_PORT:-1880}" ;;
    api) echo "${API_PORT:-3000}" ;;
    web) echo "$WEB_PORT" ;;
    *) echo "-" ;;
  esac
}

docker_available() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

# Refuse to begin start/restart/watch when a Docker service is involved and Docker is down.
preflight_docker() {
  local action="$1" target="$2" svc
  for svc in $(targets_for "$target"); do
    if contains "$svc" "${COMPOSE_SERVICES[@]}"; then
      docker_available || die "Docker is not running, so '$action $target' was not started. Start Docker Desktop, then try again."
      return 0
    fi
  done
}

DOCKER_CHECKED=false
ensure_docker() {
  $DOCKER_CHECKED && return 0
  command -v docker >/dev/null 2>&1 || die "Docker was not found in PATH."
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker Desktop, then try again."
  docker compose version >/dev/null 2>&1 || die "Docker Compose plugin is not available."
  DOCKER_CHECKED=true
}

# The api service lives in the "apps" profile; always pass the profile so it can be addressed.
dc() {
  docker compose --profile apps "$@"
}

# PID listening on a TCP port, empty if none.
port_pid() {
  if $IS_WINDOWS; then
    netstat -ano 2>/dev/null | awk -v p=":$1\$" '$1 == "TCP" && $2 ~ p && $4 == "LISTENING" { print $5; exit }' || true
  elif command -v lsof >/dev/null 2>&1; then
    lsof -ti "tcp:$1" -sTCP:LISTEN 2>/dev/null | head -n 1 || true
  elif command -v ss >/dev/null 2>&1; then
    ss -ltnpH "sport = :$1" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -n 1 || true
  fi
}

# $! is an MSYS pid on Git Bash; tasklist and taskkill need the Windows pid.
native_pid() {
  if $IS_WINDOWS && [[ -r "/proc/$1/winpid" ]]; then
    cat "/proc/$1/winpid"
  else
    echo "$1"
  fi
}

pid_alive() {
  local pid="$1"
  [[ -n "$pid" ]] || return 1
  if $IS_WINDOWS; then
    tasklist //FI "PID eq $pid" //NH 2>/dev/null | grep -q "[[:space:]]$pid[[:space:]]"
  else
    kill -0 "$pid" 2>/dev/null
  fi
}

# Kills the process and its children. taskkill is needed on Git Bash: signalling the npm wrapper
# would leave the node child holding the port.
kill_tree() {
  local pid="$1"
  [[ -n "$pid" ]] || return 0
  if $IS_WINDOWS; then
    taskkill //PID "$pid" //T //F >/dev/null 2>&1 || true
  else
    pkill -TERM -P "$pid" 2>/dev/null || true
    kill "$pid" 2>/dev/null || true
  fi
}

# ---------- docker services ----------

compose_start() {
  local name="$1"
  ensure_docker
  echo "Starting $name..."
  case "$name" in
    ingest | api) dc up -d --build "$(compose_name "$name")" ;;
    *) dc up -d "$(compose_name "$name")" ;;
  esac
}

compose_stop() {
  local name="$1"
  ensure_docker
  echo "Stopping $name..."
  dc stop "$(compose_name "$name")"
}

compose_running() {
  dc ps --services --filter status=running 2>/dev/null | grep -qx "$(compose_name "$1")"
}

# ---------- web (Angular dev server) ----------

web_listener() {
  [[ -f "$WEB_PID_FILE" ]] || return 0
  sed -n 2p "$WEB_PID_FILE" 2>/dev/null || true
}

web_running() {
  local listener
  listener="$(web_listener)"
  [[ -n "$listener" && "$(port_pid "$WEB_PORT")" == "$listener" ]]
}

# npm script for the web app: real data from the API by default, demo data with WEB_DATA=mock.
web_npm_script() {
  if [[ "${WEB_DATA:-api}" == "mock" ]]; then
    echo "start"
  else
    echo "start:api"
  fi
}

web_start() {
  if web_running; then
    echo "web is already running: http://localhost:$WEB_PORT"
    return 0
  fi
  rm -f "$WEB_PID_FILE"

  local holder
  holder="$(port_pid "$WEB_PORT")"
  if [[ -n "$holder" ]]; then
    echo "Port $WEB_PORT is already used by PID $holder, which this script did not start." >&2
    echo "Free it, or pick another port: WEB_PORT=4300 ./run-app.sh start web" >&2
    return 1
  fi

  if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
    echo "Installing workspace dependencies..."
    npm install
  fi

  local script
  script="$(web_npm_script)"
  echo "Starting web ($script: $([[ $script == start ]] && echo "demo data" || echo "live API data")) on http://localhost:$WEB_PORT (log: $WEB_LOG_FILE)..."
  nohup npm run "$script" --workspace=@energy/web -- --port "$WEB_PORT" --host 0.0.0.0 >"$WEB_LOG_FILE" 2>&1 &
  local launched=$! launcher listener="" waited=0
  launcher="$(native_pid "$launched")"
  while ((waited < WEB_START_TIMEOUT)); do
    listener="$(port_pid "$WEB_PORT")"
    [[ -n "$listener" ]] && break
    # kill -0 takes the MSYS pid; tasklist only knows Windows pids.
    if ! kill -0 "$launched" 2>/dev/null; then
      echo "web exited while starting. Last log lines:" >&2
      tail -n 20 "$WEB_LOG_FILE" >&2
      return 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  if [[ -z "$listener" ]]; then
    echo "web did not open port $WEB_PORT within ${WEB_START_TIMEOUT}s; stopping it." >&2
    kill_tree "$launcher"
    return 1
  fi
  printf '%s\n%s\n' "$launcher" "$listener" >"$WEB_PID_FILE"
  echo "web is up: http://localhost:$WEB_PORT"
}

web_stop() {
  if [[ ! -f "$WEB_PID_FILE" ]]; then
    local holder
    holder="$(port_pid "$WEB_PORT")"
    if [[ -n "$holder" ]]; then
      echo "web is not running from this script; port $WEB_PORT is held by PID $holder (left alone)."
    else
      echo "web is not running."
    fi
    return 0
  fi
  echo "Stopping web..."
  local pid
  while read -r pid; do
    kill_tree "$pid"
  done <"$WEB_PID_FILE"
  rm -f "$WEB_PID_FILE"
  local waited=0
  while [[ -n "$(port_pid "$WEB_PORT")" ]] && ((waited < 10)); do
    sleep 1
    waited=$((waited + 1))
  done
  if [[ -n "$(port_pid "$WEB_PORT")" ]]; then
    echo "Port $WEB_PORT is still in use by PID $(port_pid "$WEB_PORT"); it was not started by this script." >&2
  fi
}

# ---------- sim (simulated meters) ----------

# Arguments for the simulator CLI: real time (--speed 1) so each reading is stamped when it arrives.
sim_args() {
  echo "run --meters ${SIM_METERS:-10} --days ${SIM_DAYS:-1} --speed 1"
}

# PIDs of the node processes running the simulator CLI, one per line (empty when none).
# The launcher's own pid cannot be used: on Windows it exits early while the simulator keeps
# running, which made the watchdog think sim was down and start a new copy every ~40 s.
sim_pids() {
  if $IS_WINDOWS; then
    powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { \$_.CommandLine -match 'src/cli\.ts run --meters' } | ForEach-Object { \$_.ProcessId }" 2>/dev/null | tr -d '\r' || true
  else
    pgrep -f 'src/cli\.ts run --meters' 2>/dev/null || true
  fi
}

sim_running() {
  [[ -n "$(sim_pids)" ]]
}

sim_start() {
  if sim_running; then
    echo "sim is already running (log: $SIM_LOG_FILE)"
    return 0
  fi
  if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
    echo "Installing workspace dependencies..."
    npm install
  fi
  echo "Starting sim ($(sim_args)) against the local broker (log: $SIM_LOG_FILE)..."
  # shellcheck disable=SC2046 # sim_args is a fixed list of words
  nohup npm run dev --workspace=@energy/simulator -- $(sim_args) >"$SIM_LOG_FILE" 2>&1 &
  local launched=$! waited=0
  # Wait for the simulator process itself; give up if the launcher died without starting one.
  while ! sim_running; do
    if ((waited >= 30)) || { ! kill -0 "$launched" 2>/dev/null && ((waited >= 3)); }; then
      echo "sim did not start. Last log lines:" >&2
      tail -n 20 "$SIM_LOG_FILE" >&2
      return 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  echo "sim is up: it publishes a reading per meter about every minute."
}

sim_stop() {
  local pids pid
  pids="$(sim_pids)"
  if [[ -z "$pids" ]]; then
    echo "sim is not running."
    return 0
  fi
  echo "Stopping sim..."
  for pid in $pids; do kill_tree "$pid"; done
}

# ---------- per-service dispatch ----------

svc_start() {
  case "$1" in
    web) web_start ;;
    sim) sim_start ;;
    *) compose_start "$1" ;;
  esac
}

svc_stop() {
  case "$1" in
    web) web_stop ;;
    sim) sim_stop ;;
    *) compose_stop "$1" ;;
  esac
}

svc_running() {
  case "$1" in
    web) web_running ;;
    sim) sim_running ;;
    *) compose_running "$1" ;;
  esac
}

svc_logs() {
  if [[ "$1" == sim ]]; then
    [[ -f "$SIM_LOG_FILE" ]] || die "No sim log yet ($SIM_LOG_FILE)."
    tail -n 100 -f "$SIM_LOG_FILE"
  elif [[ "$1" == web ]]; then
    [[ -f "$WEB_LOG_FILE" ]] || die "No web log yet ($WEB_LOG_FILE)."
    tail -n 100 -f "$WEB_LOG_FILE"
  else
    ensure_docker
    dc logs -f --tail 100 "$(compose_name "$1")"
  fi
}

# Resolve a target into the services it covers, in start order.
targets_for() {
  case "$1" in
    all)
      # SIM=off keeps the simulator out of "all"; naming it (start sim) still works.
      local svc chosen=()
      for svc in "${SERVICES[@]}"; do
        [[ "$svc" == sim && "${SIM:-on}" == off ]] && continue
        chosen+=("$svc")
      done
      echo "${chosen[@]}"
      ;;
    docker) echo "${COMPOSE_SERVICES[@]}" ;;
    *)
      contains "$1" "${SERVICES[@]}" || die "Unknown service '$1'. Valid: ${SERVICES[*]} docker all"
      echo "$1"
      ;;
  esac
}

reverse() {
  local i
  for ((i = $# ; i > 0; i--)); do
    echo "${!i}"
  done
}

# ---------- watchdog ----------

watch_targets() {
  [[ -f "$WATCH_TARGETS_FILE" ]] && cat "$WATCH_TARGETS_FILE" || true
}

watch_add_targets() {
  local svc
  for svc in "$@"; do
    watch_targets | grep -qx "$svc" || echo "$svc" >>"$WATCH_TARGETS_FILE"
  done
}

watch_remove_targets() {
  [[ -f "$WATCH_TARGETS_FILE" ]] || return 0
  local svc remaining
  remaining="$(watch_targets)"
  for svc in "$@"; do
    remaining="$(printf '%s\n' "$remaining" | grep -vx "$svc" || true)"
  done
  printf '%s\n' "$remaining" | grep -v '^$' >"$WATCH_TARGETS_FILE" || : >"$WATCH_TARGETS_FILE"
}

watch_pid() {
  [[ -f "$WATCH_PID_FILE" ]] && cat "$WATCH_PID_FILE" || true
}

watch_running() {
  local pid
  pid="$(watch_pid)"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

# One health pass: restart every watched service that is not running. Docker services are skipped
# (and reported) while Docker itself is down.
watch_once() {
  local svc watched docker_ok=true
  docker_available || docker_ok=false
  watched="$(watch_targets)"
  for svc in "${SERVICES[@]}"; do
    printf '%s\n' "$watched" | grep -qx "$svc" || continue
    svc_running "$svc" && continue
    if contains "$svc" "${COMPOSE_SERVICES[@]}" && ! $docker_ok; then
      echo "$(date '+%F %T') $svc is down but Docker is not running; waiting for Docker."
      continue
    fi
    echo "$(date '+%F %T') $svc is down; restarting."
    svc_start "$svc" || echo "$(date '+%F %T') restart of $svc failed; will retry."
  done
}

watch_loop() {
  echo "$(date '+%F %T') watchdog started (every ${WATCH_INTERVAL}s)."
  while true; do
    sleep "$WATCH_INTERVAL"
    if [[ -z "$(watch_targets)" ]]; then
      echo "$(date '+%F %T') nothing left to watch; watchdog exiting."
      rm -f "$WATCH_PID_FILE"
      return 0
    fi
    # A failing restart (for example a Docker error) must not end the watchdog.
    ( watch_once ) || echo "$(date '+%F %T') health pass failed; will retry."
  done
}

watch_start() {
  if watch_running; then
    return 0
  fi
  [[ -n "$(watch_targets)" ]] || return 0
  nohup bash "$ROOT_DIR/run-app.sh" watch-loop >>"$WATCH_LOG_FILE" 2>&1 &
  echo "$!" >"$WATCH_PID_FILE"
  echo "Watchdog started (restarts stopped services every ${WATCH_INTERVAL}s; log: $WATCH_LOG_FILE)."
}

watch_stop() {
  local pid
  pid="$(watch_pid)"
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  rm -f "$WATCH_PID_FILE"
}

# ---------- actions ----------

do_start() {
  local svc
  preflight_docker start "$1"
  for svc in $(targets_for "$1"); do
    svc_start "$svc"
    watch_add_targets "$svc"
  done
  watch_start
}

do_stop() {
  local svc
  # Un-watch first so the watchdog does not bring the service straight back.
  watch_remove_targets $(targets_for "$1")
  for svc in $(reverse $(targets_for "$1")); do svc_stop "$svc"; done
  [[ -n "$(watch_targets)" ]] || watch_stop
}

do_exit() {
  if [[ -n "${RUN_APP_DRY_RUN:-}" ]]; then
    echo "(dry run) would stop the watchdog and every service"
    return 0
  fi
  watch_stop
  rm -f "$WATCH_TARGETS_FILE"
  do_stop all
  echo "Everything stopped."
}

do_restart() {
  preflight_docker restart "$1"
  do_stop "$1"
  do_start "$1"
}

do_status() {
  local svc state url docker_ok=true
  docker_available || docker_ok=false
  if $docker_ok; then echo "Docker:   running"; else echo "Docker:   NOT running"; fi
  if watch_running; then
    echo "watchdog: running (pid $(watch_pid); watching: $(watch_targets | tr '\n' ' '))"
  else
    echo "watchdog: not running"
  fi
  echo ""
  printf '%-10s %-9s %s\n' SERVICE STATE ADDRESS
  for svc in $(targets_for "$1"); do
    if contains "$svc" "${COMPOSE_SERVICES[@]}" && ! $docker_ok; then
      state="unknown"
    elif svc_running "$svc"; then
      state="running"
    else
      state="stopped"
    fi
    url="-"
    case "$svc" in
      web) url="http://localhost:$WEB_PORT" ;;
      ingest) url="-" ;;
      sim) url="-  (log: $SIM_LOG_FILE)" ;;
      *) url="localhost:$(service_port "$svc")" ;;
    esac
    printf '%-10s %-9s %s\n' "$svc" "$state" "$url"
  done
  $docker_ok || echo "(Docker is not running, so Docker services show as unknown.)"
}

do_logs() {
  [[ "$1" != all && "$1" != docker ]] || die "logs needs one service: ${SERVICES[*]}"
  svc_logs "$(targets_for "$1")"
}

run_action() {
  local action="$1" target="${2:-all}"
  targets_for "$target" >/dev/null
  case "$action" in
    start) do_start "$target" ;;
    stop) do_stop "$target" ;;
    restart) do_restart "$target" ;;
    status) do_status "$target" ;;
    logs) do_logs "$target" ;;
    watch)
      preflight_docker watch "$target"
      watch_add_targets $(targets_for "$target")
      watch_start
      ;;
    watch-loop) watch_loop ;;
    exit) do_exit ;;
    *)
      usage >&2
      return 2
      ;;
  esac
}

# ---------- interactive menu ----------

menu() {
  local action target
  while true; do
    echo ""
    echo "=== Unimation local runner ==="
    PS3="Action: "
    select action in start stop restart status logs exit quit; do
      [[ -n "${action:-}" ]] && break
    done || return 0
    [[ "$action" == quit ]] && return 0 # leaves apps and the watchdog running
    if [[ "$action" == exit ]]; then
      ( run_action exit all ) || echo "(action failed)"
      return 0
    fi
    PS3="Service: "
    select target in all docker "${SERVICES[@]}" back; do
      [[ -n "${target:-}" ]] && break
    done || return 0
    [[ "$target" == back ]] && continue
    # A failed action should not close the menu.
    ( run_action "$action" "$target" ) || echo "(action failed)"
  done
}

# Tests source this file to reach the functions without running anything.
if [[ -n "${RUN_APP_SOURCE_ONLY:-}" ]]; then
  return 0 2>/dev/null || exit 0
fi

if [[ $# -eq 0 ]]; then
  if [[ -t 0 ]]; then
    menu
    exit 0
  fi
  usage >&2
  exit 2
fi

case "$1" in
  -h | --help | help) usage ;;
  *) run_action "$@" ;;
esac
