"""iCalendar-Export (RFC 5545) für Kalender-Abos."""

import hashlib
from datetime import date, datetime, timedelta, timezone

TIMEZONE = "Europe/Berlin"

VTIMEZONE = [
    "BEGIN:VTIMEZONE",
    "TZID:" + TIMEZONE,
    "BEGIN:DAYLIGHT",
    "TZOFFSETFROM:+0100",
    "TZOFFSETTO:+0200",
    "TZNAME:CEST",
    "DTSTART:19700329T020000",
    "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
    "END:DAYLIGHT",
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0200",
    "TZOFFSETTO:+0100",
    "TZNAME:CET",
    "DTSTART:19701025T030000",
    "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
    "END:STANDARD",
    "END:VTIMEZONE",
]


def escape_text(value):
    """Maskiert Text nach RFC 5545 Abschnitt 3.3.11."""
    text = str(value or "").replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\\", "\\\\")
    text = text.replace(";", "\\;").replace(",", "\\,")
    text = text.replace("\n", "\\n")
    # Steuerzeichen entfernen, Tabs zu Leerzeichen.
    return "".join(ch if (ch == "\t" or ord(ch) >= 32) else " " for ch in text)


def fold_line(line):
    """Faltet Zeilen auf höchstens 75 Oktette, ohne UTF-8 zu zerteilen."""
    if len(line.encode("utf-8")) <= 75:
        return line
    parts = []
    current = ""
    current_bytes = 0
    limit = 75
    for char in line:
        size = len(char.encode("utf-8"))
        if current_bytes + size > limit and current:
            parts.append(current)
            current = " " + char
            current_bytes = 1 + size
        else:
            current += char
            current_bytes += size
    parts.append(current)
    return "\r\n".join(parts)


def _utc_stamp(dt=None):
    if dt is None:
        dt = datetime.now(timezone.utc)
    return dt.strftime("%Y%m%dT%H%M%SZ")


def _parse_iso_utc(value):
    if not value:
        return None
    try:
        text = value.replace("Z", "+00:00")
        parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def _parse_date(value):
    return datetime.strptime(value, "%Y-%m-%d").date()


def _ics_date(value):
    if isinstance(value, str):
        value = _parse_date(value)
    return value.strftime("%Y%m%d")


def _ics_local(date_value, time_value):
    parsed = _parse_date(date_value)
    hour, minute = (int(part) for part in time_value.split(":"))
    return "{:04d}{:02d}{:02d}T{:02d}{:02d}00".format(
        parsed.year, parsed.month, parsed.day, hour, minute
    )


def _holiday_uid(state, holiday):
    raw = "|".join(
        [
            state,
            holiday["type"],
            holiday["name"],
            holiday["startDate"],
            holiday["endDate"],
        ]
    )
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:20]
    return "ferien-{}@kleeblatt.local".format(digest)


RECURRENCE_RULES = {
    "daily": "FREQ=DAILY",
    "weekly": "FREQ=WEEKLY",
    "biweekly": "FREQ=WEEKLY;INTERVAL=2",
    "monthly": "FREQ=MONTHLY",
    "yearly": "FREQ=YEARLY",
}


