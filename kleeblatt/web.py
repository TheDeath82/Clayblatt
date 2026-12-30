"""HTTP-Server und JSON-API für Kleeblatt."""

import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import sys
import threading
import time
import traceback
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import backup, db, family, holidays, ical, ics, recurrence
from .config import (
    APP_NAME,
    COLOR_LABELS,
    MAX_MEMBERS,
    MEMBER_COLORS,
    STATES,
    VERSION,
)
from .errors import ApiError
from .security import hash_password, validate_new_password, verify_password

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

SESSION_COOKIE = "kleeblatt_session"
SESSION_DAYS = 30
MAX_BODY_BYTES = 2 * 1024 * 1024

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MEMBER_PATH_RE = re.compile(r"^/api/members/(\d+)$")
EVENT_PATH_RE = re.compile(r"^/api/events/(\d+)$")
FEED_PATH_RE = re.compile(r"^/calendar/([A-Za-z0-9_-]+)\.ics$")
BACKUP_PATH_RE = re.compile(r"^/api/backups/([A-Za-z0-9-]+\.db)$")
CAL_SUB_RE = re.compile(r"^/api/calendar/subscriptions/(\d+)$")
CAL_SUB_REFRESH_RE = re.compile(r"^/api/calendar/subscriptions/(\d+)/refresh$")

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}

CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self'; "
    "img-src 'self' data:; "
    "font-src 'self'; "
    "connect-src 'self'; "
    "manifest-src 'self'; "
    "worker-src 'self'; "
    "base-uri 'self'; "
    "form-action 'self'"
)

# Hinweis: Es wird absichtlich kein X-Frame-Options/frame-ancestors gesetzt,
# damit die App in Vorschau-Panels und Kiosk-Rahmen eingebettet werden kann.
SECURITY_HEADERS = [
    ("X-Content-Type-Options", "nosniff"),
    ("Referrer-Policy", "same-origin"),
    ("Permissions-Policy", "camera=(self), microphone=(), geolocation=()"),
    ("Content-Security-Policy", CSP),
]


def _now_utc():
    return datetime.now(timezone.utc)


def _iso_utc(dt=None):
    return (dt or _now_utc()).strftime("%Y-%m-%dT%H:%M:%SZ")


def _token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# Einfache Bremse gegen Passwort-Raten (pro Besucher, im Speicher)
# ---------------------------------------------------------------------------

_LOGIN_LOCK = threading.Lock()
_LOGIN_ATTEMPTS = {}
LOGIN_WINDOW = 600
LOGIN_BLOCK = 300
LOGIN_MAX_FAILS = 7


def _parse_ip(value):
    """Wandelt einen IP-Text in eine ipaddress-Adresse um (oder None)."""
    try:
        ip = ipaddress.ip_address(value.strip())
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip


def _login_client_key(peer_ip, forwarded_values):
    """Schlüssel für die Login-Bremse: eine Besucher-IP, nicht der Tunnel.

    X-Forwarded-For zählt nur bei Verbindungen von 127.0.0.1/::1. Dort endet
    der zrok-Tunnel; direkte Anfragen aus dem WLAN oder Internet können den
    Header nicht fälschen. zrok hängt die Adresse seines Gegenübers an
    X-Forwarded-For an; bei zrok.io steht davor noch ein Lastverteiler mit
    einer internen Adresse. Deshalb zählt die rechteste öffentliche Adresse:
    Sie wurde vom vertrauenswürdigen Rand angehängt, nicht vom Besucher.
    Ohne verwertbare Besucher-IP gibt es keinen Schlüssel, also auch keine
    Sammelsperre für die ganze Familie.
    """
    peer = _parse_ip(peer_ip)
    if peer is None or not peer.is_loopback:
        return str(peer) if peer is not None else str(peer_ip)

    for raw in reversed(forwarded_values or []):
        for part in reversed(str(raw).split(",")):
            ip = _parse_ip(part)
            if ip is not None and ip.is_global:
                return str(ip)
    return None


def _client_blocked(key):
    if key is None:
        return False
    now = time.time()
    with _LOGIN_LOCK:
        entry = _LOGIN_ATTEMPTS.get(key)
        if not entry:
            return False
        if entry.get("blocked_until", 0) > now:
            return True
        if entry.get("first", 0) + LOGIN_WINDOW < now:
            _LOGIN_ATTEMPTS.pop(key, None)
            return False
        return False


def _record_login_fail(key):
    if key is None:
        return
    now = time.time()
    with _LOGIN_LOCK:
        entry = _LOGIN_ATTEMPTS.get(key)
        if not entry or entry.get("first", 0) + LOGIN_WINDOW < now:
            _LOGIN_ATTEMPTS[key] = {"first": now, "fails": 1, "blocked_until": 0}
            return
        entry["fails"] = entry.get("fails", 0) + 1
        if entry["fails"] >= LOGIN_MAX_FAILS:
            entry["blocked_until"] = now + LOGIN_BLOCK
        # Speicher klein halten.
        if len(_LOGIN_ATTEMPTS) > 500:
            for old_key in list(_LOGIN_ATTEMPTS.keys())[:100]:
                _LOGIN_ATTEMPTS.pop(old_key, None)


def _clear_login_fails(key):
    if key is None:
        return
    with _LOGIN_LOCK:
        _LOGIN_ATTEMPTS.pop(key, None)


# ---------------------------------------------------------------------------
# Eingabe-Prüfung
# ---------------------------------------------------------------------------


