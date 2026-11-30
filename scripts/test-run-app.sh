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

# --- The simulator is gone: Node-RED's "Auto traffic" tab sends the test packets ---
t_sim_is_not_a_service() {
  [[ " $(targets_for all) " != *" sim "* ]]
}

t_asking_for_sim_is_refused() {
  ! (targets_for sim) >/dev/null 2>&1
}

t_usage_does_not_mention_the_simulator() {
  [[ "$(usage)" != *[Ss]imulat* && "$(usage)" != *" sim "* ]]
}

t_watchdog_ignores_a_leftover_sim_entry() {
  reset
  printf 'sim
web
' >"$WATCH_TARGETS_FILE"
  UP=" "
  watch_once >/dev/null
  [[ "${STARTED[*]}" == "web" ]]
}

# --- Mosquitto is gone: Node-RED hosts the broker; the Mongo browser UI is a service ---
t_mosquitto_is_not_a_service() {
  [[ " $(targets_for all) " != *" mosquitto "* ]]
}

t_asking_for_mosquitto_is_refused() {
  ! (targets_for mosquitto) >/dev/null 2>&1
}

t_usage_does_not_mention_mosquitto() {
  [[ "$(usage)" != *[Mm]osquitto* ]]
}

t_mongo_browser_ui_is_part_of_all_and_docker() {
  [[ " $(targets_for all) " == *" mongoui "* && " $(targets_for docker) " == *" mongoui "* ]]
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
check "sim is not a service" t_sim_is_not_a_service
check "asking for sim is refused" t_asking_for_sim_is_refused
check "usage does not mention the simulator" t_usage_does_not_mention_the_simulator
check "watchdog ignores a leftover sim entry" t_watchdog_ignores_a_leftover_sim_entry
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
