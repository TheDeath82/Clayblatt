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
CATCHUP_WINDOW = timedelta(hours=24)
VISIBLE_WINDOW = timedelta(hours=48)
EVENT_HORIZON_DAYS = 8
CHECK_INTERVAL_SECONDS = 30
LOG_KEEP_DAYS = 45
USER_AGENT = "Kleeblatt-Familienmanager/1.3 (self-hosted)"


class NotifyError(Exception):
    """ntfy konnte nicht erreicht werden oder hat abgelehnt."""


def _local_iso(value):
    return value.strftime("%Y-%m-%dT%H:%M:%S")


def _parse_local(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S")
    except (ValueError, TypeError):
        return None


def settings_from_db(conn):
    values = db.get_settings(conn)
    return {
        "url": (values.get("ntfy_url") or DEFAULT_NTFY_URL).strip(),
        "topic": (values.get("ntfy_topic") or "").strip(),
        "token": (values.get("ntfy_token") or "").strip(),
    }


def meta_get(conn, key, default=""):
    row = conn.execute("SELECT value FROM reminder_meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def meta_set(conn, key, value):
    conn.execute(
        "INSERT INTO reminder_meta (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )


def record_error(conn, message, now_local=None):
    now = now_local or datetime.now()
    with conn:
        meta_set(conn, "last_error", (message or "")[:500])
        meta_set(conn, "last_error_at", _local_iso(now))


def record_success(conn, now_local=None):
    now = now_local or datetime.now()
    with conn:
        meta_set(conn, "last_error", "")
        meta_set(conn, "last_error_at", "")
        meta_set(conn, "last_ok", _local_iso(now))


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
        "User-Agent": USER_AGENT,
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
        (key, _local_iso(now_local)),
    )


def _topic_log_prefix(key):
    return key + "|"


def _topic_log_key(key, topic):
    return _topic_log_prefix(key) + topic


def _cleanup_topic_logs(conn, key):
    prefix = _topic_log_prefix(key)
    conn.execute(
        "DELETE FROM reminder_log WHERE substr(key, 1, ?) = ?", (len(prefix), prefix)
    )


def reset_log(conn, key):
    """Loescht den Sende-Vermerk einer Erinnerung (inkl. Personen-Themen)."""
    conn.execute("DELETE FROM reminder_log WHERE key = ?", (key,))
    _cleanup_topic_logs(conn, key)


def _prune_log(conn, now_local):
    cutoff = _local_iso(now_local - timedelta(days=LOG_KEEP_DAYS))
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


def _state_map(conn):
    return {
        row["key"]: row
        for row in conn.execute("SELECT * FROM reminder_state").fetchall()
    }


def _topics_for(settings, conn, member_ids):
    topics = []
    main = (settings.get("topic") or "").strip()
    if main:
        topics.append(main)
    if member_ids:
        placeholders = ",".join("?" for _ in member_ids)
        rows = conn.execute(
            "SELECT ntfy_topic FROM members WHERE id IN ({})".format(placeholders),
            member_ids,
        ).fetchall()
        for row in rows:
            extra = (row["ntfy_topic"] or "").strip()
            if extra and extra not in topics:
                topics.append(extra)
    return topics


def _normalize_items(items):
    for item in items:
        item.setdefault("memberIds", [])
    return items


def due_reminders(conn, now_local, since=None, include_done=False, skip_sent=True):
    """Liefert fällige Erinnerungen als Liste von Dicts (ohne zu senden).

    Ohne ``since`` gilt das bisherige 25-Minuten-Fenster. Mit ``since`` werden
    alle Erinnerungen ab diesem Zeitpunkt bis jetzt geliefert (zum Nachtragen).
    ``skip_sent=False`` liefert auch bereits verschickte Erinnerungen, damit sie
    in der Heute-Ansicht erledigt oder verschoben werden koennen.
    """
    items = []
    today = now_local.date()
    range_start = today - timedelta(days=2)
    range_end = today + timedelta(days=EVENT_HORIZON_DAYS)
    states = _state_map(conn)

    event_rows = conn.execute(
        "SELECT * FROM events WHERE reminder_minutes IS NOT NULL"
    ).fetchall()
    for row in event_rows:
        event = _event_dict(row)
        member_ids = [
            link["member_id"]
            for link in conn.execute(
                "SELECT member_id FROM event_members WHERE event_id = ?", (row["id"],)
            ).fetchall()
        ]
        for occurrence in recurrence.expand_event(event, range_start, range_end):
            start_local = recurrence.parse_event_start(occurrence)
            remind_at = start_local - timedelta(minutes=int(event["reminderMinutes"]))
            key = "event:{}:{}:{}".format(
                event["id"], occurrence["startDate"], event["startTime"] or ""
            )
            state = states.get(key)
            if state is not None:
                if state["done"] and not include_done:
                    continue
                if state["snooze_until"]:
                    parsed_snooze = _parse_local(state["snooze_until"])
                    if parsed_snooze is not None:
                        remind_at = parsed_snooze
            if since is not None:
                if remind_at > now_local or remind_at < since:
                    continue
            elif not _in_window(remind_at, now_local):
                continue
            if skip_sent and (state is None or not state["done"]):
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
                    "memberIds": member_ids,
                    "dueAt": _local_iso(remind_at),
                    "occurrence": occurrence["startDate"],
                    "refId": event["id"],
                    "snoozed": bool(state and state["snooze_until"]),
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
        key = "task:{}:{}".format(row["id"], row["due_date"])
        state = states.get(key)
        if state is not None:
            if state["done"] and not include_done:
                continue
            if state["snooze_until"]:
                parsed_snooze = _parse_local(state["snooze_until"])
                if parsed_snooze is not None:
                    remind_at = parsed_snooze
        if since is not None:
            if remind_at > now_local or remind_at < since:
                continue
        elif not _in_window(remind_at, now_local):
            continue
        if skip_sent and (state is None or not state["done"]):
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
                "memberIds": [row["member_id"]] if row["member_id"] else [],
                "dueAt": _local_iso(remind_at),
                "occurrence": row["due_date"],
                "refId": row["id"],
                "snoozed": bool(state and state["snooze_until"]),
            }
        )
    items.sort(key=lambda item: (item["dueAt"], item["key"]))
    return items


