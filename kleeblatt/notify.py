"""Erinnerungen per ntfy (optional, selbst konfiguriert) und Scheduler."""

import json
import threading
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from . import db, recurrence

DEFAULT_NTFY_URL = "https://ntfy.sh"
REQUEST_TIMEOUT = 8
REMIND_WINDOW = timedelta(minutes=25)
EVENT_HORIZON_DAYS = 8
CHECK_INTERVAL_SECONDS = 30
LOG_KEEP_DAYS = 45


class NotifyError(Exception):
    """ntfy konnte nicht erreicht werden oder hat abgelehnt."""


def settings_from_db(conn):
    values = db.get_settings(conn)
    return {
        "url": (values.get("ntfy_url") or DEFAULT_NTFY_URL).strip(),
        "topic": (values.get("ntfy_topic") or "").strip(),
        "token": (values.get("ntfy_token") or "").strip(),
    }


def send_ntfy(url, topic, token, title, message):
    """Schickt eine Nachricht an einen ntfy-Server (JSON-Veröffentlichung)."""
    base = (url or DEFAULT_NTFY_URL).strip().rstrip("/")
    parsed = urllib.parse.urlsplit(base)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise NotifyError("Die ntfy-Adresse ist ungültig.")
    if not topic:
        raise NotifyError("Es ist noch kein ntfy-Thema eingetragen.")
    payload = {
        "topic": topic,
        "title": title[:200],
        "message": message[:1000],
        "tags": ["calendar"],
    }
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Kleeblatt-Familienmanager/1.2 (self-hosted)",
    }
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(
        base + "/",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
            response.read(1024)
    except urllib.error.HTTPError as exc:
        raise NotifyError(
            "ntfy hat die Nachricht abgelehnt (HTTP {}). Bitte Adresse, Thema und Zugangs-Token prüfen.".format(
                exc.code
            )
        )
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise NotifyError(
            "ntfy ist nicht erreichbar. Bitte Adresse und Internetverbindung des Tablets prüfen ({}).".format(
                exc
            )
        )


def _already_sent(conn, key):
    row = conn.execute(
        "SELECT 1 FROM reminder_log WHERE key = ?", (key,)
    ).fetchone()
    return row is not None


def _mark_sent(conn, key, now_local):
    conn.execute(
        "INSERT OR REPLACE INTO reminder_log (key, sent_at) VALUES (?, ?)",
        (key, now_local.strftime("%Y-%m-%dT%H:%M:%S")),
    )


def _prune_log(conn, now_local):
    cutoff = (now_local - timedelta(days=LOG_KEEP_DAYS)).strftime("%Y-%m-%dT%H:%M:%S")
    conn.execute("DELETE FROM reminder_log WHERE sent_at < ?", (cutoff,))


def _in_window(remind_at, now_local):
    return remind_at <= now_local < remind_at + REMIND_WINDOW


def _format_when(start_local, now_local):
    delta_days = (start_local.date() - now_local.date()).days
    time_text = start_local.strftime("%H:%M")
    if start_local.hour == 0 and start_local.minute == 0:
        time_text = ""
    if delta_days == 0:
        return ("Heute " + time_text).strip()
    if delta_days == 1:
        return ("Morgen " + time_text).strip()
    if delta_days == -1:
        return ("Gestern " + time_text).strip()
    return (start_local.strftime("%d.%m.%Y") + " " + time_text).strip()


def _event_dict(row):
    return {
        "id": row["id"],
        "title": row["title"],
        "location": row["location"] or "",
        "allDay": bool(row["all_day"]),
        "startDate": row["start_date"],
        "startTime": row["start_time"],
        "endDate": row["end_date"],
        "endTime": row["end_time"],
        "reminderMinutes": row["reminder_minutes"],
        "recurrence": row["recurrence"] or "",
        "recurrenceUntil": row["recurrence_until"],
    }


def due_reminders(conn, now_local):
    """Liefert fällige Erinnerungen als Liste von Dicts (ohne zu senden)."""
    items = []
    today = now_local.date()
    range_start = today - timedelta(days=1)
    range_end = today + timedelta(days=EVENT_HORIZON_DAYS)

    event_rows = conn.execute(
        "SELECT * FROM events WHERE reminder_minutes IS NOT NULL"
    ).fetchall()
    for row in event_rows:
        event = _event_dict(row)
        for occurrence in recurrence.expand_event(event, range_start, range_end):
            start_local = recurrence.parse_event_start(occurrence)
            remind_at = start_local - timedelta(minutes=int(event["reminderMinutes"]))
            if not _in_window(remind_at, now_local):
                continue
            key = "event:{}:{}:{}".format(
                event["id"], occurrence["startDate"], event["startTime"] or ""
            )
            if _already_sent(conn, key):
                continue
            message = _format_when(start_local, now_local)
            if event["location"]:
                message += " · " + event["location"]
            items.append(
                {
                    "key": key,
                    "title": event["title"],
                    "message": message,
                    "kind": "event",
                }
            )

    task_rows = conn.execute(
        "SELECT t.*, m.name AS member_name FROM tasks t "
        "LEFT JOIN members m ON m.id = t.member_id "
        "WHERE t.done = 0 AND t.due_date IS NOT NULL AND t.reminder_time IS NOT NULL"
    ).fetchall()
    for row in task_rows:
        try:
            due = recurrence.parse_date(row["due_date"])
        except ValueError:
            continue
        remind_date = due - timedelta(days=int(row["remind_day_before"] or 0))
        try:
            hour, minute = (int(part) for part in row["reminder_time"].split(":"))
        except (ValueError, AttributeError):
            continue
        remind_at = datetime(
            remind_date.year, remind_date.month, remind_date.day, hour, minute
        )
        if not _in_window(remind_at, now_local):
            continue
        key = "task:{}:{}".format(row["id"], row["due_date"])
        if _already_sent(conn, key):
            continue
        if row["remind_day_before"]:
            if (due - today).days == 1:
                message = "Morgen fällig"
            elif due <= today:
                message = "Heute fällig"
            else:
                message = "Fällig am " + due.strftime("%d.%m.%Y")
        else:
            message = "Heute fällig" if due <= today else "Fällig am " + due.strftime("%d.%m.%Y")
        if row["category"] == "trash":
            message += " · Müll rausstellen"
        if row["member_name"]:
            message += " · " + row["member_name"]
        items.append(
            {
                "key": key,
                "title": row["title"],
                "message": message,
                "kind": "task",
            }
        )
    return items


def run_due(conn, now_local=None, settings=None):
    """Verschickt fällige Erinnerungen. Gibt die verschickten Schlüssel zurück."""
    now_local = now_local or datetime.now()
    settings = settings or settings_from_db(conn)
    if not settings.get("topic"):
        return []
    sent = []
    failures = 0
    for item in due_reminders(conn, now_local):
        try:
            send_ntfy(
                settings["url"],
                settings["topic"],
                settings.get("token", ""),
                item["title"],
                item["message"],
            )
        except NotifyError:
            failures += 1
            if failures >= 3:
                break
            continue
        _mark_sent(conn, item["key"], now_local)
        sent.append(item["key"])
    if sent:
        _prune_log(conn, now_local)
        conn.commit()
    return sent


def send_test(url, topic, token):
    send_ntfy(
        url,
        topic,
        token,
        "Kleeblatt Test",
        "Erinnerungen kommen an. Kleeblatt meldet sich bei Terminen und Aufgaben.",
    )


class ReminderScheduler(threading.Thread):
    """Prüft regelmäßig, ob Erinnerungen fällig sind."""

    def __init__(self, interval=CHECK_INTERVAL_SECONDS):
        super().__init__(name="kleeblatt-reminders", daemon=True)
        self.interval = interval
        self._stop_event = threading.Event()

    def run(self):
        while not self._stop_event.is_set():
            conn = None
            try:
                conn = db.connect()
                run_due(conn, datetime.now())
            except Exception:  # noqa: BLE001 - Erinnerungen dürfen den Server nie beenden
                traceback.print_exc()
            finally:
                if conn is not None:
                    conn.close()
            self._stop_event.wait(self.interval)

    def stop(self):
        self._stop_event.set()
