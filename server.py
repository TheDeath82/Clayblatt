#!/usr/bin/env python3
"""Kleeblatt Familienkalender – Startpunkt für Termux, Linux und macOS."""

import argparse
import getpass
import os
import socket
import sys

from kleeblatt import backup, db, ics, notify, web
from kleeblatt.config import APP_NAME, VERSION


def detect_lan_ip():
    """Ermittelt die WLAN-IP dieses Geräts, ohne Daten zu senden."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("10.255.255.255", 1))
        return sock.getsockname()[0]
    except OSError:
        return None
    finally:
        sock.close()


def reset_password():
    db.init_db()
    conn = db.connect()
    try:
        if not db.is_configured(conn):
            print("Es ist noch kein Kalender eingerichtet. Bitte zuerst die Webseite öffnen.")
            return 1
        print("Neues Familienpasswort für Kleeblatt festlegen")
        first = getpass.getpass("Neues Passwort: ")
        second = getpass.getpass("Passwort wiederholen: ")
        if first != second:
            print("Die Passwörter stimmen nicht überein.")
            return 1
        try:
            web.reset_password_direct(conn, first)
        except ValueError as exc:
            print(str(exc))
            return 1
        print("Passwort geändert. Alle Geräte müssen sich jetzt neu anmelden.")
        return 0
    finally:
        conn.close()


def main(argv=None):
    parser = argparse.ArgumentParser(description="Kleeblatt Familienkalender")
    parser.add_argument(
        "--host",
        default=os.environ.get("HOST", "0.0.0.0"),
        help="Adresse, auf der der Server lauscht (Standard: 0.0.0.0)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("PORT", "8080")),
        help="Port (Standard: 8080, oder Umgebungsvariable PORT)",
    )
    parser.add_argument(
        "--reset-password",
        action="store_true",
        help="Familienpasswort neu setzen und alle Sitzungen abmelden",
    )
    args = parser.parse_args(argv)

    if args.reset_password:
        return reset_password()

    db.init_db()
    try:
        server = web.create_server(args.host, args.port)
    except OSError as exc:
        print("Der Server konnte nicht starten: {}".format(exc))
        print("Ist der Port {} schon belegt? Anderen Port wählen: PORT=8090 python server.py".format(args.port))
        return 1

    lan_ip = detect_lan_ip()
    print("")
    print("  {} Familienmanager {}".format(APP_NAME, VERSION))
    print("  ------------------------------------------")
    print("  Auf diesem Gerät:  http://127.0.0.1:{}".format(args.port))
    if lan_ip and lan_ip != "127.0.0.1":
        print("  Im WLAN:           http://{}:{}".format(lan_ip, args.port))
    print("  Daten liegen in:   {}".format(db.DATA_DIR))
    print("")
    print("  Beenden mit Strg + C.")
    print("")
    sys.stdout.flush()
    scheduler = backup.BackupScheduler()
    scheduler.start()
    reminders = notify.ReminderScheduler()
    reminders.start()
    subscriptions = ics.SubscriptionScheduler()
    subscriptions.start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nKleeblatt wird beendet. Bis bald!")
    finally:
        reminders.stop()
        subscriptions.stop()
        scheduler.stop()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
