#!/data/data/com.termux/files/usr/bin/bash
# Kleeblatt HTTPS-Zugang über zrok (kostenlos, ohne Router-Einstellungen).
#
# Aufrufe im Projektordner:
#   bash scripts/https.sh setup     Einmalig einrichten (fragt nach Konto-Token)
#   bash scripts/https.sh start     Server und Tunnel im Hintergrund starten
#   bash scripts/https.sh stop      Beides wieder beenden
#   bash scripts/https.sh status    Zustand und Internetadresse anzeigen
#   bash scripts/https.sh url       Nur die Internetadresse ausgeben
#
# Der zrok-Konto-Token wird nicht in diesem Projekt gespeichert, sondern nur
# von "zrok2 enable" in ~/.zrok2 abgelegt. In .https.conf stehen nur der
# gewählte Name, die zrok-Domain und der Port.

set -u

SCRIPT_PATH="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)/$(basename "${BASH_SOURCE[0]:-$0}")"
PROJECT_DIR="$(cd "$(dirname "$SCRIPT_PATH")/.." && pwd)"
CONF_FILE="$PROJECT_DIR/.https.conf"
DATA_DIR="$PROJECT_DIR/data"
SERVER_PID_FILE="$DATA_DIR/kleeblatt-server.pid"
SERVER_WATCH_PID_FILE="$DATA_DIR/kleeblatt-server-watchdog.pid"
SERVER_LOG="$DATA_DIR/kleeblatt-server.log"
TUNNEL_PID_FILE="$DATA_DIR/kleeblatt-tunnel.pid"
TUNNEL_CHILD_PID_FILE="$DATA_DIR/kleeblatt-tunnel-child.pid"
TUNNEL_WATCH_PID_FILE="$DATA_DIR/kleeblatt-tunnel-watchdog.pid"
TUNNEL_LOG="$DATA_DIR/kleeblatt-tunnel.log"

ZROK_NAME=""
ZROK_DOMAIN="shares.zrok.io"
if [ -f "$CONF_FILE" ]; then
  # shellcheck disable=SC1090
  . "$CONF_FILE"
fi
ZROK_DOMAIN="${ZROK_DOMAIN:-shares.zrok.io}"

find_python() {
  if [ -n "${KLEEBLATT_PYTHON:-}" ] && [ -x "${KLEEBLATT_PYTHON}" ]; then
    printf '%s\n' "${KLEEBLATT_PYTHON}"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    command -v python3
    return 0
  fi
  if command -v python >/dev/null 2>&1; then
    command -v python
    return 0
  fi
  if [ -n "${PREFIX:-}" ] && [ -x "$PREFIX/bin/python" ]; then
    printf '%s\n' "$PREFIX/bin/python"
    return 0
  fi
  return 1
}

PYTHON_BIN="$(find_python || true)"
PORT_VALUE="${KLEEBLATT_PORT:-${PORT:-8080}}"

# Wächter für Server und Tunnel: Sie prüfen alle 30 Sekunden. Antworten der
# lokale Server oder die öffentliche Adresse dreimal hintereinander nicht,
# wird der Server bzw. zrok2 neu gestartet.
WATCHDOG_INTERVAL="${KLEEBLATT_WATCHDOG_INTERVAL:-30}"
WATCHDOG_FAILS="${KLEEBLATT_WATCHDOG_FAILS:-3}"

require_python() {
  if [ -z "$PYTHON_BIN" ]; then
    echo "Python wurde nicht gefunden. Bitte in Termux ausführen: pkg install -y python"
    exit 1
  fi
}

current_port() {
  printf '%s\n' "${KLEEBLATT_PORT:-${PORT:-8080}}"
}

public_base_url() {
  if [ -n "${KLEEBLATT_PUBLIC_BASE_URL:-}" ]; then
    printf '%s\n' "${KLEEBLATT_PUBLIC_BASE_URL%/}"
  else
    printf 'https://%s.%s\n' "$ZROK_NAME" "$ZROK_DOMAIN"
  fi
}

local_health() {
  "$PYTHON_BIN" - "$1" <<'PY'
import sys
import urllib.request

port = sys.argv[1]
try:
    with urllib.request.urlopen("http://127.0.0.1:{}/api/health".format(port), timeout=2) as response:
        sys.exit(0 if response.status == 200 else 1)
except Exception:
    sys.exit(1)
PY
}

