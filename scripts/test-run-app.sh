#!/usr/bin/env bash
# Tests for run-app.sh supervision logic. Sources the runner without dispatching and stubs the
# service functions, so no Docker or Angular process is touched.
#   bash scripts/test-run-app.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

export RUN_APP_SOURCE_ONLY=1
export RUN_APP_STATE_DIR="$WORK"
# shellcheck source=../run-app.sh
source "$ROOT/run-app.sh"
set +e +u

PASS=0
FAIL=0
check() {
  local name="$1"
  shift
  if "$@"; then
    PASS=$((PASS + 1))
    echo "ok   - $name"
  else
    FAIL=$((FAIL + 1))
    echo "FAIL - $name"
  fi
}

# --- stubs: record starts, simulate which services are up ---
STARTED=()
UP=" "
svc_start() { STARTED+=("$1"); UP="$UP$1 "; }
svc_stop() { UP="${UP/ $1 / }"; }
svc_running() { [[ "$UP" == *" $1 "* ]]; }
docker_available() { return "${DOCKER_STUB_RC:-0}"; }
reset() { STARTED=(); UP=" "; rm -f "$WATCH_TARGETS_FILE"; DOCKER_STUB_RC=0; }

t_restarts_only_stopped_services() {
  reset
  watch_add_targets mongo api web
  UP=" mongo web "
  watch_once >/dev/null
  [[ "${STARTED[*]}" == "api" ]]
}

