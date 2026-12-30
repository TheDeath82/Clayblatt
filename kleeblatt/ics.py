"""iCalendar-Import und externe Kalender-Abos (nur Standardbibliothek)."""

import hashlib
import re
import threading
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, time, timedelta, timezone

from . import recurrence

MAX_ICS_BYTES = 2 * 1024 * 1024
MAX_EVENTS = 3000
REQUEST_TIMEOUT = 10
USER_AGENT = "Kleeblatt-Familienmanager/1.3 (self-hosted)"
SUBSCRIPTION_CHECK_SECONDS = 600
SUBSCRIPTION_MAX_AGE = timedelta(minutes=30)

PROP_RE = re.compile(r"^([A-Za-z0-9-]+)((?:;[^:]*)?):(.*)$")
RRULE_FREQ = {
    ("DAILY", 1): "daily",
    ("WEEKLY", 1): "weekly",
    ("WEEKLY", 2): "biweekly",
    ("MONTHLY", 1): "monthly",
    ("YEARLY", 1): "yearly",
}


class IcsError(Exception):
    """Die Kalenderdatei konnte nicht gelesen werden."""


def _unescape(value):
    text = value.replace("\\N", "\n").replace("\\n", "\n")
    text = text.replace("\\,", ",").replace("\\;", ";")
    text = text.replace("\\\\", "\\")
    return "".join(ch for ch in text if ch in "\n\t" or ord(ch) >= 32).strip()


def _unfold(text):
    if not isinstance(text, str):
        raise IcsError("Die Kalenderdatei enthält keinen Text.")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = []
    for raw in text.split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    return lines


def _parse_datetime(raw, params):
    value = raw.strip()
    is_date = "VALUE=DATE" in params.upper() and "T" not in value
    if "T" not in value:
        try:
            day = datetime.strptime(value[:8], "%Y%m%d").date()
        except ValueError:
            raise IcsError("Ungültiges Datum in der Kalenderdatei: {}".format(value[:20]))
        return day, True, None
    utc = value.endswith("Z")
    core = value[:-1] if utc else value
    try:
        parsed = datetime.strptime(core[:15], "%Y%m%dT%H%M%S")
    except ValueError:
        try:
            parsed = datetime.strptime(core[:13], "%Y%m%dT%H%M")
        except ValueError:
            raise IcsError("Ungültige Uhrzeit in der Kalenderdatei: {}".format(value[:24]))
    if utc:
        parsed = parsed.replace(tzinfo=timezone.utc).astimezone().replace(tzinfo=None)
    return parsed.date(), False, parsed.strftime("%H:%M")


def _parse_trigger_minutes(value):
    match = re.match(r"^-?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?", value.strip().upper())
    if not match:
        return None
    days = int(match.group(1) or 0)
    hours = int(match.group(2) or 0)
    minutes = int(match.group(3) or 0)
    total = days * 1440 + hours * 60 + minutes
    return total if total <= 43200 else None


def _parse_rrule(value, start_date):
    parts = {}
    for chunk in value.strip().split(";"):
        if "=" in chunk:
            key, val = chunk.split("=", 1)
            parts[key.strip().upper()] = val.strip()
    freq = parts.get("FREQ", "").upper()
    try:
        interval = int(parts.get("INTERVAL", "1") or 1)
    except ValueError:
        interval = 1
    rule = RRULE_FREQ.get((freq, interval), "")
    if not rule:
        return "", None
    until = None
    if parts.get("UNTIL"):
        try:
            raw = parts["UNTIL"].strip()
            if raw.upper().endswith("Z") and len(raw) >= 9:
                # UNTIL in UTC: das UTC-Datum ist der letzte gültige Tag, nicht
                # der durch Zeitzonenumrechnung verschobene lokale Folgetag.
                until = datetime.strptime(raw[:8], "%Y%m%d").date()
            else:
                until_day, _, _ = _parse_datetime(raw, "VALUE=DATE" if "T" not in raw else "")
                until = until_day
        except (IcsError, ValueError):
            until = None
    count = None
    if parts.get("COUNT"):
        try:
            count = max(1, min(500, int(parts["COUNT"])))
        except ValueError:
            count = None
    if count is not None:
        last = start_date
        for _ in range(count - 1):
            nxt = _next_occurrence(last, rule, start_date)
            if nxt is None or nxt <= last:
                break
            last = nxt
        until = last if until is None else min(until, last)
    if until is not None and until < start_date:
        until = start_date
    return rule, until.isoformat() if until else None