def _clean_text(value, field, max_length, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ApiError(400, "{} ist ungültig.".format(field))
    value = value.strip()
    if required and not value:
        raise ApiError(400, "{} darf nicht leer sein.".format(field))
    if len(value) > max_length:
        raise ApiError(
            400, "{} ist zu lang (höchstens {} Zeichen).".format(field, max_length)
        )
    # Steuerzeichen (außer Zeilenumbrüchen in Notizen) entfernen.
    value = "".join(ch for ch in value if ch in "\n\t" or ord(ch) >= 32)
    return value


def _validate_date(value, field):
    if not isinstance(value, str) or not DATE_RE.match(value):
        raise ApiError(400, "{} ist kein gültiges Datum.".format(field))
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ApiError(400, "{} ist kein gültiges Datum.".format(field))


def _validate_time(value, field):
    if not isinstance(value, str) or not TIME_RE.match(value):
        raise ApiError(400, "{} ist keine gültige Uhrzeit.".format(field))
    return value


def _validate_state(value):
    if not isinstance(value, str) or value not in STATES:
        raise ApiError(400, "Bitte ein gültiges Bundesland wählen.")
    return value


def _validate_color(value):
    if value not in MEMBER_COLORS:
        raise ApiError(400, "Bitte eine gültige Farbe wählen.")
    return value


def _find_member_by_name(conn, name, exclude_id=None):
    """Sucht eine Person mit gleichem Namen (Groß-/Kleinschreibung egal)."""
    target = name.casefold()
    rows = conn.execute("SELECT id, name FROM members").fetchall()
    for row in rows:
        if exclude_id is not None and row["id"] == exclude_id:
            continue
        if row["name"].casefold() == target:
            return row
    return None


def _next_color(conn, preferred=None, exclude_id=None):
    if preferred is not None:
        return _validate_color(preferred)
    used_rows = conn.execute("SELECT DISTINCT color FROM members").fetchall()
    used = {row["color"] for row in used_rows}
    for color in MEMBER_COLORS:
        if color not in used:
            return color
    # Alle Farben belegt: die am seltensten genutzte wählen.
    counts = {color: 0 for color in MEMBER_COLORS}
    rows = conn.execute("SELECT color FROM members").fetchall()
    for row in rows:
        if row["color"] in counts:
            counts[row["color"]] += 1
    return sorted(MEMBER_COLORS, key=lambda c: (counts[c], MEMBER_COLORS.index(c)))[0]


# ---------------------------------------------------------------------------
# Datenbank-Abfragen
# ---------------------------------------------------------------------------


def _list_members(conn):
    rows = conn.execute(
        "SELECT id, name, color FROM members ORDER BY id ASC"
    ).fetchall()
    return [{"id": r["id"], "name": r["name"], "color": r["color"]} for r in rows]


def _app_payload(conn):
    settings = db.get_settings(conn)
    state = settings.get("state", "")
    return {
        "familyName": settings.get("family_name", ""),
        "state": state,
        "stateName": STATES.get(state, ""),
        "calendarToken": settings.get("calendar_token", ""),
        "members": _list_members(conn),
        "version": VERSION,
    }


def _serialize_event(conn, row):
    ids = conn.execute(
        "SELECT member_id FROM event_members WHERE event_id = ? ORDER BY member_id",
        (row["id"],),
    ).fetchall()
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"] or "",
        "location": row["location"] or "",
        "allDay": bool(row["all_day"]),
        "startDate": row["start_date"],
        "startTime": row["start_time"],
        "endDate": row["end_date"],
        "endTime": row["end_time"],
        "reminderMinutes": row["reminder_minutes"],
        "recurrence": row["recurrence"] or "",
        "recurrenceUntil": row["recurrence_until"],
        "memberIds": [r["member_id"] for r in ids],
        "readOnly": False,
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _get_event(conn, event_id):
    row = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
    if not row:
        raise ApiError(404, "Termin nicht gefunden.")
    return _serialize_event(conn, row)


def _event_base(row):
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"] or "",
        "location": row["location"] or "",
        "allDay": bool(row["all_day"]),
        "startDate": row["start_date"],
        "startTime": row["start_time"],
        "endDate": row["end_date"],
        "endTime": row["end_time"],
        "reminderMinutes": row["reminder_minutes"],
        "recurrence": row["recurrence"] or "",
        "recurrenceUntil": row["recurrence_until"],
        "memberIds": [],
        "readOnly": False,
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _event_sort_key(event):
    return (
        event["startDate"],
        0 if event["allDay"] else 1,
        event["startTime"] or "",
        event["title"].casefold(),
        event["id"],
    )


def _list_events(conn, start=None, end=None):
    if start and end:
        # Nicht wiederkehrende Termine mit Überlappung; wiederkehrende Termine
        # werden anschließend für den Zeitraum in einzelne Vorkommen aufgelöst.
        rows = conn.execute(
            "SELECT * FROM events WHERE (recurrence = '' AND start_date <= ? AND end_date >= ?) "
            "OR (recurrence != '' AND start_date <= ? AND "
            "(recurrence_until IS NULL OR recurrence_until >= ?))",
            (end, start, end, start),
        ).fetchall()
    elif start:
        rows = conn.execute(
            "SELECT * FROM events WHERE end_date >= ? "
            "OR (recurrence != '' AND (recurrence_until IS NULL OR recurrence_until >= ?))",
            (start, start),
        ).fetchall()
    elif end:
        rows = conn.execute("SELECT * FROM events WHERE start_date <= ?", (end,)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM events").fetchall()

    expand = bool(start and end)
    range_start = recurrence.parse_date(start) if expand else None
    range_end = recurrence.parse_date(end) if expand else None
    result = []
    for row in rows:
        base = _event_base(row)
        if expand and base["recurrence"] in recurrence.EVENT_RECURRENCES:
            result.extend(recurrence.expand_event(base, range_start, range_end))
        else:
            result.append(base)

    # Externe, schreibgeschuetzte Kalender-Abos nur lesend beimischen.
    external_rows = conn.execute(
        "SELECT e.*, s.name AS subscription_name FROM external_events e "
        "JOIN calendar_subscriptions s ON s.id = e.subscription_id"
    ).fetchall()
    for row in external_rows:
        base = {
            "id": -row["id"],
            "title": row["title"],
            "description": row["description"] or "",
            "location": row["location"] or "",
            "allDay": bool(row["all_day"]),
            "startDate": row["start_date"],
            "startTime": row["start_time"],
            "endDate": row["end_date"],
            "endTime": row["end_time"],
            "reminderMinutes": None,
            "recurrence": row["recurrence"] or "",
            "recurrenceUntil": row["recurrence_until"],
            "memberIds": [],
            "readOnly": True,
            "source": row["subscription_name"],
            "createdAt": "",
            "updatedAt": row["updated_at"],
        }
        valid_rule = base["recurrence"] in recurrence.EVENT_RECURRENCES
        if expand and valid_rule:
            result.extend(recurrence.expand_event(base, range_start, range_end))
        elif start and end:
            if base["startDate"] <= end and base["endDate"] >= start:
                result.append(base)
        elif start:
            if base["endDate"] >= start or (
                valid_rule and (not base["recurrenceUntil"] or base["recurrenceUntil"] >= start)
            ):
                result.append(base)
        elif end:
            if base["startDate"] <= end:
                result.append(base)
        else:
            result.append(base)
    result.sort(key=_event_sort_key)

    # In Blöcken abfragen: SQLite begrenzt die Zahl der Platzhalter je Abfrage.
    ids = sorted({event["id"] for event in result})
    members_by_event = {}
    chunk_size = 400
    for offset in range(0, len(ids), chunk_size):
        chunk = ids[offset:offset + chunk_size]
        placeholders = ",".join("?" for _ in chunk)
        for link in conn.execute(
            "SELECT event_id, member_id FROM event_members WHERE event_id IN ({}) "
            "ORDER BY member_id ASC".format(placeholders),
            chunk,
        ).fetchall():
            members_by_event.setdefault(link["event_id"], []).append(link["member_id"])
    for event in result:
        event["memberIds"] = members_by_event.get(event["id"], [])
    return result


def _validate_event_payload(conn, data):
    title = _clean_text(data.get("title"), "Titel", 120, required=True)
    description = _clean_text(data.get("description"), "Notiz", 2000)
    location = _clean_text(data.get("location"), "Ort", 160)

    start_date = _validate_date(data.get("startDate"), "Beginn-Datum")
    end_date = _validate_date(data.get("endDate"), "Ende-Datum")
    raw_all_day = data.get("allDay", False)
    if not isinstance(raw_all_day, bool):
        raise ApiError(400, "Die Angabe ganztägig ist ungültig.")
    all_day = raw_all_day

    start_time = data.get("startTime")
    end_time = data.get("endTime")

    if all_day:
        start_time = None
        end_time = None
        if end_date < start_date:
            raise ApiError(400, "Das Ende darf nicht vor dem Beginn liegen.")
    else:
        start_time = _validate_time(start_time, "Beginn-Uhrzeit")
        end_time = _validate_time(end_time, "Ende-Uhrzeit")
        start_dt = datetime.combine(
            start_date,
            datetime.strptime(start_time, "%H:%M").time(),
        )
        end_dt = datetime.combine(end_date, datetime.strptime(end_time, "%H:%M").time())
        if end_dt <= start_dt:
            raise ApiError(400, "Das Ende muss nach dem Beginn liegen.")

    raw_reminder = data.get("reminderMinutes")
    reminder_minutes = None
    if raw_reminder is not None and raw_reminder != "":
        if isinstance(raw_reminder, bool) or not isinstance(raw_reminder, int):
            raise ApiError(400, "Die Erinnerungszeit ist ungültig.")
        if raw_reminder < 0 or raw_reminder > 43200:
            raise ApiError(400, "Die Erinnerungszeit ist ungültig.")
        reminder_minutes = raw_reminder

    rec_value = data.get("recurrence") or ""
    if not isinstance(rec_value, str) or rec_value not in ("",) + recurrence.EVENT_RECURRENCES:
        raise ApiError(400, "Die Wiederholung ist ungültig.")
    rec_until = None
    if rec_value:
        raw_until = data.get("recurrenceUntil")
        if raw_until:
            until_date = _validate_date(raw_until, "Serienende")
            if until_date < start_date:
                raise ApiError(400, "Das Serienende darf nicht vor dem Beginn liegen.")
            rec_until = until_date.isoformat()

    raw_member_ids = data.get("memberIds") or []
    if not isinstance(raw_member_ids, list):
        raise ApiError(400, "Die Teilnehmerliste ist ungültig.")
    member_ids = []
    seen = set()
    for value in raw_member_ids:
        if isinstance(value, bool) or not isinstance(value, int):
            raise ApiError(400, "Die Teilnehmerliste ist ungültig.")
        if value not in seen:
            seen.add(value)
            member_ids.append(value)
    if member_ids:
        placeholders = ",".join("?" for _ in member_ids)
        existing = conn.execute(
            "SELECT id FROM members WHERE id IN ({})".format(placeholders), member_ids
        ).fetchall()
        existing_ids = {row["id"] for row in existing}
        missing = [mid for mid in member_ids if mid not in existing_ids]
        if missing:
            raise ApiError(400, "Eine ausgewählte Person existiert nicht mehr.")
        # Reihenfolge stabil nach Mitglieds-ID halten (für Farbwahl im Frontend).
        member_ids = sorted(member_ids)

    return {
        "title": title,
        "description": description,
        "location": location,
        "all_day": 1 if all_day else 0,
        "start_date": start_date.isoformat(),
        "start_time": start_time,
        "end_date": end_date.isoformat(),
        "end_time": end_time,
        "reminder_minutes": reminder_minutes,
        "recurrence": rec_value,
        "recurrence_until": rec_until,
        "member_ids": member_ids,
    }


def _insert_event(conn, fields):
    now = _iso_utc()
    cursor = conn.execute(
        "INSERT INTO events (title, description, location, all_day, start_date, "
        "start_time, end_date, end_time, reminder_minutes, recurrence, recurrence_until, "
        "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            fields["title"],
            fields["description"],
            fields["location"],
            fields["all_day"],
            fields["start_date"],
            fields["start_time"],
            fields["end_date"],
            fields["end_time"],
            fields["reminder_minutes"],
            fields["recurrence"],
            fields["recurrence_until"],
            now,
            now,
        ),
    )
    event_id = cursor.lastrowid
    for member_id in fields["member_ids"]:
        conn.execute(
            "INSERT INTO event_members (event_id, member_id) VALUES (?, ?)",
            (event_id, member_id),
        )
    return event_id


def _update_event(conn, event_id, fields):
    conn.execute(
        "UPDATE events SET title = ?, description = ?, location = ?, all_day = ?, "
        "start_date = ?, start_time = ?, end_date = ?, end_time = ?, reminder_minutes = ?, "
        "recurrence = ?, recurrence_until = ?, updated_at = ? WHERE id = ?",
        (
            fields["title"],
            fields["description"],
            fields["location"],
            fields["all_day"],
            fields["start_date"],
            fields["start_time"],
            fields["end_date"],
            fields["end_time"],
            fields["reminder_minutes"],
            fields["recurrence"],
            fields["recurrence_until"],
            _iso_utc(),
            event_id,
        ),
    )
    conn.execute("DELETE FROM event_members WHERE event_id = ?", (event_id,))
    for member_id in fields["member_ids"]:
        conn.execute(
            "INSERT INTO event_members (event_id, member_id) VALUES (?, ?)",
            (event_id, member_id),
        )


def _create_session(conn, token=None):
    raw = token or secrets.token_urlsafe(32)
    now = _now_utc()
    expires = now + timedelta(days=SESSION_DAYS)
    conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (_iso_utc(now),))
    conn.execute(
        "INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)",
        (_token_hash(raw), _iso_utc(now), _iso_utc(expires)),
    )
    return raw