remote_health() {
  "$PYTHON_BIN" - "$1" <<'PY'
import sys
import urllib.request

url = sys.argv[1].rstrip("/") + "/api/health"
request = urllib.request.Request(
    url,
    headers={"skip_zrok_interstitial": "1", "User-Agent": "Kleeblatt-Check"},
)
try:
    with urllib.request.urlopen(request, timeout=6) as response:
        sys.exit(0 if response.status == 200 else 1)
except Exception:
    sys.exit(1)
PY
}

wait_for_remote() {
  local url="$1"
  local tries="${KLEEBLATT_WAIT_TRIES:-20}"
  local i=0
  while [ "$i" -lt "$tries" ]; do
    if remote_health "$url"; then
      return 0
    fi
    i=$((i + 1))
    sleep 3
  done
  return 1
}

start_server_bg() {
  local port
  port="$(current_port)"
  if local_health "$port"; then
    echo "Kleeblatt läuft bereits auf Port $port."
    return 0
  fi
  mkdir -p "$DATA_DIR"
  echo "Starte Kleeblatt auf Port $port ..."
  (
    cd "$PROJECT_DIR" || exit 1
    PORT="$port" nohup "$PYTHON_BIN" server.py >> "$SERVER_LOG" 2>&1 &
    echo $! > "$SERVER_PID_FILE"
  )
  local i=0
  while [ "$i" -lt 20 ]; do
    if local_health "$port"; then
      echo "Kleeblatt läuft."
      return 0
    fi
    i=$((i + 1))
    sleep 0.5
  done
  echo "Kleeblatt konnte nicht gestartet werden. Protokoll: $SERVER_LOG"
  tail -n 5 "$SERVER_LOG" 2>/dev/null || true
  return 1
}

stop_server() {
  if [ ! -f "$SERVER_PID_FILE" ]; then
    return 0
  fi
  local pid
  pid="$(cat "$SERVER_PID_FILE" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    local i=0
    while [ "$i" -lt 10 ] && kill -0 "$pid" 2>/dev/null; do
      i=$((i + 1))
      sleep 0.3
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
    echo "Kleeblatt gestoppt."
  fi
  rm -f "$SERVER_PID_FILE"
}

start_server_watchdog_bg() {
  if [ -f "$SERVER_WATCH_PID_FILE" ]; then
    local old_pid
    old_pid="$(cat "$SERVER_WATCH_PID_FILE" 2>/dev/null || true)"
    if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
      return 0
    fi
  fi
  mkdir -p "$DATA_DIR"
  rm -f "$SERVER_WATCH_PID_FILE"
  nohup bash "$SCRIPT_PATH" _watch_server >> "$SERVER_LOG" 2>&1 &
  echo $! > "$SERVER_WATCH_PID_FILE"
}

stop_server_watchdog() {
  if [ ! -f "$SERVER_WATCH_PID_FILE" ]; then
    return 0
  fi
  local pid
  pid="$(cat "$SERVER_WATCH_PID_FILE" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    local i=0
    while [ "$i" -lt 10 ] && kill -0 "$pid" 2>/dev/null; do
      i=$((i + 1))
      sleep 0.3
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
  fi
  rm -f "$SERVER_WATCH_PID_FILE"
}

watch_server_loop() {
  # Läuft im Hintergrund und startet Kleeblatt neu, wenn der lokale Server
  # nicht mehr antwortet.
  local sleeper="" fails=0 port
  trap 'if [ -n "$sleeper" ]; then kill "$sleeper" 2>/dev/null || true; fi; exit 0' TERM INT
  port="$(current_port)"
  echo "[$(date '+%d.%m.%Y %H:%M:%S')] Server-Wächter aktiv: prüft 127.0.0.1:$port alle ${WATCHDOG_INTERVAL} Sekunden."
  while true; do
    sleep "$WATCHDOG_INTERVAL" &
    sleeper=$!
    wait "$sleeper" 2>/dev/null || true
    sleeper=""
    if local_health "$port"; then
      if [ "$fails" -gt 0 ]; then
        echo "[$(date '+%d.%m.%Y %H:%M:%S')] Kleeblatt antwortet wieder."
      fi
      fails=0
      continue
    fi
    fails=$((fails + 1))
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] Kleeblatt antwortet nicht lokal ($fails/$WATCHDOG_FAILS)."
    if [ "$fails" -lt "$WATCHDOG_FAILS" ]; then
      continue
    fi
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] Server-Wächter startet Kleeblatt neu."
    fails=0
    stop_server
    start_server_bg
  done
}

