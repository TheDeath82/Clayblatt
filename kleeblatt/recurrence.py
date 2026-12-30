"""Wiederkehrende Termine und Aufgaben (reine Rechenfunktionen)."""

import calendar
from datetime import date, datetime, timedelta, timezone

EVENT_RECURRENCES = ("daily", "weekly", "biweekly", "monthly", "yearly")
TASK_REPEAT_UNITS = ("day", "week", "month", "year")
MAX_OCCURRENCES = 800


def utc_now_iso(dt=None):
    return (dt or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_date(value):
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    return datetime.strptime(str(value), "%Y-%m-%d").date()


def days_in_month(year, month):
    return calendar.monthrange(year, month)[1]


def add_months(day, months):
    """Addiert Monate und rundet auf den letzten Tag des Monats ab."""
    total = day.year * 12 + (day.month - 1) + months
    year, month = divmod(total, 12)
    month += 1
    return date(year, month, min(day.day, days_in_month(year, month)))


def _occurrence_start(base, recurrence, index):
    if recurrence == "daily":
        return base + timedelta(days=index)
    if recurrence == "weekly":
        return base + timedelta(weeks=index)
    if recurrence == "biweekly":
        return base + timedelta(weeks=2 * index)
    if recurrence == "monthly":
        return add_months(base, index)
    if recurrence == "yearly":
        return add_months(base, 12 * index)
    return base


def _first_index(base, recurrence, range_start, duration):
    """Schätzt den ersten Index, dessen Vorkommen in den Zeitraum reicht."""
    probe = range_start - timedelta(days=max(duration, 0))
    if probe <= base:
        return 0
    if recurrence == "daily":
        return (probe - base).days
    if recurrence == "weekly":
        return max(0, (probe - base).days // 7)
    if recurrence == "biweekly":
        return max(0, (probe - base).days // 14)
    if recurrence == "monthly":
        months = (probe.year - base.year) * 12 + (probe.month - base.month) - 1
        return max(0, months)
    if recurrence == "yearly":
        return max(0, probe.year - base.year - 1)
    return 0


def expand_event(event, range_start, range_end):
    """Gibt alle Vorkommen eines Termins zurück, die sich mit dem Zeitraum überschneiden.

    ``event`` ist ein Termin-Dict (camelCase wie in der API). Das Ergebnis
    enthält Kopien mit angepasstem ``startDate``/``endDate``. ``range_start``
    und ``range_end`` sind ``date``-Objekte.
    """
    recurrence = event.get("recurrence") or ""
    if recurrence not in EVENT_RECURRENCES:
        return [event]
    base = parse_date(event["startDate"])
    end = parse_date(event["endDate"])
    duration = max(0, (end - base).days)
    until = None
    if event.get("recurrenceUntil"):
        until = parse_date(event["recurrenceUntil"])

    index = _first_index(base, recurrence, range_start, duration)
    results = []
    for _ in range(MAX_OCCURRENCES):
        start = _occurrence_start(base, recurrence, index)
        if start > range_end:
            break
        if until is not None and start > until:
            break
        occ_end = start + timedelta(days=duration)
        if occ_end >= range_start:
            item = dict(event)
            item["startDate"] = start.isoformat()
            item["endDate"] = occ_end.isoformat()
            # Beginn und Ende der Serie, damit die Oberfläche beim Bearbeiten
            # eines Vorkommens die ganze Serie trifft statt nur diesen Tag.
            item["seriesStartDate"] = base.isoformat()
            item["seriesEndDate"] = end.isoformat()
            results.append(item)
        index += 1
    return results


def parse_event_start(event, start_date=None):
    """Liefert Beginn als lokalen ``datetime`` (für Erinnerungen)."""
    day = parse_date(start_date or event["startDate"])
    if event.get("allDay") or not event.get("startTime"):
        return datetime(day.year, day.month, day.day, 0, 0)
    hour, minute = (int(part) for part in event["startTime"].split(":"))
    return datetime(day.year, day.month, day.day, hour, minute)


def advance_task_date(due, unit, every):
    """Nächster Fälligkeitstag einer wiederkehrenden Aufgabe."""
    every = max(1, int(every or 1))
    if unit == "day":
        return due + timedelta(days=every)
    if unit == "week":
        return due + timedelta(weeks=every)
    if unit == "month":
        return add_months(due, every)
    if unit == "year":
        return add_months(due, 12 * every)
    return due


def next_task_due(due, unit, every, not_before):
    """Nächster Termin nach dem Erledigen: liegt nach ``not_before``."""
    if unit not in TASK_REPEAT_UNITS:
        return None
    current = due
    for _ in range(1000):
        current = advance_task_date(current, unit, every)
        if current > not_before:
            return current
    return current
