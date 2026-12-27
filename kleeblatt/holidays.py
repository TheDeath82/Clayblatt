"""Feiertage und Schulferien für Deutschland.

Datenquelle: OpenHolidays API (https://openholidaysapi.org), frei nutzbar,
Daten unter ODbL. Ergebnisse werden pro Bundesland und Jahr in SQLite
zwischengespeichert, damit der Kalender auch bei Ausfall der API und ohne
Netzwerk weiter funktioniert.
"""

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from .config import STATES

API_BASE = "https://openholidaysapi.org"
CACHE_TTL_SECONDS = 7 * 24 * 60 * 60
REQUEST_TIMEOUT = 12
USER_AGENT = "Kleeblatt-Familienkalender/1.0 (self-hosted)"


class HolidayUnavailable(Exception):
    """Die Daten konnten weder frisch noch aus dem Cache geladen werden."""


def _utc_now():
    return datetime.now(timezone.utc)


def _iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_ts(value):
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(
            tzinfo=timezone.utc
        )
    except (ValueError, TypeError):
        return None


def _pick_name(item):
    names = item.get("name")
    if isinstance(names, list):
        german = None
        for entry in names:
            if not isinstance(entry, dict):
                continue
            text = (entry.get("text") or "").strip()
            if not text:
                continue
            lang = (entry.get("language") or "").upper()
            if lang == "DE":
                german = text
                break
            if german is None:
                german = text
        return german or ""
    if isinstance(names, str):
        return names.strip()
    return ""


def _fetch_kind(state, year, kind):
    """Lädt eine Art (public/school) von der OpenHolidays API."""
    endpoint = "PublicHolidays" if kind == "public" else "SchoolHolidays"
    params = urllib.parse.urlencode(
        {
            "countryIsoCode": "DE",
            "subdivisionCode": "DE-" + state,
            "languageIsoCode": "DE",
            "validFrom": "{}-01-01".format(year),
            "validTo": "{}-12-31".format(year),
        }
    )
    request = urllib.request.Request(
        "{}/{}?{}".format(API_BASE, endpoint, params),
        headers={"Accept": "application/json", "User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
        data = json.loads(response.read().decode("utf-8"))
    if not isinstance(data, list):
        raise ValueError("Unerwartete Antwort der Feiertags-API")

    result = []
    seen = set()
    for item in data:
        if not isinstance(item, dict):
            continue
        name = _pick_name(item)
        start = item.get("startDate")
        end = item.get("endDate") or start
        if not name or not start or not end:
            continue
        key = (name, start, end)
        if key in seen:
            continue
        seen.add(key)
        result.append(
            {
                "id": item.get("id") or "{}-{}-{}".format(kind, state, start),
                "type": kind,
                "name": name,
                "startDate": start,
                "endDate": end,
            }
        )
    result.sort(key=lambda h: (h["startDate"], h["endDate"], h["name"]))
    return result


def fetch_upstream(state, year):
    """Holt Feiertage und Schulferien parallel und normalisiert sie."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        public_future = pool.submit(_fetch_kind, state, year, "public")
        school_future = pool.submit(_fetch_kind, state, year, "school")
        public = public_future.result()
        school = school_future.result()
    return {
        "state": state,
        "year": year,
        "public": public,
        "school": school,
    }


def _load_cached(conn, state, year):
    row = conn.execute(
        "SELECT fetched_at, payload FROM holiday_cache WHERE state = ? AND year = ?",
        (state, year),
    ).fetchone()
    if not row:
        return None, None
    try:
        payload = json.loads(row["payload"])
    except (ValueError, TypeError):
        return None, None
    if not isinstance(payload, dict):
        return None, None
    return row["fetched_at"], payload


def _with_meta(payload, fetched_at, stale):
    result = dict(payload)
    result["cache"] = {"updatedAt": fetched_at, "stale": bool(stale)}
    return result


def get_holidays(conn, state, year, force_refresh=False):
    """Liefert öffentliche Feiertage und Schulferien für Land und Jahr.

    Frische Daten kommen aus dem Cache (7 Tage gültig). Ist die API nicht
    erreichbar, wird ein älterer Cache-Stand verwendet und als ``stale``
    markiert. Ohne Cache-Stand wird HolidayUnavailable ausgelöst.
    """
    if state not in STATES:
        raise ValueError("Unbekanntes Bundesland.")
    if not isinstance(year, int) or year < 2000 or year > 2100:
        raise ValueError("Ungültiges Jahr.")

    fetched_at, cached = _load_cached(conn, state, year)
    if cached is not None and not force_refresh and fetched_at:
        parsed = _parse_ts(fetched_at)
        if parsed is not None:
            age = (_utc_now() - parsed).total_seconds()
            if 0 <= age < CACHE_TTL_SECONDS:
                return _with_meta(cached, fetched_at, stale=False)

    try:
        payload = fetch_upstream(state, year)
    except Exception as exc:  # noqa: BLE001 - jede Störung soll auf Cache fallen
        if cached is not None:
            return _with_meta(cached, fetched_at or "", stale=True)
        raise HolidayUnavailable(
            "Feiertage und Ferien konnten nicht geladen werden. "
            "Bitte später erneut versuchen."
        ) from exc

    fetched_at = _iso(_utc_now())
    conn.execute(
        "INSERT INTO holiday_cache (state, year, fetched_at, payload) "
        "VALUES (?, ?, ?, ?) "
        "ON CONFLICT(state, year) DO UPDATE SET "
        "fetched_at = excluded.fetched_at, payload = excluded.payload",
        (state, year, fetched_at, json.dumps(payload, ensure_ascii=False)),
    )
    conn.commit()
    return _with_meta(payload, fetched_at, stale=False)
