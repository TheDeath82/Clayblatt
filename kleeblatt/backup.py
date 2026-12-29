"""Automatische Datensicherung für Kleeblatt (nur Standardbibliothek).

Sicherungen liegen als SQLite-Dateien in ``data/backups``:

- ``daily-YYYY-MM-DD.db``: ein Stand pro Tag, die letzten 7 bleiben erhalten
- ``weekly-YYYY-Www.db``: ein Stand pro Kalenderwoche, die letzten 4 bleiben
- ``pre-restore-YYYY-MM-DDTHHMMSS.db``: Sicherung vor dem Wiederherstellen,
  die letzten 3 bleiben

Zusätzlich wird die neueste Tagessicherung in den gemeinsamen Speicher des
Tablets kopiert (Termux: ``~/storage/shared/Kleeblatt-Backups``), sofern dieser
erreichbar ist.
"""

import os
import re
import secrets
import shutil
import sqlite3
import threading
import traceback
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

from . import db

DAILY_KEEP = 7
WEEKLY_KEEP = 4
PRE_RESTORE_KEEP = 3
CHECK_INTERVAL_SECONDS = 300
SHARED_FOLDER_NAME = "Kleeblatt-Backups"
SHARED_FILE_NAME = "kleeblatt-backup.db"

_NAME_RE = re.compile(r"^(daily|weekly|pre-restore)-[0-9A-Za-z][0-9A-Za-z-]*\.db$")
_KINDS = ("daily", "weekly", "pre-restore")
_KEEP = {
    "daily": DAILY_KEEP,
    "weekly": WEEKLY_KEEP,
    "pre-restore": PRE_RESTORE_KEEP,
}
_REQUIRED_TABLES = {"settings", "members", "events", "event_members", "sessions"}

_BACKUP_LOCK = threading.Lock()


class BackupError(Exception):
    """Sicherung konnte nicht erstellt oder wiederhergestellt werden."""


def backup_dir():
    return db.DATA_DIR / "backups"


def _local_now():
    return datetime.now()


def _iso_utc_from_ts(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )


def _daily_name(now):
    return "daily-{}.db".format(now.strftime("%Y-%m-%d"))


def _weekly_name(now):
    iso = now.isocalendar()
    return "weekly-{}-W{:02d}.db".format(iso[0], iso[1])


def _pre_restore_base(now):
    return "pre-restore-{}".format(now.strftime("%Y-%m-%dT%H%M%S"))


def _kind_of(name):
    for kind in ("pre-restore", "daily", "weekly"):
        if name.startswith(kind + "-"):
            return kind
    return ""


def _is_configured():
    try:
        conn = db.connect()
    except (sqlite3.Error, OSError):
        return False
    try:
        return db.is_configured(conn)
    except sqlite3.Error:
        return False
    finally:
        conn.close()


def shared_backup_target():
    """Zielordner im gemeinsamen Speicher des Tablets oder None."""
    override = os.environ.get("KLEEBLATT_SHARED_BACKUP_DIR", "").strip()
    if override:
        return Path(override)
    try:
        shared = Path.home() / "storage" / "shared"
        if shared.is_dir():
            return shared / SHARED_FOLDER_NAME
    except OSError:
        return None
    return None


