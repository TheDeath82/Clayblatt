#!/data/data/com.termux/files/usr/bin/sh
# Richtet den Autostart für Kleeblatt in Termux ein.
# Aufruf im Projektordner:  sh scripts/termux-boot.sh
# Voraussetzung: Termux:Boot ist installiert und wurde einmal geöffnet.

set -eu

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BOOT_DIR="$HOME/.termux/boot"
BOOT_FILE="$BOOT_DIR/kleeblatt"
PORT_VALUE="${PORT:-8080}"

mkdir -p "$BOOT_DIR"
cat > "$BOOT_FILE" <<EOF
#!/data/data/com.termux/files/usr/bin/sh
# Kleeblatt Familienkalender – automatisch gestartet (Server und ggf. HTTPS-Tunnel)
export PATH="/data/data/com.termux/files/usr/bin:\$PATH"
termux-wake-lock
cd "$PROJECT_DIR" || exit 1
export KLEEBLATT_PORT=$PORT_VALUE
bash scripts/https.sh start >> "\$HOME/kleeblatt.log" 2>&1
EOF
chmod +x "$BOOT_FILE"

echo "Autostart eingerichtet."
echo "  Projektordner: $PROJECT_DIR"
echo "  Startdatei:    $BOOT_FILE"
echo "  Port:          $PORT_VALUE"
echo "  Protokoll:     $HOME/kleeblatt.log"
echo ""
echo "Beim Start werden Kleeblatt und – falls eingerichtet – der HTTPS-Tunnel"
echo "automatisch gestartet (siehe scripts/https.sh)."
echo ""
echo "Wichtig: Termux:Boot einmal aus der App-Liste öffnen und für Termux"
echo "und Termux:Boot die Akku-Optimierung ausschalten."