watchdog_loop() {
  # Prüft die öffentliche Adresse, solange zrok2 mit der PID $1 läuft.
  # Scheitert die Prüfung WATCHDOG_FAILS-mal hintereinander, wird zrok2 beendet.
  local child="$1"
  local sleeper="" fails=0 url port
  trap 'if [ -n "$sleeper" ]; then kill "$sleeper" 2>/dev/null || true; fi; exit 0' TERM INT
  port="$(current_port)"
  url="$(public_base_url)"
  while kill -0 "$child" 2>/dev/null; do
    sleep "$WATCHDOG_INTERVAL" &
    sleeper=$!
    wait "$sleeper" 2>/dev/null || true
    sleeper=""
    if ! kill -0 "$child" 2>/dev/null; then
      break
    fi
    if ! local_health "$port"; then
      # Ohne lokalen Server kann der Tunnel nichts liefern; kein Neustart.
      continue
    fi
    if remote_health "$url"; then
      if [ "$fails" -gt 0 ]; then
        echo "[$(date '+%d.%m.%Y %H:%M:%S')] Öffentliche Adresse antwortet wieder."
      fi
      fails=0
      continue
    fi
    fails=$((fails + 1))
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] Öffentliche Adresse antwortet nicht ($fails/$WATCHDOG_FAILS)."
    if [ "$fails" -lt "$WATCHDOG_FAILS" ]; then
      continue
    fi
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] Wächter startet zrok2 neu."
    kill "$child" 2>/dev/null || true
    sleep 3 &
    sleeper=$!
    wait "$sleeper" 2>/dev/null || true
    sleeper=""
    kill -9 "$child" 2>/dev/null || true
    break
  done
}

release_share_name() {
  # Entfernt einen alten Tunnel, der den Namen noch belegt. Das passiert,
  # wenn zrok2 nicht sauber beendet wurde. Fehler sind harmlos.
  if [ -z "$ZROK_NAME" ] || ! command -v zrok2 >/dev/null 2>&1; then
    return 0
  fi
  if zrok2 delete share "public:$ZROK_NAME" >/dev/null 2>&1; then
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] Alter Tunnel für public:$ZROK_NAME wurde freigegeben."
  fi
}

supervise_loop() {
  # Läuft im Hintergrund und startet zrok2 nach einem Absturz neu.
  if ! command -v zrok2 >/dev/null 2>&1; then
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] zrok2 wurde nicht gefunden."
    exit 1
  fi
  local child="" watchdog="" pause=5 started_at finished_at ran
  trap 'if [ -n "$child" ]; then kill "$child" 2>/dev/null || true; fi; if [ -n "$watchdog" ]; then kill "$watchdog" 2>/dev/null || true; fi; rm -f "$TUNNEL_CHILD_PID_FILE" "$TUNNEL_WATCH_PID_FILE"; exit 0' TERM INT
  echo "[$(date '+%d.%m.%Y %H:%M:%S')] Wächter aktiv: prüft $(public_base_url) alle ${WATCHDOG_INTERVAL} Sekunden."
  while true; do
    release_share_name
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] Starte zrok2 für public:$ZROK_NAME ..."
    started_at="$(date +%s)"
    zrok2 share public --headless "$KLEEBLATT_TUNNEL_TARGET" -n "public:$ZROK_NAME" &
    child=$!
    echo "$child" > "$TUNNEL_CHILD_PID_FILE"
    watchdog_loop "$child" &
    watchdog=$!
    echo "$watchdog" > "$TUNNEL_WATCH_PID_FILE"
    wait "$child" 2>/dev/null || true
    finished_at="$(date +%s)"
    ran=$((finished_at - started_at))
    child=""
    kill "$watchdog" 2>/dev/null || true
    wait "$watchdog" 2>/dev/null || true
    rm -f "$TUNNEL_WATCH_PID_FILE"
    watchdog=""
    if [ "$ran" -ge 60 ]; then
      pause=5
    fi
    echo "[$(date '+%d.%m.%Y %H:%M:%S')] zrok2 wurde beendet. Neuer Versuch in $pause Sekunden ..."
    sleep "$pause"
    if [ "$ran" -lt 60 ]; then
      pause=$((pause * 2))
      if [ "$pause" -gt 60 ]; then
        pause=60
      fi
    fi
  done
}