def _next_occurrence(previous, rule, base):
    return recurrence._occurrence_start(base, rule, _occurrence_index(base, rule, previous) + 1)


def _occurrence_index(base, rule, target):
    if rule == "daily":
        return max(0, (target - base).days)
    if rule == "weekly":
        return max(0, (target - base).days // 7)
    if rule == "biweekly":
        return max(0, (target - base).days // 14)
    if rule == "monthly":
        return max(0, (target.year - base.year) * 12 + (target.month - base.month))
    if rule == "yearly":
        return max(0, target.year - base.year)
    return 0


def _parse_vevent(props, alarms):
    start_raw = props.get("DTSTART")
    if not start_raw:
        return None
    start_params, start_value = start_raw
    start_day, all_day, start_time = _parse_datetime(start_value, start_params)

    end_raw = props.get("DTEND")
    if end_raw:
        end_params, end_value = end_raw
        end_day, _, end_time = _parse_datetime(end_value, end_params)
    else:
        end_day, end_time = start_day, start_time
    if all_day:
        end_day = end_day - timedelta(days=1) if end_raw else start_day
        if end_day < start_day:
            end_day = start_day
        start_time = None
        end_time = None
    else:
        if not end_raw:
            end_day = start_day
            end_dt = datetime.combine(start_day, time.fromisoformat(start_time)) + timedelta(hours=1)
            end_day = end_dt.date()
            end_time = end_dt.strftime("%H:%M")
        if (end_day < start_day) or (
            end_day == start_day and end_time and start_time and end_time <= start_time
        ):
            end_dt = datetime.combine(start_day, time.fromisoformat(start_time)) + timedelta(hours=1)
            end_day = end_dt.date()
            end_time = end_dt.strftime("%H:%M")

    title = _unescape(props.get("SUMMARY", ("", ""))[1])[:120] or "(Ohne Titel)"
    description = _unescape(props.get("DESCRIPTION", ("", ""))[1])[:2000]
    location = _unescape(props.get("LOCATION", ("", ""))[1])[:160]
    recurrence_value = ""
    recurrence_until = None
    if "RRULE" in props:
        recurrence_value, recurrence_until = _parse_rrule(props["RRULE"][1], start_day)
    reminder_minutes = None
    for trigger in alarms:
        minutes = _parse_trigger_minutes(trigger)
        if minutes is not None:
            reminder_minutes = minutes
            break
    uid = _unescape(props.get("UID", ("", ""))[1])[:240]
    return {
        "uid": uid,
        "title": title,
        "description": description,
        "location": location,
        "allDay": all_day,
        "startDate": start_day.isoformat(),
        "startTime": start_time,
        "endDate": end_day.isoformat(),
        "endTime": end_time,
        "reminderMinutes": reminder_minutes,
        "recurrence": recurrence_value,
        "recurrenceUntil": recurrence_until,
    }


def parse_ics(text):
    """Liest VEVENTs aus einer iCalendar-Datei."""
    if not isinstance(text, str):
        raise IcsError("Die Kalenderdatei enthält keinen Text.")
    if len(text.encode("utf-8", errors="ignore")) > MAX_ICS_BYTES:
        raise IcsError("Die Kalenderdatei ist zu groß (höchstens 2 MB).")
    lines = _unfold(text)
    events = []
    in_event = False
    in_alarm = False
    props = {}
    alarms = []
    alarm_trigger = ""
    for line in lines:
        stripped = line.strip()
        upper = stripped.upper()
        if upper == "BEGIN:VEVENT":
            in_event = True
            in_alarm = False
            props = {}
            alarms = []
            alarm_trigger = ""
            continue
        if upper == "END:VEVENT":
            if in_event:
                try:
                    event = _parse_vevent(props, alarms)
                except (IcsError, ValueError):
                    event = None
                if event is not None:
                    events.append(event)
                    if len(events) >= MAX_EVENTS:
                        break
            in_event = False
            continue
        if not in_event:
            continue
        if upper == "BEGIN:VALARM":
            in_alarm = True
            alarm_trigger = ""
            continue
        if upper == "END:VALARM":
            if alarm_trigger:
                alarms.append(alarm_trigger)
            in_alarm = False
            continue
        if in_alarm:
            if upper.startswith("TRIGGER"):
                match = PROP_RE.match(stripped)
                if match:
                    alarm_trigger = match.group(3)
            continue
        match = PROP_RE.match(stripped)
        if not match:
            continue
        name = match.group(1).upper()
        if name in ("UID", "SUMMARY", "DESCRIPTION", "LOCATION", "DTSTART", "DTEND", "RRULE"):
            props[name] = (match.group(2), match.group(3))
    if not events and "BEGIN:VCALENDAR" not in text.upper():
        raise IcsError("Das ist keine iCalendar-Datei (.ics).")
    return events


def import_signature(event):
    return "|".join(
        [
            event["title"],
            event["startDate"],
            event["startTime"] or "",
            event["endDate"],
            event["endTime"] or "",
        ]
    )


def external_uid(event):
    if event.get("uid"):
        return "import:" + event["uid"]
    digest = hashlib.sha1(import_signature(event).encode("utf-8")).hexdigest()
    return "import:hash:" + digest


def fetch_ics(url):
    parsed = urllib.parse.urlsplit((url or "").strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise IcsError("Bitte eine gültige Adresse angeben (beginnend mit http:// oder https://).")
    request = urllib.request.Request(
        url.strip(), headers={"Accept": "text/calendar, */*", "User-Agent": USER_AGENT}
    )
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
            raw = response.read(MAX_ICS_BYTES + 1)
    except urllib.error.HTTPError as exc:
        raise IcsError("Der Kalender konnte nicht geladen werden (HTTP {}).".format(exc.code))
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise IcsError("Der Kalender ist nicht erreichbar ({}).".format(exc))
    if len(raw) > MAX_ICS_BYTES:
        raise IcsError("Der externe Kalender ist zu groß (höchstens 2 MB).")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("latin-1", errors="replace")
    return parse_ics(text)


def refresh_subscription(conn, sub_id, raise_errors=False):
    """Laedt ein Abo neu und ersetzt seine schreibgeschuetzten Termine."""
    row = conn.execute(
        "SELECT * FROM calendar_subscriptions WHERE id = ?", (sub_id,)
    ).fetchone()
    if not row:
        raise IcsError("Kalender-Abo nicht gefunden.")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        events = fetch_ics(row["url"])
    except IcsError as exc:
        conn.execute(
            "UPDATE calendar_subscriptions SET last_error = ? WHERE id = ?",
            (str(exc)[:300], sub_id),
        )
        conn.commit()
        if raise_errors:
            raise
        return 0
    with conn:
        conn.execute("DELETE FROM external_events WHERE subscription_id = ?", (sub_id,))
        for event in events:
            conn.execute(
                "INSERT INTO external_events (subscription_id, uid, title, description, location, "
                "all_day, start_date, start_time, end_date, end_time, recurrence, recurrence_until, "
                "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    sub_id,
                    event.get("uid") or "",
                    event["title"],
                    event["description"],
                    event["location"],
                    1 if event["allDay"] else 0,
                    event["startDate"],
                    event["startTime"],
                    event["endDate"],
                    event["endTime"],
                    event["recurrence"],
                    event["recurrenceUntil"],
                    now,
                ),
            )
        conn.execute(
            "UPDATE calendar_subscriptions SET last_fetched_at = ?, last_error = '' WHERE id = ?",
            (now, sub_id),
        )
    return len(events)


def _parse_fetched(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


class SubscriptionScheduler(threading.Thread):
    """Aktualisiert externe Kalender-Abos regelmaessig im Hintergrund."""

    def __init__(self, interval=SUBSCRIPTION_CHECK_SECONDS):
        super().__init__(name="kleeblatt-subscriptions", daemon=True)
        self.interval = interval
        self._stop_event = threading.Event()

    def run(self):
        from . import db

        while not self._stop_event.is_set():
            conn = None
            try:
                conn = db.connect()
                cutoff = datetime.now(timezone.utc) - SUBSCRIPTION_MAX_AGE
                for row in conn.execute("SELECT id, last_fetched_at FROM calendar_subscriptions").fetchall():
                    fetched = _parse_fetched(row["last_fetched_at"])
                    if fetched is None or fetched <= cutoff:
                        refresh_subscription(conn, row["id"])
            except Exception:  # noqa: BLE001 - Abos duerfen den Server nie beenden
                traceback.print_exc()
            finally:
                if conn is not None:
                    conn.close()
            self._stop_event.wait(self.interval)

    def stop(self):
        self._stop_event.set()