def _all_events_with_members(conn):
    """Alle eigenen Termine inklusive Mitgliedsnamen für den iCal-Export."""
    events = [event for event in _list_events(conn) if not event.get("readOnly")]
    member_rows = conn.execute("SELECT id, name FROM members").fetchall()
    member_names = {row["id"]: row["name"] for row in member_rows}
    return events, member_names


def _imported_event_fields(event):
    return (
        event["title"],
        event["description"],
        event["location"],
        1 if event["allDay"] else 0,
        event["startDate"],
        event["startTime"],
        event["endDate"],
        event["endTime"],
        event["reminderMinutes"],
        event["recurrence"],
        event["recurrenceUntil"],
    )


def _stored_import_fields(row):
    return (
        row["title"],
        row["description"] or "",
        row["location"] or "",
        row["all_day"],
        row["start_date"],
        row["start_time"],
        row["end_date"],
        row["end_time"],
        row["reminder_minutes"],
        row["recurrence"] or "",
        row["recurrence_until"],
    )


def _import_events(conn, events):
    """Importiert VEVENTs und erkennt doppelte Termine."""
    now = _iso_utc()
    imported = updated = skipped = 0
    rows = conn.execute("SELECT * FROM events").fetchall()
    by_uid = {row["external_uid"]: row for row in rows if row["external_uid"]}
    by_signature = {}
    for row in rows:
        signature = ics.import_signature(
            {
                "title": row["title"],
                "startDate": row["start_date"],
                "startTime": row["start_time"],
                "endDate": row["end_date"],
                "endTime": row["end_time"],
            }
        )
        by_signature.setdefault(signature, row)
    with conn:
        for event in events:
            uid = ics.external_uid(event)
            signature = ics.import_signature(event)
            fields = _imported_event_fields(event)
            existing = by_uid.get(uid)
            if existing is not None:
                if _stored_import_fields(existing) == fields:
                    skipped += 1
                    continue
                conn.execute(
                    "UPDATE events SET title = ?, description = ?, location = ?, all_day = ?, "
                    "start_date = ?, start_time = ?, end_date = ?, end_time = ?, "
                    "reminder_minutes = ?, recurrence = ?, recurrence_until = ?, updated_at = ? "
                    "WHERE id = ?",
                    fields + (now, existing["id"]),
                )
                updated += 1
                by_signature[signature] = existing
                continue
            duplicate = by_signature.get(signature)
            if duplicate is not None:
                skipped += 1
                continue
            cursor = conn.execute(
                "INSERT INTO events (title, description, location, all_day, start_date, start_time, "
                "end_date, end_time, reminder_minutes, recurrence, recurrence_until, external_uid, "
                "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                fields + (uid, now, now),
            )
            new_row = {
                "id": cursor.lastrowid,
                "title": event["title"],
                "description": event["description"],
                "location": event["location"],
                "all_day": 1 if event["allDay"] else 0,
                "start_date": event["startDate"],
                "start_time": event["startTime"],
                "end_date": event["endDate"],
                "end_time": event["endTime"],
                "reminder_minutes": event["reminderMinutes"],
                "recurrence": event["recurrence"],
                "recurrence_until": event["recurrenceUntil"],
                "external_uid": uid,
            }
            by_uid[uid] = new_row
            by_signature[signature] = new_row
            imported += 1
    return {"imported": imported, "updated": updated, "skipped": skipped, "total": len(events)}