def _event_lines(event, member_names, stamp):
    lines = ["BEGIN:VEVENT"]
    uid = "termin-{}@kleeblatt.local".format(event["id"])
    lines.append("UID:" + uid)
    lines.append("DTSTAMP:" + stamp)
    modified = _parse_iso_utc(event.get("updatedAt"))
    if modified:
        lines.append("LAST-MODIFIED:" + _utc_stamp(modified))
    created = _parse_iso_utc(event.get("createdAt"))
    if created:
        lines.append("CREATED:" + _utc_stamp(created))

    if event["allDay"]:
        start = _parse_date(event["startDate"])
        end = _parse_date(event["endDate"]) + timedelta(days=1)
        lines.append("DTSTART;VALUE=DATE:" + _ics_date(start))
        lines.append("DTEND;VALUE=DATE:" + _ics_date(end))
        lines.append("X-MICROSOFT-CDO-ALLDAYEVENT:TRUE")
        lines.append("TRANSP:TRANSPARENT")
    else:
        lines.append(
            "DTSTART;TZID={}:{}".format(
                TIMEZONE, _ics_local(event["startDate"], event["startTime"])
            )
        )
        lines.append(
            "DTEND;TZID={}:{}".format(
                TIMEZONE, _ics_local(event["endDate"], event["endTime"])
            )
        )
        lines.append("TRANSP:OPAQUE")

    rule = RECURRENCE_RULES.get(event.get("recurrence") or "")
    if rule:
        until = event.get("recurrenceUntil")
        if until:
            until_date = _parse_date(until)
            if event["allDay"]:
                rule += ";UNTIL=" + _ics_date(until_date)
            else:
                rule += ";UNTIL=" + until_date.strftime("%Y%m%dT235959Z")
        lines.append("RRULE:" + rule)

    lines.append("SUMMARY:" + escape_text(event["title"]))
    if event.get("location"):
        lines.append("LOCATION:" + escape_text(event["location"]))

    description_parts = []
    if event.get("description"):
        description_parts.append(event["description"])
    names = [
        member_names[mid] for mid in event.get("memberIds", []) if mid in member_names
    ]
    if names:
        description_parts.append("Mit: " + ", ".join(names))
    if description_parts:
        lines.append("DESCRIPTION:" + escape_text("\n\n".join(description_parts)))
    if names:
        lines.append("CATEGORIES:" + escape_text(",".join(names)))

    reminder = event.get("reminderMinutes")
    if reminder is not None:
        try:
            minutes = max(0, int(reminder))
        except (TypeError, ValueError):
            minutes = None
        if minutes is not None:
            lines.append("BEGIN:VALARM")
            lines.append("ACTION:DISPLAY")
            lines.append("DESCRIPTION:" + escape_text("Erinnerung: " + event["title"]))
            lines.append("TRIGGER:PT0S" if minutes == 0 else "TRIGGER:-PT{}M".format(minutes))
            lines.append("END:VALARM")

    lines.append("END:VEVENT")
    return lines


def _holiday_lines(holiday, state, stamp):
    lines = ["BEGIN:VEVENT"]
    lines.append("UID:" + _holiday_uid(state, holiday))
    lines.append("DTSTAMP:" + stamp)
    start = _parse_date(holiday["startDate"])
    end = _parse_date(holiday["endDate"]) + timedelta(days=1)
    if end <= start:
        end = start + timedelta(days=1)
    lines.append("DTSTART;VALUE=DATE:" + _ics_date(start))
    lines.append("DTEND;VALUE=DATE:" + _ics_date(end))
    lines.append("SUMMARY:" + escape_text(holiday["name"]))
    lines.append(
        "CATEGORIES:"
        + ("Feiertag" if holiday["type"] == "public" else "Schulferien")
    )
    lines.append("TRANSP:TRANSPARENT")
    lines.append("X-MICROSOFT-CDO-ALLDAYEVENT:TRUE")
    lines.append("END:VEVENT")
    return lines


def build_calendar(events, member_names=None, holidays=None, state="", feed_name=""):
    """Erstellt einen vollständigen iCalendar-String.

    events: Liste von Event-Dicts (camelCase wie in der API)
    member_names: dict member_id -> name
    holidays: Liste von Ferien-/Feiertags-Dicts (nur wenn gewünscht)
    """
    member_names = member_names or {}
    stamp = _utc_stamp()
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Kleeblatt Familienkalender//DE",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:" + escape_text(feed_name or "Familienkalender"),
        "X-WR-TIMEZONE:" + TIMEZONE,
        "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
        "X-PUBLISHED-TTL:PT6H",
    ]
    lines.extend(VTIMEZONE)

    for event in events:
        lines.extend(_event_lines(event, member_names, stamp))

    seen = set()
    for holiday in holidays or []:
        key = (
            holiday.get("type"),
            holiday.get("name"),
            holiday.get("startDate"),
            holiday.get("endDate"),
        )
        if key in seen or not holiday.get("startDate") or not holiday.get("endDate"):
            continue
        seen.add(key)
        lines.extend(_holiday_lines(holiday, state, stamp))

    lines.append("END:VCALENDAR")
    body = "\r\n".join(fold_line(line) for line in lines) + "\r\n"
    return body