t_running_services_untouched() {
  reset
  watch_add_targets mongo web
  UP=" mongo web "
  watch_once >/dev/null
  [[ ${#STARTED[@]} -eq 0 ]]
}

t_removed_target_is_not_resurrected() {
  reset
  watch_add_targets mongo web
  watch_remove_targets web
  UP=" "
  watch_once >/dev/null
  [[ "${STARTED[*]}" == "mongo" ]]
}

t_skips_docker_services_when_docker_down() {
  reset
  watch_add_targets mongo web
  UP=" "
  DOCKER_STUB_RC=1
  watch_once >/dev/null
  [[ "${STARTED[*]}" == "web" ]]
}

t_start_refuses_when_docker_down() {
  reset
  DOCKER_STUB_RC=1
  ! (preflight_docker start all) >/dev/null 2>&1
}

t_start_web_only_does_not_need_docker() {
  reset
  DOCKER_STUB_RC=1
  (preflight_docker start web) >/dev/null 2>&1
}

t_status_reports_docker_and_watchdog() {
  reset
  UP=" mongo "
  local out
  out="$(do_status all 2>&1)"
  [[ "$out" == *"Docker"* && "$out" == *"watchdog"* ]]
}

t_exit_action_is_accepted() {
  # `exit` must be a known action (stops everything, then quits).
  local out
  out="$(RUN_APP_DRY_RUN=1 run_action exit all 2>&1)"
  [[ "$out" != *"Usage:"* ]]
}

t_web_uses_real_api_data_by_default() {
  [[ "$(WEB_DATA= web_npm_script)" == "start:api" ]]
}

t_web_mock_mode_on_request() {
  [[ "$(WEB_DATA=mock web_npm_script)" == "start" ]]
}

t_sim_is_part_of_all_by_default() {
  [[ " $(SIM= targets_for all) " == *" sim "* ]]
}

t_sim_off_leaves_it_out() {
  [[ " $(SIM=off targets_for all) " != *" sim "* ]]
}

t_sim_can_still_be_started_by_name_when_off() {
  [[ "$(SIM=off targets_for sim)" == "sim" ]]
}

t_sim_starts_last_so_ingest_is_listening() {
  local all
  all="$(SIM= targets_for all)"
  [[ "${all##* }" == "sim" ]]
}

t_sim_streams_a_small_fleet_in_real_time() {
  local args
  args="$(SIM_METERS= SIM_DAYS= sim_args)"
  [[ "$args" == "run --meters 10 --days 1 --speed 1" ]]
}

t_sim_size_is_configurable() {
  [[ "$(SIM_METERS=4 SIM_DAYS=2 sim_args)" == "run --meters 4 --days 2 --speed 1" ]]
}

t_sim_does_not_need_docker() {
  reset
  DOCKER_STUB_RC=1
  (preflight_docker start sim) >/dev/null 2>&1
}

t_watchdog_restarts_a_stopped_sim() {
  reset
  watch_add_targets sim
  UP=" "
  watch_once >/dev/null
  [[ "${STARTED[*]}" == "sim" ]]
}

# --- sim detection: ask which simulator processes exist; never trust a launcher pid ---
# (On Windows the launcher exits early while the simulator keeps running, which made the watchdog
# start a new simulator every ~40 s.)
t_sim_counts_as_running_when_a_simulator_process_exists_even_with_a_stale_pid_file() {
  SIM_PID_FILE="$WORK/.app-sim.pid"
  echo 999999 >"$SIM_PID_FILE"
  sim_pids() { echo 77; }
  sim_running
}

t_sim_is_not_running_without_a_simulator_process() {
  SIM_PID_FILE="$WORK/.app-sim.pid"
  echo 4242 >"$SIM_PID_FILE"
  sim_pids() { :; }
  ! sim_running
}

# The stubs below run in subshells (command substitution, background job), so they report through
# a marker file instead of shell variables.
t_sim_start_never_launches_a_second_copy() {
  rm -f "$WORK/launched"
  sim_pids() { echo 77; }
  nohup() { touch "$WORK/launched"; }
  local out
  out="$(sim_start 2>&1)"
  unset -f nohup
  [[ ! -e "$WORK/launched" && "$out" == *"already running"* ]]
}

t_sim_start_launches_once_and_waits_for_the_process() {
  rm -f "$WORK/launched"
  # No simulator until the launcher ran; then it shows up.
  sim_pids() { [[ -e "$WORK/launched" ]] && echo 55; return 0; }
  nohup() { touch "$WORK/launched"; }
  sleep() { :; }
  local out rc
  out="$(sim_start 2>&1)"; rc=$?
  unset -f nohup sleep
  [[ $rc -eq 0 && -e "$WORK/launched" && "$out" == *"sim is up"* ]]
}

t_sim_start_gives_up_when_the_launcher_dies_without_a_simulator() {
  rm -f "$WORK/launched"
  sim_pids() { :; }
  nohup() { :; }
  sleep() { :; }
  local out rc
  out="$(sim_start 2>&1)"; rc=$?
  unset -f nohup sleep
  [[ $rc -ne 0 && "$out" == *"sim did not start"* ]]
}

t_sim_stop_ends_every_simulator_process() {
  SIM_PID_FILE="$WORK/.app-sim.pid"
  KILLED=()
  sim_pids() { printf '11\n22\n'; }
  kill_tree() { KILLED+=("$1"); }
  sim_stop >/dev/null
  [[ "${KILLED[*]}" == "11 22" ]]
}

# --- Mosquitto is gone: Node-RED hosts the broker; the Mongo browser UI is a service ---
t_mosquitto_is_not_a_service() {
  [[ " $(SIM= targets_for all) " != *" mosquitto "* ]]
}

t_asking_for_mosquitto_is_refused() {
  ! (targets_for mosquitto) >/dev/null 2>&1
}

t_usage_does_not_mention_mosquitto() {
  [[ "$(usage)" != *[Mm]osquitto* ]]
}

t_mongo_browser_ui_is_part_of_all_and_docker() {
  [[ " $(SIM= targets_for all) " == *" mongoui "* && " $(targets_for docker) " == *" mongoui "* ]]
}

t_mongo_browser_ui_runs_as_the_mongo_express_container() {
  [[ "$(compose_name mongoui)" == "mongo-express" ]]
}

t_mongo_browser_ui_asks_for_a_password() {
  local compose="$ROOT/docker-compose.yml"
  grep -q 'ME_CONFIG_BASICAUTH: "true"' "$compose"     && grep -q 'ME_CONFIG_BASICAUTH_USERNAME: ${MONGO_EXPRESS_USER:-' "$compose"     && grep -q 'ME_CONFIG_BASICAUTH_PASSWORD: ${MONGO_EXPRESS_PASSWORD:-' "$compose"     && ! grep -q 'ME_CONFIG_BASICAUTH: "false"' "$compose"     && grep -q '^MONGO_EXPRESS_USER=' "$ROOT/.env.example"     && grep -q '^MONGO_EXPRESS_PASSWORD=' "$ROOT/.env.example"
}

t_mongo_browser_ui_needs_docker() {
  reset
  DOCKER_STUB_RC=1
  ! (preflight_docker start mongoui) >/dev/null 2>&1
}

t_watchdog_ignores_a_leftover_mosquitto_entry() {
  reset
  printf 'mosquitto
web
' >"$WATCH_TARGETS_FILE"
  UP=" "
  watch_once >/dev/null
  [[ "${STARTED[*]}" == "web" ]]
}

check "watchdog restarts only stopped services" t_restarts_only_stopped_services
check "watchdog leaves running services alone" t_running_services_untouched
check "removed target is not resurrected" t_removed_target_is_not_resurrected
check "watchdog skips Docker services while Docker is down" t_skips_docker_services_when_docker_down
check "start is refused when Docker is down" t_start_refuses_when_docker_down
check "start web does not need Docker" t_start_web_only_does_not_need_docker
check "status reports Docker and watchdog" t_status_reports_docker_and_watchdog
check "exit action is accepted" t_exit_action_is_accepted
check "web runs on real API data by default" t_web_uses_real_api_data_by_default
check "WEB_DATA=mock runs the web app on demo data" t_web_mock_mode_on_request
check "sim is part of 'all' by default" t_sim_is_part_of_all_by_default
check "SIM=off leaves sim out of 'all'" t_sim_off_leaves_it_out
check "sim can still be started by name when SIM=off" t_sim_can_still_be_started_by_name_when_off
check "sim starts last, after ingest" t_sim_starts_last_so_ingest_is_listening
check "sim streams a small fleet in real time" t_sim_streams_a_small_fleet_in_real_time
check "sim size is configurable" t_sim_size_is_configurable
check "sim does not need Docker" t_sim_does_not_need_docker
check "watchdog restarts a stopped sim" t_watchdog_restarts_a_stopped_sim
check "sim is running when a simulator process exists, even with a stale pid file" t_sim_counts_as_running_when_a_simulator_process_exists_even_with_a_stale_pid_file
check "sim is not running without a simulator process" t_sim_is_not_running_without_a_simulator_process
check "sim start never launches a second copy" t_sim_start_never_launches_a_second_copy
check "sim start launches once and waits for the process" t_sim_start_launches_once_and_waits_for_the_process
check "sim start gives up when no simulator appears" t_sim_start_gives_up_when_the_launcher_dies_without_a_simulator
check "sim stop ends every simulator process" t_sim_stop_ends_every_simulator_process
check "mosquitto is not a service" t_mosquitto_is_not_a_service
check "asking for mosquitto is refused" t_asking_for_mosquitto_is_refused
check "usage does not mention mosquitto" t_usage_does_not_mention_mosquitto
check "mongo browser UI is part of 'all' and 'docker'" t_mongo_browser_ui_is_part_of_all_and_docker
check "mongo browser UI is the mongo-express container" t_mongo_browser_ui_runs_as_the_mongo_express_container
check "mongo browser UI asks for a password" t_mongo_browser_ui_asks_for_a_password
check "mongo browser UI needs Docker" t_mongo_browser_ui_needs_docker
check "watchdog ignores a leftover mosquitto entry" t_watchdog_ignores_a_leftover_mosquitto_entry

echo ""
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