start_tunnel_bg() {
  if [ -z "$ZROK_NAME" ]; then
    echo "HTTPS ist noch nicht eingerichtet. Einmalig ausführen: bash scripts/https.sh setup"
    return 1
  fi
  if ! command -v zrok2 >/dev/null 2>&1; then
    echo "zrok2 ist nicht installiert. Bitte ausführen: pkg install -y zrok2"
    return 1
  fi
  if [ -f "$TUNNEL_PID_FILE" ]; then
    local old_pid
    old_pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
    if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
      echo "HTTPS-Tunnel läuft bereits."
      return 0
    fi
  fi
  mkdir -p "$DATA_DIR"
  rm -f "$TUNNEL_PID_FILE" "$TUNNEL_CHILD_PID_FILE"
  local port
  port="$(current_port)"
  KLEEBLATT_TUNNEL_TARGET="http://127.0.0.1:$port" \
    ZROK_NAME="$ZROK_NAME" \
    TUNNEL_CHILD_PID_FILE="$TUNNEL_CHILD_PID_FILE" \
    nohup bash "$SCRIPT_PATH" _supervise >> "$TUNNEL_LOG" 2>&1 &
  echo $! > "$TUNNEL_PID_FILE"
  sleep 1
  local pid
  pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    echo "HTTPS-Tunnel konnte nicht gestartet werden. Protokoll: $TUNNEL_LOG"
    tail -n 5 "$TUNNEL_LOG" 2>/dev/null || true
    return 1
  fi
  echo "HTTPS-Tunnel gestartet."
  return 0
}

stop_tunnel() {
  if [ ! -f "$TUNNEL_PID_FILE" ]; then
    echo "HTTPS-Tunnel läuft nicht (oder wurde nicht über dieses Skript gestartet)."
    return 0
  fi
  local pid
  pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    local i=0
    while [ "$i" -lt 10 ] && kill -0 "$pid" 2>/dev/null; do
      i=$((i + 1))
      sleep 0.3
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
  fi
  if [ -f "$TUNNEL_CHILD_PID_FILE" ]; then
    local child
    child="$(cat "$TUNNEL_CHILD_PID_FILE" 2>/dev/null || true)"
    if [ -n "$child" ] && kill -0 "$child" 2>/dev/null; then
      kill "$child" 2>/dev/null || true
    fi
  fi
  rm -f "$TUNNEL_PID_FILE" "$TUNNEL_CHILD_PID_FILE" "$TUNNEL_WATCH_PID_FILE"
  echo "HTTPS-Tunnel gestoppt."
}

ensure_zrok2() {
  if command -v zrok2 >/dev/null 2>&1; then
    return 0
  fi
  if command -v pkg >/dev/null 2>&1; then
    echo "zrok2 wird installiert (einmalig, ca. 20 MB) ..."
    if pkg install -y zrok2; then
      return 0
    fi
  fi
  echo "zrok2 ist nicht installiert. Bitte in Termux ausführen:"
  echo "  pkg update && pkg install -y zrok2"
  return 1
}

valid_name() {
  case "$1" in
    ""|-*|*-|*[!a-z0-9-]*) return 1 ;;
  esac
  local length="${#1}"
  [ "$length" -ge 3 ] && [ "$length" -le 63 ]
}

suggest_name() {
  if [ -n "$ZROK_NAME" ]; then
    printf '%s\n' "$ZROK_NAME"
    return 0
  fi
  local suffix=""
  if [ -n "$PYTHON_BIN" ]; then
    suffix="$("$PYTHON_BIN" -c 'import secrets, string; alphabet = string.ascii_lowercase + string.digits; print("".join(secrets.choice(alphabet) for _ in range(4)))' 2>/dev/null || true)"
  fi
  if [ -z "$suffix" ]; then
    suffix="$RANDOM"
  fi
  printf 'kleeblatt-%s\n' "$suffix"
}

