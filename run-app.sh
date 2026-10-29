#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

WEB_PORT="${WEB_PORT:-4300}"
ANGULAR_PID_FILE="$ROOT_DIR/.app-web.pid"
ANGULAR_LOG_FILE="$ROOT_DIR/.app-web.log"

ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker was not found in PATH."
    exit 1
  fi

  if ! docker info >/dev/null 2>&1; then
    echo "Docker is not running. Start Docker Desktop or the Docker daemon, then try again."
    exit 1
  fi

  if ! docker compose version >/dev/null 2>&1; then
    echo "Docker Compose is not available. Please install the Docker Compose plugin."
    exit 1
  fi
}

start_all() {
  ensure_docker
  echo "Starting Docker services..."
  docker compose up -d --build
  echo "Docker stack started."
}

stop_all() {
  ensure_docker
  echo "Stopping Docker services..."
  docker compose down --remove-orphans
  echo "Docker stack stopped."
}

restart_all() {
  ensure_docker
  echo "Restarting Docker services..."
  docker compose down --remove-orphans
  docker compose up -d --build
  echo "Docker stack restarted."
}

start_service() {
  local service="$1"
  ensure_docker
  echo "Starting $service..."
  docker compose up -d "$service"
}

stop_service() {
  local service="$1"
  ensure_docker
  echo "Stopping $service..."
  docker compose stop "$service"
}

restart_service() {
  local service="$1"
  ensure_docker
  echo "Restarting $service..."
  docker compose restart "$service"
}

start_web() {
  if [[ -f "$ANGULAR_PID_FILE" ]]; then
    local existing_pid
    existing_pid="$(cat "$ANGULAR_PID_FILE" 2>/dev/null || true)"
    if [[ -n "$existing_pid" ]] && kill -0 "$existing_pid" 2>/dev/null; then
      echo "Angular app is already running with PID $existing_pid."
      return 0
    fi
    rm -f "$ANGULAR_PID_FILE"
  fi

  if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
    echo "Installing workspace dependencies..."
    npm install
  fi

  echo "Starting Angular app on http://localhost:$WEB_PORT"
  npm run start --workspace=@energy/web -- --port "$WEB_PORT" --host 0.0.0.0 >"$ANGULAR_LOG_FILE" 2>&1 &
  local pid=$!
  echo "$pid" > "$ANGULAR_PID_FILE"
  echo "Angular app started in background with PID $pid."
  sleep 2
  tail -n 20 "$ANGULAR_LOG_FILE"
}

stop_web() {
  if [[ -f "$ANGULAR_PID_FILE" ]]; then
    local pid
    pid="$(cat "$ANGULAR_PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" || true
      sleep 2
      kill -9 "$pid" 2>/dev/null || true
      echo "Angular app stopped."
    fi
    rm -f "$ANGULAR_PID_FILE"
  else
    echo "Angular app is not running."
  fi
}

restart_web() {
  stop_web
  start_web
}

show_status() {
  echo "=== Docker status ==="
  if docker info >/dev/null 2>&1; then
    docker compose ps || true
  else
    echo "Docker is not running."
  fi

  echo ""
  echo "=== Angular status ==="
  if [[ -f "$ANGULAR_PID_FILE" ]]; then
    local pid
    pid="$(cat "$ANGULAR_PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      echo "Angular app is running with PID $pid."
      echo "URL: http://localhost:$WEB_PORT"
    else
      echo "Angular app PID file exists but the process is not running."
      rm -f "$ANGULAR_PID_FILE"
    fi
  else
    echo "Angular app is not running."
  fi
}

show_menu() {
  while true; do
    echo ""
    echo "=== Local app runner ==="
    echo "A) Start"
    echo "B) Stop"
    echo "C) Restart"
    echo ""
    echo "-- Service groups --"
    echo "1) All"
    echo "2) Mongo"
    echo "3) Mosquitto"
    echo "4) Node-RED"
    echo "5) Angular web app"
    echo "6) Show status"
    echo "7) Exit"
    printf "Select an option: "
    read -r choice

    case "$choice" in
      A|a) echo "Select target: 1=All 2=Mongo 3=Mosquitto 4=Node-RED 5=Angular"; printf "Target: "; read -r target; case "$target" in 1) start_all ;; 2) start_service mongo ;; 3) start_service mosquitto ;; 4) start_service "node-red" ;; 5) start_web ;; *) echo "Invalid target." ;; esac ;;
      B|b) echo "Select target: 1=All 2=Mongo 3=Mosquitto 4=Node-RED 5=Angular"; printf "Target: "; read -r target; case "$target" in 1) stop_all ;; 2) stop_service mongo ;; 3) stop_service mosquitto ;; 4) stop_service "node-red" ;; 5) stop_web ;; *) echo "Invalid target." ;; esac ;;
      C|c) echo "Select target: 1=All 2=Mongo 3=Mosquitto 4=Node-RED 5=Angular"; printf "Target: "; read -r target; case "$target" in 1) restart_all ;; 2) restart_service mongo ;; 3) restart_service mosquitto ;; 4) restart_service "node-red" ;; 5) restart_web ;; *) echo "Invalid target." ;; esac ;;
      1) start_all ;;
      2) start_service mongo ;;
      3) start_service mosquitto ;;
      4) start_service "node-red" ;;
      5) start_web ;;
      6) show_status ;;
      7) exit 0 ;;
      *) echo "Invalid option. Please choose A/B/C or 1-7." ;;
    esac
  done
}

case "${1:-menu}" in
  start) start_all ;;
  stop) stop_all ;;
  restart) restart_all ;;
  mongo-start) start_service mongo ;;
  mongo-stop) stop_service mongo ;;
  mongo-restart) restart_service mongo ;;
  mosquitto-start) start_service mosquitto ;;
  mosquitto-stop) stop_service mosquitto ;;
  mosquitto-restart) restart_service mosquitto ;;
  nodered-start) start_service "node-red" ;;
  nodered-stop) stop_service "node-red" ;;
  nodered-restart) restart_service "node-red" ;;
  web-start) start_web ;;
  web-stop) stop_web ;;
  web-restart) restart_web ;;
  status) show_status ;;
  menu|*) show_menu ;;
 esac