def _copy_database_unlocked(dest_path):
    """Kopiert die laufende Datenbank konsistent an ``dest_path``."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dest_path.with_name(
        ".{}.tmp-{}".format(dest_path.name, secrets.token_hex(4))
    )
    try:
        source = db.connect()
        try:
            dest = sqlite3.connect(str(tmp_path), timeout=15)
            try:
                source.backup(dest)
            finally:
                dest.close()
        finally:
            source.close()
        try:
            os.chmod(str(tmp_path), 0o600)
        except OSError:
            pass
        os.replace(str(tmp_path), str(dest_path))
    except (sqlite3.Error, OSError) as exc:
        raise BackupError(
            "Die Sicherung konnte nicht angelegt werden ({}).".format(exc)
        )
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass


def _unique_pre_restore_path_unlocked(now):
    base = _pre_restore_base(now)
    directory = backup_dir()
    candidate = directory / (base + ".db")
    counter = 2
    while candidate.exists():
        candidate = directory / ("{}-{}.db".format(base, counter))
        counter += 1
    return candidate


def _prune_unlocked():
    directory = backup_dir()
    try:
        entries = list(directory.iterdir())
    except OSError:
        return
    for kind in _KINDS:
        files = []
        for path in entries:
            if not _NAME_RE.match(path.name) or _kind_of(path.name) != kind:
                continue
            try:
                if path.is_file():
                    files.append(path)
            except OSError:
                continue
        files.sort(key=lambda p: p.name, reverse=True)
        for old in files[_KEEP[kind]:]:
            try:
                old.unlink()
            except OSError:
                pass


def _mirror_shared_unlocked():
    """Kopiert die neueste Tagessicherung in den gemeinsamen Speicher."""
    target_dir = shared_backup_target()
    if target_dir is None:
        return None
    directory = backup_dir()
    try:
        dailies = sorted(
            (
                p
                for p in directory.iterdir()
                if p.is_file()
                and _NAME_RE.match(p.name)
                and _kind_of(p.name) == "daily"
            ),
            key=lambda p: p.name,
            reverse=True,
        )
    except OSError:
        return None
    if not dailies:
        return None
    source = dailies[0]
    destination = target_dir / SHARED_FILE_NAME
    tmp_path = target_dir / ("." + SHARED_FILE_NAME + ".tmp")
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(str(source), str(tmp_path))
        try:
            os.chmod(str(tmp_path), 0o600)
        except OSError:
            pass
        os.replace(str(tmp_path), str(destination))
        return str(destination)
    except OSError:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        return None


def list_backups():
    directory = backup_dir()
    try:
        entries = list(directory.iterdir())
    except OSError:
        return []
    items = []
    for path in entries:
        if not _NAME_RE.match(path.name):
            continue
        try:
            if not path.is_file():
                continue
            stat = path.stat()
        except OSError:
            continue
        items.append(
            {
                "name": path.name,
                "kind": _kind_of(path.name),
                "createdAt": _iso_utc_from_ts(stat.st_mtime),
                "size": stat.st_size,
            }
        )
    items.sort(key=lambda item: (item["createdAt"], item["name"]), reverse=True)
    return items


def backups_payload():
    target = shared_backup_target()
    present = False
    if target is not None:
        try:
            present = (target / SHARED_FILE_NAME).is_file()
        except OSError:
            present = False
    shared = {
        "available": target is not None,
        "present": present,
        "folder": target.name if target is not None else SHARED_FOLDER_NAME,
        "file": SHARED_FILE_NAME,
    }
    return {
        "backups": list_backups(),
        "shared": shared,
        "dailyKeep": DAILY_KEEP,
        "weeklyKeep": WEEKLY_KEEP,
    }


def resolve_backup(name):
    """Gibt den Pfad einer vorhandenen Sicherung zurück oder None."""
    if not isinstance(name, str) or not _NAME_RE.match(name):
        return None
    directory = backup_dir().resolve()
    candidate = (directory / name).resolve()
    try:
        candidate.relative_to(directory)
    except ValueError:
        return None
    try:
        if candidate.is_file():
            return candidate
    except OSError:
        return None
    return None


def _validate_backup_file(path):
    uri = "file:{}?mode=ro".format(urllib.parse.quote(str(path)))
    try:
        source = sqlite3.connect(uri, uri=True, timeout=10)
    except sqlite3.Error:
        raise BackupError("Die Sicherung ist beschädigt oder kein gültiger Kalender.")
    try:
        try:
            row = source.execute("PRAGMA quick_check").fetchone()
        except sqlite3.Error:
            raise BackupError("Die Sicherung ist beschädigt oder kein gültiger Kalender.")
        if not row or row[0] != "ok":
            raise BackupError("Die Sicherung ist beschädigt oder kein gültiger Kalender.")
        try:
            tables = {
                r[0]
                for r in source.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                ).fetchall()
            }
        except sqlite3.Error:
            raise BackupError("Die Sicherung ist beschädigt oder kein gültiger Kalender.")
        if not _REQUIRED_TABLES.issubset(tables):
            raise BackupError("Die Sicherung passt nicht zu Kleeblatt.")
    finally:
        source.close()


def maybe_run_daily(now=None):
    """Legt die Sicherungen für heute und diese Woche an, falls sie fehlen."""
    with _BACKUP_LOCK:
        if not _is_configured():
            return []
        now = now or _local_now()
        created = []
        daily = backup_dir() / _daily_name(now)
        if not daily.exists():
            _copy_database_unlocked(daily)
            created.append(daily.name)
        weekly = backup_dir() / _weekly_name(now)
        if not weekly.exists():
            _copy_database_unlocked(weekly)
            created.append(weekly.name)
        _prune_unlocked()
        _mirror_shared_unlocked()
        return created


def run_now(now=None):
    """Erstellt sofort eine frische Sicherung (überschreibt die von heute)."""
    with _BACKUP_LOCK:
        if not _is_configured():
            raise BackupError("Der Kalender ist noch nicht eingerichtet.")
        now = now or _local_now()
        _copy_database_unlocked(backup_dir() / _daily_name(now))
        weekly = backup_dir() / _weekly_name(now)
        if not weekly.exists():
            _copy_database_unlocked(weekly)
        _prune_unlocked()
        _mirror_shared_unlocked()
        return backups_payload()


def restore_backup(name):
    """Stellt eine Sicherung wieder her und liefert den Namen der Vorsicherung.

    Vor dem Wiederherstellen wird der aktuelle Stand als ``pre-restore``
    gespeichert. Andere Sitzungen werden nicht hier, sondern vom Aufrufer
    erneuert.
    """
    path = resolve_backup(name)
    if path is None:
        raise BackupError("Sicherung nicht gefunden.")
    with _BACKUP_LOCK:
        _validate_backup_file(path)
        now = _local_now()
        _copy_database_unlocked(_unique_pre_restore_path_unlocked(now))

        uri = "file:{}?mode=ro".format(urllib.parse.quote(str(path)))
        source = sqlite3.connect(uri, uri=True, timeout=10)
        try:
            destination = sqlite3.connect(str(db.DB_PATH), timeout=15)
            try:
                source.backup(destination)
            finally:
                destination.close()
        except sqlite3.Error as exc:
            raise BackupError(
                "Die Sicherung konnte nicht wiederhergestellt werden ({}).".format(exc)
            )
        finally:
            source.close()

        # Falls die Sicherung aus einer älteren Fassung stammt: fehlende
        # Tabellen ergänzen.
        db.init_db()
        # Tages- und Wochensicherung auf den wiederhergestellten Stand bringen.
        _copy_database_unlocked(backup_dir() / _daily_name(now))
        weekly = backup_dir() / _weekly_name(now)
        if not weekly.exists():
            _copy_database_unlocked(weekly)
        _prune_unlocked()
        _mirror_shared_unlocked()


class BackupScheduler(threading.Thread):
    """Prüft regelmäßig, ob für heute eine Sicherung fehlt."""

    def __init__(self, interval=CHECK_INTERVAL_SECONDS):
        super().__init__(name="kleeblatt-backup", daemon=True)
        self.interval = interval
        self._stop_event = threading.Event()

    def run(self):
        while not self._stop_event.is_set():
            try:
                maybe_run_daily()
            except Exception:  # noqa: BLE001 - Sicherung darf den Server nie beenden
                traceback.print_exc()
            self._stop_event.wait(self.interval)

    def stop(self):
        self._stop_event.set()