def _subscriptions_payload(conn):
    rows = conn.execute(
        "SELECT s.*, (SELECT COUNT(*) FROM external_events e WHERE e.subscription_id = s.id) "
        "AS event_count FROM calendar_subscriptions s ORDER BY s.id ASC"
    ).fetchall()
    return {
        "subscriptions": [
            {
                "id": row["id"],
                "name": row["name"],
                "url": row["url"],
                "createdAt": row["created_at"],
                "lastFetchedAt": row["last_fetched_at"],
                "lastError": row["last_error"] or "",
                "eventCount": row["event_count"],
            }
            for row in rows
        ]
    }


# ---------------------------------------------------------------------------
# HTTP-Handler
# ---------------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "Kleeblatt/" + VERSION
    sys_version = ""

    def log_message(self, fmt, *args):
        # Ruhiges, kurzes Logformat für Termux.
        now = datetime.now().strftime("%d.%m.%Y %H:%M:%S")
        sys.stderr.write("[{}] {}\n".format(now, fmt % args))
        sys.stderr.flush()

    # -- Grundgerüst --------------------------------------------------------

    def do_GET(self):
        self._handle("GET")

    def do_HEAD(self):
        self._handle("HEAD")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_DELETE(self):
        self._handle("DELETE")

    def _handle(self, method):
        parsed = urllib.parse.urlsplit(self.path)
        raw_path = parsed.path
        path = urllib.parse.unquote(raw_path)
        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        try:
            if path.startswith("/api/"):
                self._handle_api(method, path, query)
            elif path.startswith("/calendar/"):
                self._handle_feed(method, path, query)
            elif method in ("GET", "HEAD"):
                self._serve_static(method, path)
            else:
                raise ApiError(405, "Methode nicht erlaubt.")
        except ApiError as exc:
            self._send_json(exc.status, {"error": exc.message}, head=(method == "HEAD"))
        except holidays.HolidayUnavailable as exc:
            self._send_json(502, {"error": str(exc)}, head=(method == "HEAD"))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            try:
                self._send_json(
                    500,
                    {"error": "Interner Serverfehler."},
                    head=(method == "HEAD"),
                )
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _start_response(self, status, content_type, length, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        for key, value in SECURITY_HEADERS:
            self.send_header(key, value)
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()

    def _send_json(self, status, payload, extra=None, head=False):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = {"Cache-Control": "no-store"}
        if extra:
            headers.update(extra)
        self._start_response(status, "application/json; charset=utf-8", len(body), headers)
        if not head:
            self.wfile.write(body)

    def _read_json(self):
        content_type = (self.headers.get("Content-Type") or "").split(";")[0]
        if content_type.strip().lower() != "application/json":
            # Schützt vor Formular-Anfragen fremder Webseiten (CSRF).
            raise ApiError(415, "Bitte die Anfrage als JSON senden.")
        length_header = self.headers.get("Content-Length")
        try:
            length = int(length_header) if length_header else 0
        except ValueError:
            raise ApiError(400, "Ungültige Anfrage.")
        if length < 0 or length > MAX_BODY_BYTES:
            raise ApiError(413, "Die Anfrage ist zu groß.")
        raw = self.rfile.read(length) if length else b""
        if not raw:
            raise ApiError(400, "Die Anfrage enthält keine Daten.")
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "Die Anfrage enthält ungültige Daten.")
        if not isinstance(data, dict):
            raise ApiError(400, "Die Anfrage enthält ungültige Daten.")
        return data

    def _is_https(self):
        proto = self.headers.get("X-Forwarded-Proto", "")
        if proto.split(",")[0].strip().lower() == "https":
            return True
        # Der zrok-Frontend beendet TLS und leitet ohne X-Forwarded-Proto weiter.
        return self.headers.get("X-Proxy", "").strip().lower() == "zrok"

    def _cookie_header(self, token, max_age):
        parts = [
            "{}={}".format(SESSION_COOKIE, token),
            "Path=/",
            "HttpOnly",
            "SameSite=Lax",
            "Max-Age={}".format(max_age),
        ]
        if self._is_https():
            parts.append("Secure")
        return "; ".join(parts)

    def _get_session_hash(self, conn):
        header = self.headers.get("Cookie")
        if not header:
            return None
        cookies = SimpleCookie()
        try:
            cookies.load(header)
        except Exception:  # noqa: BLE001
            return None
        morsel = cookies.get(SESSION_COOKIE)
        if morsel is None or not morsel.value:
            return None
        token_hash = _token_hash(morsel.value)
        row = conn.execute(
            "SELECT expires_at FROM sessions WHERE token_hash = ?", (token_hash,)
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] <= _iso_utc():
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            conn.commit()
            return None
        return token_hash

    def _require_auth(self, conn):
        token_hash = self._get_session_hash(conn)
        if not token_hash:
            raise ApiError(401, "Bitte melde dich zuerst an.")
        return token_hash

    def _login_client_key(self):
        return _login_client_key(
            self.client_address[0],
            self.headers.get_all("X-Forwarded-For") or [],
        )

    # -- API-Weiche ---------------------------------------------------------

    def _handle_api(self, method, path, query):
        conn = db.connect()
        try:
            if path == "/api/health" and method == "GET":
                self._send_json(200, {"ok": True, "app": APP_NAME, "version": VERSION})
                return

            if path == "/api/auth/status" and method == "GET":
                settings = db.get_settings(conn)
                if not settings.get("password_hash"):
                    self._send_json(
                        200, {"setupRequired": True, "authenticated": False}
                    )
                    return
                authed = self._get_session_hash(conn) is not None
                if authed:
                    self._send_json(
                        200,
                        {
                            "setupRequired": False,
                            "authenticated": True,
                            "app": _app_payload(conn),
                        },
                    )
                else:
                    state = settings.get("state", "")
                    self._send_json(
                        200,
                        {
                            "setupRequired": False,
                            "authenticated": False,
                            "familyName": settings.get("family_name", ""),
                            "stateName": STATES.get(state, ""),
                        },
                    )
                return

            if path == "/api/setup" and method == "POST":
                self._api_setup(conn)
                return

            if path == "/api/login" and method == "POST":
                self._api_login(conn)
                return

            if path == "/api/logout" and method == "POST":
                token_hash = self._get_session_hash(conn)
                if token_hash:
                    conn.execute(
                        "DELETE FROM sessions WHERE token_hash = ?", (token_hash,)
                    )
                    conn.commit()
                self._send_json(
                    200,
                    {"ok": True},
                    extra={"Set-Cookie": self._cookie_header("", 0)},
                )
                return

            if path == "/api/app" and method == "GET":
                self._require_auth(conn)
                self._send_json(200, {"app": _app_payload(conn)})
                return

            if path == "/api/sync" and method == "GET":
                self._require_auth(conn)
                self._send_json(
                    200,
                    {
                        "version": db.get_sync_version(conn),
                        "today": date.today().isoformat(),
                    },
                )
                return

            if path == "/api/week" and method == "GET":
                self._require_auth(conn)
                raw_start = query.get("start", [""])[0]
                if raw_start:
                    start_day = _validate_date(raw_start, "Startdatum")
                else:
                    today_day = date.today()
                    start_day = today_day - timedelta(days=today_day.weekday())
                end_day = start_day + timedelta(days=6)
                start_iso = start_day.isoformat()
                end_iso = end_day.isoformat()
                events = _list_events(conn, start_iso, end_iso)
                self._send_json(200, family.build_week(conn, start_iso, end_iso, events))
                return

            if path == "/api/settings" and method == "PUT":
                self._require_auth(conn)
                self._api_update_settings(conn)
                return

            if path == "/api/password" and method == "PUT":
                self._require_auth(conn)
                self._api_change_password(conn)
                return

            if path == "/api/calendar-token/regenerate" and method == "POST":
                self._require_auth(conn)
                self._api_regenerate_token(conn)
                return

            if path == "/api/members":
                self._require_auth(conn)
                if method == "GET":
                    self._send_json(200, {"members": _list_members(conn)})
                    return
                if method == "POST":
                    self._api_create_member(conn)
                    return
                raise ApiError(405, "Methode nicht erlaubt.")

            match = MEMBER_PATH_RE.match(path)
            if match:
                self._require_auth(conn)
                member_id = int(match.group(1))
                if method == "PUT":
                    self._api_update_member(conn, member_id)
                    return
                if method == "DELETE":
                    self._api_delete_member(conn, member_id)
                    return
                raise ApiError(405, "Methode nicht erlaubt.")

            if path == "/api/events":
                self._require_auth(conn)
                if method == "GET":
                    start = query.get("start", [None])[0]
                    end = query.get("end", [None])[0]
                    if start:
                        _validate_date(start, "Startdatum")
                    if end:
                        _validate_date(end, "Enddatum")
                    self._send_json(200, {"events": _list_events(conn, start, end)})
                    return
                if method == "POST":
                    self._api_create_event(conn)
                    return
                raise ApiError(405, "Methode nicht erlaubt.")

            match = EVENT_PATH_RE.match(path)
            if match:
                self._require_auth(conn)
                event_id = int(match.group(1))
                if method == "PUT":
                    self._api_update_event(conn, event_id)
                    return
                if method == "DELETE":
                    row = conn.execute(
                        "SELECT id FROM events WHERE id = ?", (event_id,)
                    ).fetchone()
                    if not row:
                        raise ApiError(404, "Termin nicht gefunden.")
                    conn.execute("DELETE FROM events WHERE id = ?", (event_id,))
                    conn.commit()
                    self._send_json(200, {"ok": True})
                    return
                raise ApiError(405, "Methode nicht erlaubt.")

            if path == "/api/calendar/import" and method == "POST":
                self._require_auth(conn)
                data = self._read_json()
                content = data.get("content")
                if not isinstance(content, str) or not content.strip():
                    raise ApiError(400, "Die Kalenderdatei ist leer.")
                if len(content.encode("utf-8", errors="ignore")) > 2 * 1024 * 1024:
                    raise ApiError(400, "Die Kalenderdatei ist zu groß (höchstens 2 MB).")
                try:
                    parsed = ics.parse_ics(content)
                except ics.IcsError as exc:
                    raise ApiError(400, str(exc))
                self._send_json(200, _import_events(conn, parsed))
                return

            if path == "/api/calendar/subscriptions" and method == "GET":
                self._require_auth(conn)
                self._send_json(200, _subscriptions_payload(conn))
                return

            if path == "/api/calendar/subscriptions" and method == "POST":
                self._require_auth(conn)
                data = self._read_json()
                name = _clean_text(data.get("name"), "Name", 80, required=True)
                url = _clean_text(data.get("url"), "Adresse", 500, required=True)
                parsed_url = urllib.parse.urlsplit(url)
                if parsed_url.scheme not in ("http", "https") or not parsed_url.netloc:
                    raise ApiError(
                        400, "Bitte eine gültige Adresse angeben (beginnend mit http:// oder https://)."
                    )
                for row in conn.execute("SELECT url FROM calendar_subscriptions").fetchall():
                    if row["url"].strip().casefold() == url.casefold():
                        raise ApiError(409, "Dieser Kalender ist bereits abonniert.")
                with conn:
                    cursor = conn.execute(
                        "INSERT INTO calendar_subscriptions (name, url, created_at) VALUES (?, ?, ?)",
                        (name, url, _iso_utc()),
                    )
                ics.refresh_subscription(conn, cursor.lastrowid)
                self._send_json(201, _subscriptions_payload(conn))
                return

            match = CAL_SUB_REFRESH_RE.match(path)
            if match and method == "POST":
                self._require_auth(conn)
                sub_id = int(match.group(1))
                row = conn.execute(
                    "SELECT id FROM calendar_subscriptions WHERE id = ?", (sub_id,)
                ).fetchone()
                if not row:
                    raise ApiError(404, "Kalender-Abo nicht gefunden.")
                self._read_json()
                try:
                    ics.refresh_subscription(conn, sub_id, raise_errors=True)
                except ics.IcsError as exc:
                    raise ApiError(502, str(exc))
                self._send_json(200, _subscriptions_payload(conn))
                return

            match = CAL_SUB_RE.match(path)
            if match:
                self._require_auth(conn)
                sub_id = int(match.group(1))
                if method == "DELETE":
                    row = conn.execute(
                        "SELECT id FROM calendar_subscriptions WHERE id = ?", (sub_id,)
                    ).fetchone()
                    if not row:
                        raise ApiError(404, "Kalender-Abo nicht gefunden.")
                    with conn:
                        conn.execute("DELETE FROM calendar_subscriptions WHERE id = ?", (sub_id,))
                    self._send_json(200, _subscriptions_payload(conn))
                    return
                raise ApiError(405, "Methode nicht erlaubt.")

            if path == "/api/backups" and method == "GET":
                self._require_auth(conn)
                self._send_json(200, backup.backups_payload())
                return

            if path == "/api/backups/run" and method == "POST":
                self._require_auth(conn)
                self._read_json()
                try:
                    payload = backup.run_now()
                except backup.BackupError as exc:
                    raise ApiError(400, str(exc))
                self._send_json(200, payload)
                return

            if path == "/api/backups/restore" and method == "POST":
                self._require_auth(conn)
                data = self._read_json()
                name = data.get("name")
                if not isinstance(name, str) or not name:
                    raise ApiError(400, "Bitte eine Sicherung auswählen.")
                if backup.resolve_backup(name) is None:
                    raise ApiError(404, "Sicherung nicht gefunden.")
                try:
                    backup.restore_backup(name)
                except backup.BackupError as exc:
                    raise ApiError(400, str(exc))
                fresh = db.connect()
                try:
                    # Alte Sitzungen aus der Sicherung gelten nicht weiter:
                    # alle Geräte müssen sich neu anmelden, nur dieses Gerät
                    # bekommt eine neue Sitzung.
                    with fresh:
                        fresh.execute("DELETE FROM sessions")
                        raw_session = _create_session(fresh)
                    payload = {
                        "ok": True,
                        "restored": name,
                        "app": _app_payload(fresh),
                    }
                finally:
                    fresh.close()
                self._send_json(
                    200,
                    payload,
                    extra={
                        "Set-Cookie": self._cookie_header(
                            raw_session, SESSION_DAYS * 86400
                        )
                    },
                )
                return

            match = BACKUP_PATH_RE.match(path)
            if match and method == "GET":
                self._require_auth(conn)
                file_path = backup.resolve_backup(match.group(1))
                if file_path is None:
                    raise ApiError(404, "Sicherung nicht gefunden.")
                body = file_path.read_bytes()
                self._start_response(
                    200,
                    "application/octet-stream",
                    len(body),
                    {
                        "Cache-Control": "no-store",
                        "Content-Disposition": 'attachment; filename="{}"'.format(
                            file_path.name
                        ),
                    },
                )
                self.wfile.write(body)
                return

            if path == "/api/holidays" and method == "GET":
                self._require_auth(conn)
                settings = db.get_settings(conn)
                state = query.get("state", [settings.get("state", "")])[0]
                year_raw = query.get("year", [""])[0]
                try:
                    year = int(year_raw)
                except (ValueError, TypeError):
                    raise ApiError(400, "Bitte ein gültiges Jahr angeben.")
                if state not in STATES:
                    raise ApiError(400, "Bitte ein gültiges Bundesland angeben.")
                data = holidays.get_holidays(conn, state, year)
                self._send_json(200, data)
                return

            if path == "/api/today" and method == "GET":
                self._require_auth(conn)
                default_day = datetime.now().strftime("%Y-%m-%d")
                day = _validate_date(query.get("date", [default_day])[0], "Datum").isoformat()
                events = _list_events(conn, day, day)
                self._send_json(200, family.build_today(conn, day, events))
                return

            if family.owns_path(path):
                self._require_auth(conn)
                result = family.handle_api(conn, method, path, query, self._read_json)
                if result is not None:
                    self._send_json(result[0], result[1])
                    return

            raise ApiError(404, "Nicht gefunden.")
        finally:
            conn.close()

    # -- Auth-Endpunkte -----------------------------------------------------

    def _api_setup(self, conn):
        if db.is_configured(conn):
            raise ApiError(409, "Der Kalender ist bereits eingerichtet.")
        data = self._read_json()

        family_name = _clean_text(data.get("familyName"), "Familienname", 60, required=True)
        state = _validate_state(data.get("state"))
        password = data.get("password")
        problem = validate_new_password(password)
        if problem:
            raise ApiError(400, problem)

        raw_members = data.get("members")
        if not isinstance(raw_members, list):
            raise ApiError(400, "Bitte mindestens eine Person angeben.")
        names = []
        seen = set()
        for item in raw_members:
            if isinstance(item, dict):
                raw_name = item.get("name")
            else:
                raw_name = item
            if not isinstance(raw_name, str) or not raw_name.strip():
                continue
            name = _clean_text(raw_name, "Name", 40, required=True)
            key = name.casefold()
            if key in seen:
                raise ApiError(400, "Jede Person braucht einen eindeutigen Namen.")
            seen.add(key)
            names.append(name)
        if not names:
            raise ApiError(400, "Bitte mindestens eine Person angeben.")
        if len(names) > MAX_MEMBERS:
            raise ApiError(
                400, "Höchstens {} Personen sind möglich.".format(MAX_MEMBERS)
            )

        token = secrets.token_urlsafe(24)
        now = _iso_utc()
        # Schreibtransaktion von Beginn an sperren, damit zwei gleichzeitige
        # Setup-Anfragen nicht beide durchrutschen.
        conn.execute("BEGIN IMMEDIATE")
        try:
            if db.is_configured(conn):
                raise ApiError(409, "Der Kalender ist bereits eingerichtet.")
            db.set_setting(conn, "family_name", family_name)
            db.set_setting(conn, "state", state)
            db.set_setting(conn, "password_hash", hash_password(password))
            db.set_setting(conn, "calendar_token", token)
            db.set_setting(conn, "created_at", now)
            for index, name in enumerate(names):
                conn.execute(
                    "INSERT INTO members (name, color, created_at) VALUES (?, ?, ?)",
                    (name, MEMBER_COLORS[index % len(MEMBER_COLORS)], now),
                )
            # Direkt anmelden.
            raw_session = _create_session(conn)
            conn.commit()
        except Exception:
            conn.rollback()
            raise

        self._send_json(
            200,
            {"app": _app_payload(conn)},
            extra={"Set-Cookie": self._cookie_header(raw_session, SESSION_DAYS * 86400)},
        )

    def _api_login(self, conn):
        settings = db.get_settings(conn)
        if not settings.get("password_hash"):
            raise ApiError(409, "Der Kalender ist noch nicht eingerichtet.")
        client_key = self._login_client_key()
        if _client_blocked(client_key):
            raise ApiError(429, "Zu viele Versuche. Bitte in ein paar Minuten erneut probieren.")
        data = self._read_json()
        password = data.get("password")
        if not isinstance(password, str) or not verify_password(
            password, settings["password_hash"]
        ):
            _record_login_fail(client_key)
            raise ApiError(401, "Das Passwort stimmt nicht.")
        _clear_login_fails(client_key)
        raw_session = _create_session(conn)
        conn.commit()
        self._send_json(
            200,
            {"app": _app_payload(conn)},
            extra={"Set-Cookie": self._cookie_header(raw_session, SESSION_DAYS * 86400)},
        )

    # -- Einstellungen ------------------------------------------------------

    def _api_update_settings(self, conn):
        data = self._read_json()
        updates = {}
        if "familyName" in data:
            updates["family_name"] = _clean_text(
                data.get("familyName"), "Familienname", 60, required=True
            )
        if "state" in data:
            updates["state"] = _validate_state(data.get("state"))
        if not updates:
            raise ApiError(400, "Es gibt nichts zu speichern.")
        with conn:
            for key, value in updates.items():
                db.set_setting(conn, key, value)
        self._send_json(200, {"app": _app_payload(conn)})

    def _api_change_password(self, conn):
        token_hash = self._require_auth(conn)
        client_key = self._login_client_key()
        if _client_blocked(client_key):
            raise ApiError(429, "Zu viele Versuche. Bitte in ein paar Minuten erneut probieren.")
        data = self._read_json()
        current = data.get("currentPassword")
        new = data.get("newPassword")
        settings = db.get_settings(conn)
        if not isinstance(current, str) or not verify_password(
            current, settings.get("password_hash", "")
        ):
            _record_login_fail(client_key)
            raise ApiError(400, "Das aktuelle Passwort stimmt nicht.")
        problem = validate_new_password(new)
        if problem:
            raise ApiError(400, problem)
        with conn:
            db.set_setting(conn, "password_hash", hash_password(new))
            conn.execute(
                "DELETE FROM sessions WHERE token_hash != ?", (token_hash,)
            )
        _clear_login_fails(client_key)
        self._send_json(200, {"ok": True})

    def _api_regenerate_token(self, conn):
        token = secrets.token_urlsafe(24)
        with conn:
            db.set_setting(conn, "calendar_token", token)
        self._send_json(200, {"app": _app_payload(conn)})

    # -- Mitglieder ---------------------------------------------------------

    def _api_create_member(self, conn):
        data = self._read_json()
        name = _clean_text(data.get("name"), "Name", 40, required=True)
        count = conn.execute("SELECT COUNT(*) AS n FROM members").fetchone()["n"]
        if count >= MAX_MEMBERS:
            raise ApiError(
                400, "Höchstens {} Personen sind möglich.".format(MAX_MEMBERS)
            )
        if _find_member_by_name(conn, name) is not None:
            raise ApiError(409, "Eine Person mit diesem Namen gibt es schon.")
        color = data.get("color")
        if color is not None:
            color = _validate_color(color)
        else:
            color = _next_color(conn)
        with conn:
            conn.execute(
                "INSERT INTO members (name, color, created_at) VALUES (?, ?, ?)",
                (name, color, _iso_utc()),
            )
        self._send_json(201, {"members": _list_members(conn)})

    def _api_update_member(self, conn, member_id):
        data = self._read_json()
        row = conn.execute("SELECT * FROM members WHERE id = ?", (member_id,)).fetchone()
        if not row:
            raise ApiError(404, "Person nicht gefunden.")
        name = _clean_text(data.get("name", row["name"]), "Name", 40, required=True)
        if _find_member_by_name(conn, name, exclude_id=member_id) is not None:
            raise ApiError(409, "Eine Person mit diesem Namen gibt es schon.")
        color = data.get("color", row["color"])
        color = _validate_color(color)
        with conn:
            conn.execute(
                "UPDATE members SET name = ?, color = ? WHERE id = ?",
                (name, color, member_id),
            )
        self._send_json(200, {"members": _list_members(conn)})

    def _api_delete_member(self, conn, member_id):
        row = conn.execute("SELECT id FROM members WHERE id = ?", (member_id,)).fetchone()
        if not row:
            raise ApiError(404, "Person nicht gefunden.")
        with conn:
            conn.execute("DELETE FROM members WHERE id = ?", (member_id,))
        self._send_json(200, {"members": _list_members(conn)})

    # -- Termine ------------------------------------------------------------

    def _api_create_event(self, conn):
        data = self._read_json()
        fields = _validate_event_payload(conn, data)
        with conn:
            event_id = _insert_event(conn, fields)
        self._send_json(201, {"event": _get_event(conn, event_id)})

    def _api_update_event(self, conn, event_id):
        row = conn.execute("SELECT id FROM events WHERE id = ?", (event_id,)).fetchone()
        if not row:
            raise ApiError(404, "Termin nicht gefunden.")
        data = self._read_json()
        fields = _validate_event_payload(conn, data)
        with conn:
            _update_event(conn, event_id, fields)
        self._send_json(200, {"event": _get_event(conn, event_id)})

    # -- iCal-Feed ----------------------------------------------------------

    def _handle_feed(self, method, path, query):
        if method not in ("GET", "HEAD"):
            raise ApiError(405, "Methode nicht erlaubt.")
        match = FEED_PATH_RE.match(path)
        if not match:
            raise ApiError(404, "Kalender nicht gefunden.")
        conn = db.connect()
        try:
            settings = db.get_settings(conn)
            expected = settings.get("calendar_token", "")
            if not expected or not hmac.compare_digest(match.group(1), expected):
                raise ApiError(404, "Kalender nicht gefunden.")

            include_holidays = query.get("holidays", ["0"])[0].lower() in (
                "1",
                "true",
                "yes",
            )
            events, member_names = _all_events_with_members(conn)
            holiday_items = []
            state = settings.get("state", "")
            if include_holidays and state in STATES:
                current_year = _now_utc().year
                for year in range(current_year - 1, current_year + 3):
                    try:
                        data = holidays.get_holidays(conn, state, year)
                    except holidays.HolidayUnavailable:
                        continue
                    holiday_items.extend(data.get("public", []))
                    holiday_items.extend(data.get("school", []))

            family = settings.get("family_name", "Familie")
            feed_name = family + " – Familienkalender"
            if include_holidays:
                feed_name += " mit Ferien & Feiertagen"
            body = ical.build_calendar(
                events,
                member_names=member_names,
                holidays=holiday_items,
                state=state,
                feed_name=feed_name,
            ).encode("utf-8")
            headers = {
                "Cache-Control": "no-store",
                "Content-Disposition": 'inline; filename="familienkalender.ics"',
                "Access-Control-Allow-Origin": "*",
            }
            self._start_response(
                200, "text/calendar; charset=utf-8", len(body), headers
            )
            if method != "HEAD":
                self.wfile.write(body)
        finally:
            conn.close()

    # -- Statische Dateien --------------------------------------------------

    def _serve_static(self, method, path):
        if path == "/":
            relative = "index.html"
        elif path == "/favicon.ico":
            relative = "icons/icon-192.png"
        else:
            relative = path.lstrip("/")

        if (
            ".." in relative.split("/")
            or relative.startswith(".")
            or "\\" in relative
            or "\x00" in relative
        ):
            raise ApiError(404, "Nicht gefunden.")
        suffix = Path(relative).suffix.lower()
        if suffix not in STATIC_TYPES:
            raise ApiError(404, "Nicht gefunden.")
        static_root = STATIC_DIR.resolve()
        try:
            file_path = (static_root / relative).resolve()
            file_path.relative_to(static_root)
            exists = file_path.is_file()
        except (ValueError, OSError):
            raise ApiError(404, "Nicht gefunden.")
        if not exists:
            raise ApiError(404, "Nicht gefunden.")

        body = file_path.read_bytes()
        self._start_response(
            200, STATIC_TYPES[suffix], len(body), {"Cache-Control": "no-cache"}
        )
        if method != "HEAD":
            self.wfile.write(body)


class KleeblattServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def create_server(host, port):
    return KleeblattServer((host, port), Handler)


def reset_password_direct(conn, new_password):
    """Setzt das Familienpasswort direkt in der Datenbank (CLI)."""
    problem = validate_new_password(new_password)
    if problem:
        raise ValueError(problem)
    with conn:
        db.set_setting(conn, "password_hash", hash_password(new_password))
        conn.execute("DELETE FROM sessions")