def visible_reminders(conn, now_local, lookback=VISIBLE_WINDOW):
    """Fällige, noch nicht erledigte Erinnerungen fuer die Heute-Ansicht."""
    start = now_local - lookback
    items = due_reminders(conn, now_local, since=start, skip_sent=False)
    states = _state_map(conn)
    result = []
    for item in items:
        state = states.get(item["key"])
        if state is not None and state["done"]:
            continue
        result.append(item)
    result.sort(key=lambda item: (item["dueAt"], item["key"]), reverse=True)
    return result[:20]


def run_due(conn, now_local=None, settings=None):
    """Verschickt fällige Erinnerungen. Gibt die verschickten Schlüssel zurück."""
    now_local = now_local or datetime.now()
    settings = settings or settings_from_db(conn)
    last_check = _parse_local(meta_get(conn, "last_check"))
    if last_check is None or last_check > now_local:
        last_check = now_local - REMIND_WINDOW
    earliest = now_local - CATCHUP_WINDOW
    if last_check < earliest:
        last_check = earliest
    # Immer das laufende 25-Minuten-Fenster mitnehmen, damit ein einzelner
    # fehlgeschlagener Versand beim naechsten Lauf erneut probiert wird.
    since = min(last_check, now_local - REMIND_WINDOW)
    sent = []
    failures = 0
    last_error = ""
    attempted = False
    due = due_reminders(conn, now_local, since=since)
    if settings.get("topic"):
        for item in due:
            all_topics = _topics_for(settings, conn, item.get("memberIds") or [])
            if not all_topics:
                continue
            # Pro Thema merken, was schon angekommen ist. So werden bei einem
            # Teilfehler nur die fehlenden Themen erneut benachrichtigt.
            topics = [
                topic for topic in all_topics
                if not _already_sent(conn, _topic_log_key(item["key"], topic))
            ]
            if not topics:
                with conn:
                    _mark_sent(conn, item["key"], now_local)
                continue
            attempted = True
            errors = []
            for topic in topics:
                try:
                    send_ntfy(
                        settings["url"],
                        topic,
                        settings.get("token", ""),
                        item["title"],
                        item["message"],
                    )
                    with conn:
                        _mark_sent(conn, _topic_log_key(item["key"], topic), now_local)
                except NotifyError as exc:
                    errors.append(str(exc))
            if not errors:
                with conn:
                    _mark_sent(conn, item["key"], now_local)
                    _cleanup_topic_logs(conn, item["key"])
                sent.append(item["key"])
            else:
                failures += 1
                if not last_error:
                    last_error = errors[0] if errors else "ntfy ist nicht erreichbar."
                if failures >= 3:
                    break
    with conn:
        # Nach einem Fehler den Prüfstand nicht vorrücken, damit die
        # betroffenen Erinnerungen beim nächsten Lauf erneut versucht werden.
        if settings.get("topic") and failures == 0:
            meta_set(conn, "last_check", _local_iso(now_local))
        if last_error:
            meta_set(conn, "last_error", last_error[:500])
            meta_set(conn, "last_error_at", _local_iso(now_local))
        elif sent or attempted:
            meta_set(conn, "last_error", "")
            meta_set(conn, "last_error_at", "")
        if sent:
            meta_set(conn, "last_ok", _local_iso(now_local))
            _prune_log(conn, now_local)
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