name_domain() {
  # Gibt die Domain eines reservierten Namens aus (bei zrok.io z. B.
  # shares.zrok.io). Liefert 1, wenn der Name nicht im Konto liegt.
  local target="$1"
  local names_json=""
  if ! names_json="$(zrok2 list names -n public --json 2>/dev/null)"; then
    return 1
  fi
  printf '%s' "$names_json" | "$PYTHON_BIN" -c '
import json
import re
import sys

target = sys.argv[1]
try:
    names = json.load(sys.stdin)
except Exception:
    sys.exit(1)
if not isinstance(names, list):
    sys.exit(1)
for item in names:
    if not isinstance(item, dict) or item.get("name") != target:
        continue
    domain = str(item.get("namespaceName") or "").strip().lower().rstrip(".")
    if (
        len(domain) <= 253
        and "." in domain
        and re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", domain)
    ):
        print(domain)
    sys.exit(0)
sys.exit(1)
' "$target"
}

cmd_setup() {
  require_python
  ensure_zrok2 || exit 1

  local setup_port="${PORT:-${KLEEBLATT_PORT:-8080}}"
  echo ""
  echo "Kleeblatt: HTTPS-Adresse über zrok einrichten"
  echo "---------------------------------------------"

  if [ ! -f "$HOME/.zrok2/environment.json" ]; then
    echo "Schritt 1: zrok-Konto verbinden"
    echo "Öffne im Browser https://myzrok.io/ , lege ein kostenloses Konto an und"
    echo "kopiere den Konto-Token aus dem API-Konsolen-Assistenten."
    if [ -n "${KLEEBLATT_ZROK_TOKEN:-}" ]; then
      ZROK_TOKEN="$KLEEBLATT_ZROK_TOKEN"
    else
      printf 'zrok-Konto-Token (wird nicht angezeigt): '
      IFS= read -r -s ZROK_TOKEN || true
      printf '\n'
    fi
    ZROK_TOKEN="$(printf '%s' "${ZROK_TOKEN:-}" | tr -d '[:space:]')"
    if [ -z "$ZROK_TOKEN" ]; then
      echo "Es wurde kein Token eingegeben. Bitte erneut versuchen."
      exit 1
    fi
    echo "Verbinde dieses Tablet mit zrok ..."
    if ! zrok2 enable --headless "$ZROK_TOKEN"; then
      echo ""
      echo "Das hat nicht geklappt. Ist der Token vollständig und richtig?"
      echo "Bitte den Token im zrok-Browser erneut kopieren und das Skript noch"
      echo "einmal starten."
      exit 1
    fi
    unset ZROK_TOKEN
    if [ ! -f "$HOME/.zrok2/environment.json" ]; then
      echo "zrok konnte die Verbindung nicht speichern. Bitte erneut versuchen."
      exit 1
    fi
    echo "zrok ist eingerichtet."
    echo ""
  else
    echo "zrok ist auf diesem Gerät schon eingerichtet."
  fi

  local suggestion name=""
  suggestion="$(suggest_name)"
  if [ -n "${1:-}" ]; then
    name="$1"
  else
    echo "Schritt 2: Name für eure Internetadresse"
    echo "Der Name wird zu https://<name>.shares.zrok.io . Er muss weltweit eindeutig sein"
    echo "und darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten."
    printf 'Name [Vorschlag %s]: ' "$suggestion"
    IFS= read -r name || true
    if [ -z "$name" ]; then
      name="$suggestion"
    fi
  fi
  name="$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')"
  if ! valid_name "$name"; then
    echo "Der Name ist ungültig. Erlaubt sind 3 bis 63 Zeichen: Kleinbuchstaben,"
    echo "Zahlen und Bindestriche (nicht am Anfang oder Ende)."
    exit 1
  fi

  local domain=""
  if domain="$(name_domain "$name")"; then
    echo "Der Name $name ist in deinem zrok-Konto reserviert."
  else
    if ! zrok2 create name -n public "$name"; then
      echo ""
      echo "Der Name $name konnte nicht reserviert werden. Vielleicht ist er schon"
      echo "vergeben, oder die Verbindung zu zrok hat nicht geklappt. Bitte Internet"
      echo "prüfen und das Skript noch einmal starten – mit einem anderen Namen oder"
      echo "einfach Enter für den Vorschlag."
      exit 1
    fi
    domain="$(name_domain "$name" || true)"
  fi
  if [ -z "$domain" ]; then
    domain="shares.zrok.io"
  fi

  cat > "$CONF_FILE" <<EOF
# Kleeblatt HTTPS-Zugang (zrok2). Wird von scripts/https.sh gelesen.
KLEEBLATT_PORT=$setup_port
ZROK_NAME=$name
ZROK_DOMAIN=$domain
EOF
  chmod 600 "$CONF_FILE"
  KLEEBLATT_PORT="$setup_port"
  ZROK_NAME="$name"
  ZROK_DOMAIN="$domain"

  start_server_bg || exit 1
  start_server_watchdog_bg
  start_tunnel_bg || exit 1

  local url
  url="$(public_base_url)"
  echo ""
  echo "Warte, bis die Adresse erreichbar ist ..."
  if wait_for_remote "$url"; then
    echo ""
    echo "Fertig! Eure HTTPS-Adresse:"
    echo "  $url"
    echo ""
    echo "Nächste Schritte:"
    echo "  1. Adresse auf dem Handy oder iPhone im Browser öffnen."
    echo "  2. Beim ersten Besuch auf der zrok-Seite auf „Visit Share“ tippen."
    echo "  3. Mit dem Familienpasswort anmelden."
    echo "  4. In den Browser-Menüs als App installieren (iPhone: Safari)."
    echo ""
    echo "Damit Server und Tunnel nach einem Neustart automatisch starten:"
    echo "  sh scripts/termux-boot.sh"
    echo "Zustand prüfen: bash scripts/https.sh status"
    return 0
  fi
  echo ""
  echo "Die Adresse $url antwortet noch nicht. Der Tunnel läuft im Hintergrund."
  echo "Bitte nach etwa einer Minute prüfen: bash scripts/https.sh status"
  echo "Protokoll: $TUNNEL_LOG"
  return 1
}

