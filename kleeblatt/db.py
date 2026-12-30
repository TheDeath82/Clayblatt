"""SQLite-Speicher für Kleeblatt (nur Standardbibliothek)."""

import os
import sqlite3
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("KLEEBLATT_DATA_DIR", str(BASE_DIR / "data")))
DB_PATH = DATA_DIR / "familycal.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    all_day INTEGER NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL,
    start_time TEXT,
    end_date TEXT NOT NULL,
    end_time TEXT,
    reminder_minutes INTEGER,
    recurrence TEXT NOT NULL DEFAULT '',
    recurrence_until TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event_members (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, member_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS holiday_cache (
    state TEXT NOT NULL,
    year INTEGER NOT NULL,
    fetched_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (state, year)
);

CREATE INDEX IF NOT EXISTS idx_events_dates ON events(start_date, end_date);

-- Einkauf: Märkte, Listen, Artikel, gemerkte Preise
CREATE TABLE IF NOT EXISTS stores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shopping_lists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shopping_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    list_id INTEGER NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    urgent INTEGER NOT NULL DEFAULT 0,
    checked INTEGER NOT NULL DEFAULT 0,
    checked_at TEXT,
    store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
    price_note TEXT NOT NULL DEFAULT '',
    repeat_days INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shopping_items_list ON shopping_items(list_id);

CREATE TABLE IF NOT EXISTS product_memory (
    name_key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    store_id INTEGER,
    price_note TEXT NOT NULL DEFAULT '',
    last_used_at TEXT NOT NULL
);

-- Aufgaben, Müllabfuhr und Erledigt-Protokoll
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
    due_date TEXT,
    repeat_unit TEXT NOT NULL DEFAULT '',
    repeat_every INTEGER NOT NULL DEFAULT 1,
    reminder_time TEXT,
    remind_day_before INTEGER NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'task',
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    last_done_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);

CREATE TABLE IF NOT EXISTS task_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER,
    title TEXT NOT NULL,
    member_id INTEGER,
    done_at TEXT NOT NULL
);

-- Küche: Rezepte, Wochenplan, Vorrat
CREATE TABLE IF NOT EXISTS recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    servings TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS meal_plan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    slot TEXT NOT NULL DEFAULT 'Abend',
    recipe_id INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meal_plan_date ON meal_plan(date);

CREATE TABLE IF NOT EXISTS pantry_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    quantity TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT 'Vorratsschrank',
    expires_on TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Kontakte und Abholplan
CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    emergency INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pickups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    weekday INTEGER NOT NULL,
    time TEXT,
    child TEXT NOT NULL DEFAULT '',
    person TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

-- Erinnerungen (ntfy) und Open-Food-Facts-Zwischenspeicher
CREATE TABLE IF NOT EXISTS reminder_log (
    key TEXT PRIMARY KEY,
    sent_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS off_cache (
    barcode TEXT PRIMARY KEY,
    fetched_at TEXT NOT NULL,
    payload TEXT NOT NULL
);

-- Familien-Pinnwand
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
    target_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    seen_at TEXT,
    seen_by INTEGER,
    done_at TEXT,
    done_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notes_open ON notes(done_at, created_at);

-- Erinnerungsstatus (erledigt, spaeter erinnern)
CREATE TABLE IF NOT EXISTS reminder_state (
    key TEXT PRIMARY KEY,
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    snooze_until TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reminder_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Externe Kalender-Abos (nur lesend) und importierte Termine
CREATE TABLE IF NOT EXISTS calendar_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_fetched_at TEXT,
    last_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS external_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscription_id INTEGER NOT NULL REFERENCES calendar_subscriptions(id) ON DELETE CASCADE,
    uid TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    all_day INTEGER NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL,
    start_time TEXT,
    end_date TEXT NOT NULL,
    end_time TEXT,
    recurrence TEXT NOT NULL DEFAULT '',
    recurrence_until TEXT,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_external_events_sub ON external_events(subscription_id);

-- Zaehler fuer den Live-Abgleich zwischen Geraeten
CREATE TABLE IF NOT EXISTS sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO sync_state (id, version) VALUES (1, 0);
"""

# Spalten, die ältere Datenbanken noch nicht haben.
EVENT_MIGRATIONS = [
    ("reminder_minutes", "INTEGER"),
    ("recurrence", "TEXT NOT NULL DEFAULT ''"),
    ("recurrence_until", "TEXT"),
    ("external_uid", "TEXT NOT NULL DEFAULT ''"),
]
MEMBER_MIGRATIONS = [
    ("ntfy_topic", "TEXT NOT NULL DEFAULT ''"),
]

# Aenderungen an diesen Tabellen erhoehen den Live-Abgleich-Zaehler.
SYNC_TABLES = (
    "settings",
    "members",
    "events",
    "event_members",
    "stores",
    "shopping_lists",
    "shopping_items",
    "product_memory",
    "tasks",
    "task_log",
    "recipes",
    "recipe_ingredients",
    "meal_plan",
    "pantry_items",
    "contacts",
    "pickups",
    "notes",
    "reminder_state",
    "calendar_subscriptions",
    "external_events",
)


def connect():
    """Öffnet eine neue Verbindung. Aufrufer schließen die Verbindung."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _migrate(conn):
    for table, migrations in (
        ("events", EVENT_MIGRATIONS),
        ("members", MEMBER_MIGRATIONS),
    ):
        columns = {row["name"] for row in conn.execute("PRAGMA table_info({})".format(table))}
        for name, declaration in migrations:
            if name not in columns:
                conn.execute("ALTER TABLE {} ADD COLUMN {} {}".format(table, name, declaration))


def _ensure_sync_triggers(conn):
    for table in SYNC_TABLES:
        for op, suffix in (("INSERT", "ai"), ("UPDATE", "au"), ("DELETE", "ad")):
            conn.execute(
                "CREATE TRIGGER IF NOT EXISTS trg_sync_{}_{} AFTER {} ON {} "
                "BEGIN UPDATE sync_state SET version = version + 1 WHERE id = 1; END;".format(
                    table, suffix, op, table
                )
            )


def init_db():
    conn = connect()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA)
        _migrate(conn)
        _ensure_sync_triggers(conn)
        conn.commit()
    finally:
        conn.close()


def get_sync_version(conn):
    row = conn.execute("SELECT version FROM sync_state WHERE id = 1").fetchone()
    return int(row["version"]) if row else 0


def get_settings(conn):
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    return {row["key"]: row["value"] for row in rows}


def set_setting(conn, key, value):
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )


def is_configured(conn):
    return bool(get_settings(conn).get("password_hash"))