cmd_start() {
  require_python
  start_server_bg || exit 1
  start_server_watchdog_bg
  if [ -n "$ZROK_NAME" ]; then
    start_tunnel_bg || exit 1
  else
    echo "HTTPS ist noch nicht eingerichtet. Einmalig: bash scripts/https.sh setup"
  fi
}

cmd_stop() {
  stop_tunnel
  stop_server_watchdog
  stop_server
}

pid_file_alive() {
  local pid
  pid="$(cat "$1" 2>/dev/null || true)"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

cmd_status() {
  require_python
  local port url
  port="$(current_port)"
  if local_health "$port"; then
    echo "Kleeblatt-Server (Port $port): läuft"
  else
    echo "Kleeblatt-Server (Port $port): läuft nicht"
  fi
  if pid_file_alive "$SERVER_WATCH_PID_FILE"; then
    echo "Server-Wächter: läuft"
  else
    echo "Server-Wächter: läuft nicht"
  fi
  if [ -z "$ZROK_NAME" ]; then
    echo "HTTPS: noch nicht eingerichtet"
    return 0
  fi
  if pid_file_alive "$TUNNEL_PID_FILE"; then
    echo "zrok-Tunnel: läuft"
  else
    echo "zrok-Tunnel: läuft nicht"
  fi
  if pid_file_alive "$TUNNEL_WATCH_PID_FILE"; then
    echo "Tunnel-Wächter: läuft"
  else
    echo "Tunnel-Wächter: läuft nicht"
  fi
  url="$(public_base_url)"
  if remote_health "$url"; then
    echo "Internetadresse: $url (erreichbar)"
  else
    echo "Internetadresse: $url (nicht erreichbar)"
  fi
  echo "Protokolle: $SERVER_LOG und $TUNNEL_LOG"
}

cmd_url() {
  if [ -z "$ZROK_NAME" ]; then
    echo "HTTPS ist noch nicht eingerichtet."
    return 1
  fi
  public_base_url
}

usage() {
  cat <<'EOF'
Kleeblatt HTTPS-Zugang über zrok

  bash scripts/https.sh setup     Einmalig einrichten (fragt nach Konto-Token)
  bash scripts/https.sh start     Server und Tunnel im Hintergrund starten
  bash scripts/https.sh stop      Beides wieder beenden
  bash scripts/https.sh status    Zustand und Internetadresse anzeigen
  bash scripts/https.sh url       Nur die Internetadresse ausgeben
EOF
}

case "${1:-help}" in
  setup)
    shift
    cmd_setup "${1:-}"
    ;;
  start)
    cmd_start
    ;;
  stop)
    cmd_stop
    ;;
  status)
    cmd_status
    ;;
  url)
    cmd_url
    ;;
  _supervise)
    supervise_loop
    ;;
  _watch_server)
    watch_server_loop
    ;;
  *)
    usage
    ;;
esac
