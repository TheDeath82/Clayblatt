"""Familienbereiche: Einkauf, Aufgaben, Küche, Vorrat, Kontakte, Erinnerungen.

Alle Funktionen nutzen nur die Standardbibliothek. Die Datei bekommt von
``web.py`` die bereits angemeldete Datenbankverbindung und liefert
``(status, payload)`` zurück.
"""

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

from . import db, notify, recurrence
from .errors import ApiError

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
TOPIC_RE = re.compile(r"^[A-Za-z0-9_-]*$")
BARCODE_RE = re.compile(r"^\d{8,14}$")

ITEM_RE = re.compile(r"^/api/shopping/items/(\d+)$")
LIST_RE = re.compile(r"^/api/shopping/lists/(\d+)$")
STORE_RE = re.compile(r"^/api/stores/(\d+)$")
TASK_RE = re.compile(r"^/api/tasks/(\d+)$")
TASK_TOGGLE_RE = re.compile(r"^/api/tasks/(\d+)/toggle$")
RECIPE_RE = re.compile(r"^/api/recipes/(\d+)$")
RECIPE_SHOP_RE = re.compile(r"^/api/recipes/(\d+)/to-shopping$")
PLAN_RE = re.compile(r"^/api/plan/(\d+)$")
PANTRY_RE = re.compile(r"^/api/pantry/(\d+)$")
CONTACT_RE = re.compile(r"^/api/contacts/(\d+)$")
PICKUP_RE = re.compile(r"^/api/pickups/(\d+)$")
OFF_PRODUCT_RE = re.compile(r"^/api/off/product/([^/]+)$")
NOTE_RE = re.compile(r"^/api/notes/(\d+)$")
REMINDER_KEY_RE = re.compile(
    r"^(?:event:\d+:\d{4}-\d{2}-\d{2}:(?:\d{2}:\d{2})?|task:\d+:\d{4}-\d{2}-\d{2})$"
)
SUGGESTION_SHOP_RE = re.compile(r"^/api/kitchen/suggestions/(\d+)/to-shopping$")

PREFIXES = (
    "/api/shopping",
    "/api/stores",
    "/api/tasks",
    "/api/kitchen",
    "/api/recipes",
    "/api/plan",
    "/api/pantry",
    "/api/contacts",
    "/api/pickups",
    "/api/family",
    "/api/reminders",
    "/api/notes",
    "/api/search",
    "/api/off",
)

PLAN_SLOTS = ("Mittag", "Abend", "Snack")
PANTRY_LOCATIONS = ("Vorratsschrank", "Kühlschrank", "Gefrierschrank", "Obst & Gemüse", "Sonstiges")
OFF_TTL = timedelta(days=14)
OFF_BASE = "https://world.openfoodfacts.org"
OFF_FIELDS = (
    "product_name,product_name_de,brands,quantity,nutriscore_grade,nova_group,"
    "allergens_tags,ingredients_text_de,ingredients_text"
)
OFF_UA = "Kleeblatt-Familienmanager/1.3 (self-hosted)"
ALLERGEN_LABELS = {
    "milk": "Milch",
    "nuts": "Schalenfrüchte",
    "soybeans": "Soja",
    "gluten": "Gluten",
    "eggs": "Eier",
    "peanuts": "Erdnüsse",
    "sesame-seeds": "Sesam",
    "mustard": "Senf",
    "celery": "Sellerie",
    "fish": "Fisch",
    "crustaceans": "Krebstiere",
    "molluscs": "Weichtiere",
    "lupin": "Lupine",
    "sulphur-dioxide-and-sulphites": "Sulfite",
}


# ---------------------------------------------------------------------------
# Hilfsfunktionen
# ---------------------------------------------------------------------------


def _utc_now():
    return datetime.now(timezone.utc)


def _now_iso():
    return recurrence.utc_now_iso()


def _text(value, field, max_length, required=False):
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
    return "".join(ch for ch in value if ch in "\n\t" or ord(ch) >= 32)


def _bool(value, field, default=False):
    if value is None:
        return default
    if not isinstance(value, bool):
        raise ApiError(400, "{} ist ungültig.".format(field))
    return value


def _int_value(value, field, minimum, maximum, default=0):
    if value is None or value == "":
        return default
    if isinstance(value, bool) or not isinstance(value, int):
        raise ApiError(400, "{} ist ungültig.".format(field))
    if value < minimum or value > maximum:
        raise ApiError(
            400, "{} muss zwischen {} und {} liegen.".format(field, minimum, maximum)
        )
    return value


def _validate_date(value, field):
    if not isinstance(value, str) or not DATE_RE.match(value):
        raise ApiError(400, "{} ist kein gültiges Datum.".format(field))
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ApiError(400, "{} ist kein gültiges Datum.".format(field))


def _optional_date(value, field):
    if value is None or value == "":
        return None
    return _validate_date(value, field).isoformat()


def _optional_time(value, field):
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not TIME_RE.match(value):
        raise ApiError(400, "{} ist keine gültige Uhrzeit.".format(field))
    return value


def _one(conn, sql, params, message):
    row = conn.execute(sql, params).fetchone()
    if not row:
        raise ApiError(404, message)
    return row


def _require_list(conn, value, field="Liste"):
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ApiError(400, "Bitte eine Einkaufsliste auswählen.")
    row = conn.execute("SELECT id FROM shopping_lists WHERE id = ?", (value,)).fetchone()
    if not row:
        raise ApiError(404, "Einkaufsliste nicht gefunden.")
    return row["id"]


def _store_id(conn, value):
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ApiError(400, "Der gewählte Markt ist ungültig.")
    row = conn.execute("SELECT id FROM stores WHERE id = ?", (value,)).fetchone()
    if not row:
        raise ApiError(400, "Der gewählte Markt existiert nicht mehr.")
    return row["id"]


def _member_id(conn, value):
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ApiError(400, "Die gewählte Person ist ungültig.")
    row = conn.execute("SELECT id FROM members WHERE id = ?", (value,)).fetchone()
    if not row:
        raise ApiError(400, "Die gewählte Person existiert nicht mehr.")
    return row["id"]


def _is_url(value):
    try:
        parsed = urllib.parse.urlsplit(value)
    except ValueError:
        return False
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


# ---------------------------------------------------------------------------
# Einkauf
# ---------------------------------------------------------------------------


def _ensure_default_list(conn):
    row = conn.execute("SELECT id FROM shopping_lists ORDER BY id LIMIT 1").fetchone()
    if row:
        return row["id"]
    cursor = conn.execute(
        "INSERT INTO shopping_lists (name, store_id, created_at) VALUES (?, NULL, ?)",
        ("Einkauf", _now_iso()),
    )
    conn.commit()
    return cursor.lastrowid


def _remember_product(conn, name, store_id, price_note, now):
    key = name.strip().casefold()
    if not key:
        return
    conn.execute(
        "INSERT INTO product_memory (name_key, name, store_id, price_note, last_used_at) "
        "VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT(name_key) DO UPDATE SET name = excluded.name, "
        "store_id = COALESCE(excluded.store_id, product_memory.store_id), "
        "price_note = CASE WHEN excluded.price_note <> '' THEN excluded.price_note "
        "ELSE product_memory.price_note END, last_used_at = excluded.last_used_at",
        (key, name.strip(), store_id, price_note, now),
    )


def _refresh_shopping(conn):
    """Lässt wiederkehrende Artikel nach Ablauf wieder auftauchen und räumt auf."""
    now_dt = _utc_now()
    now = recurrence.utc_now_iso(now_dt)
    rows = conn.execute(
        "SELECT id, checked_at, repeat_days FROM shopping_items "
        "WHERE checked = 1 AND repeat_days > 0 AND checked_at IS NOT NULL"
    ).fetchall()
    changed = False
    for row in rows:
        try:
            checked = datetime.strptime(row["checked_at"], "%Y-%m-%dT%H:%M:%SZ").replace(
                tzinfo=timezone.utc
            )
        except ValueError:
            continue
        if checked + timedelta(days=int(row["repeat_days"])) <= now_dt:
            conn.execute(
                "UPDATE shopping_items SET checked = 0, checked_at = NULL, updated_at = ? "
                "WHERE id = ?",
                (now, row["id"]),
            )
            changed = True
    cutoff = (now_dt - timedelta(days=60)).strftime("%Y-%m-%dT%H:%M:%SZ")
    cursor = conn.execute(
        "DELETE FROM shopping_items WHERE checked = 1 AND repeat_days = 0 "
        "AND checked_at IS NOT NULL AND checked_at < ?",
        (cutoff,),
    )
    if cursor.rowcount:
        changed = True
    if changed:
        conn.commit()


def _serialize_item(row):
    return {
        "id": row["id"],
        "listId": row["list_id"],
        "name": row["name"],
        "quantity": row["quantity"],
        "note": row["note"],
        "urgent": bool(row["urgent"]),
        "checked": bool(row["checked"]),
        "checkedAt": row["checked_at"],
        "storeId": row["store_id"],
        "priceNote": row["price_note"],
        "repeatDays": row["repeat_days"],
        "createdBy": row["created_by"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _shopping_payload(conn):
    _refresh_shopping(conn)
    lists = [
        {
            "id": row["id"],
            "name": row["name"],
            "storeId": row["store_id"],
        }
        for row in conn.execute("SELECT * FROM shopping_lists ORDER BY id").fetchall()
    ]
    stores = [
        {"id": row["id"], "name": row["name"]}
        for row in conn.execute("SELECT id, name FROM stores ORDER BY id").fetchall()
    ]
    items = [
        _serialize_item(row)
        for row in conn.execute(
            "SELECT * FROM shopping_items ORDER BY checked ASC, id ASC"
        ).fetchall()
    ]
    recent = [
        {
            "name": row["name"],
            "storeId": row["store_id"],
            "priceNote": row["price_note"],
        }
        for row in conn.execute(
            "SELECT name, store_id, price_note FROM product_memory "
            "ORDER BY last_used_at DESC LIMIT 60"
        ).fetchall()
    ]
    return {"lists": lists, "stores": stores, "items": items, "recent": recent}


def _create_item(conn, data):
    list_id = _require_list(conn, data.get("listId"))
    name = _text(data.get("name"), "Artikel", 120, required=True)
    quantity = _text(data.get("quantity"), "Menge", 40)
    note = _text(data.get("note"), "Notiz", 300)
    price_note = _text(data.get("priceNote"), "Preisnotiz", 40)
    urgent = _bool(data.get("urgent"), "Dringend")
    store_id = _store_id(conn, data.get("storeId"))
    repeat_days = _int_value(data.get("repeatDays"), "Wiederholung", 0, 365, 0)
    created_by = _text(data.get("createdBy"), "Eingetragen von", 40)
    now = _now_iso()
    conn.execute(
        "INSERT INTO shopping_items (list_id, name, quantity, note, urgent, checked, "
        "checked_at, store_id, price_note, repeat_days, created_by, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?)",
        (
            list_id,
            name,
            quantity,
            note,
            1 if urgent else 0,
            store_id,
            price_note,
            repeat_days,
            created_by,
            now,
            now,
        ),
    )
    _remember_product(conn, name, store_id, price_note, now)
    conn.commit()


def _update_item(conn, item_id, data):
    row = _one(
        conn,
        "SELECT * FROM shopping_items WHERE id = ?",
        (item_id,),
        "Artikel nicht gefunden.",
    )
    now = _now_iso()
    values = {
        "list_id": row["list_id"],
        "name": row["name"],
        "quantity": row["quantity"],
        "note": row["note"],
        "urgent": row["urgent"],
        "checked": row["checked"],
        "checked_at": row["checked_at"],
        "store_id": row["store_id"],
        "price_note": row["price_note"],
        "repeat_days": row["repeat_days"],
        "created_by": row["created_by"],
    }
    if "listId" in data:
        values["list_id"] = _require_list(conn, data.get("listId"))
    if "name" in data:
        values["name"] = _text(data.get("name"), "Artikel", 120, required=True)
    if "quantity" in data:
        values["quantity"] = _text(data.get("quantity"), "Menge", 40)
    if "note" in data:
        values["note"] = _text(data.get("note"), "Notiz", 300)
    if "urgent" in data:
        values["urgent"] = 1 if _bool(data.get("urgent"), "Dringend") else 0
    if "storeId" in data:
        values["store_id"] = _store_id(conn, data.get("storeId"))
    if "priceNote" in data:
        values["price_note"] = _text(data.get("priceNote"), "Preisnotiz", 40)
    if "repeatDays" in data:
        values["repeat_days"] = _int_value(
            data.get("repeatDays"), "Wiederholung", 0, 365, 0
        )
    if "createdBy" in data:
        values["created_by"] = _text(data.get("createdBy"), "Eingetragen von", 40)
    became_checked = False
    if "checked" in data:
        checked = _bool(data.get("checked"), "Abgehakt")
        if checked and not values["checked"]:
            values["checked"] = 1
            values["checked_at"] = now
            became_checked = True
        elif not checked:
            values["checked"] = 0
            values["checked_at"] = None
    conn.execute(
        "UPDATE shopping_items SET list_id = ?, name = ?, quantity = ?, note = ?, "
        "urgent = ?, checked = ?, checked_at = ?, store_id = ?, price_note = ?, "
        "repeat_days = ?, created_by = ?, updated_at = ? WHERE id = ?",
        (
            values["list_id"],
            values["name"],
            values["quantity"],
            values["note"],
            values["urgent"],
            values["checked"],
            values["checked_at"],
            values["store_id"],
            values["price_note"],
            values["repeat_days"],
            values["created_by"],
            now,
            item_id,
        ),
    )
    if became_checked or "priceNote" in data or "storeId" in data:
        _remember_product(conn, values["name"], values["store_id"], values["price_note"], now)
    conn.commit()


def _merge_quantities(existing, addition):
    """Addiert zwei einfache Mengenangaben (z. B. "500 g" + "250 g")."""
    if not addition:
        return existing or ""
    if not existing:
        return addition
    pattern = re.compile(r"^(\d+(?:[.,]\d+)?)\s*(.*)$")
    first = pattern.match(existing.strip())
    second = pattern.match(addition.strip())
    if not first or not second:
        return None
    if first.group(2).strip().casefold() != second.group(2).strip().casefold():
        return None
    total = float(first.group(1).replace(",", ".")) + float(second.group(1).replace(",", "."))
    number = str(int(total)) if total == int(total) else str(total).replace(".", ",")
    unit = second.group(2).strip()
    return (number + " " + unit).strip()


def _ingredient_to_shopping(conn, list_id, name, quantity, unit, now):
    qty = (quantity + " " + unit).strip() if (quantity or unit) else ""
    key = name.strip().casefold()
    open_rows = conn.execute(
        "SELECT id, name, quantity FROM shopping_items WHERE list_id = ? AND checked = 0",
        (list_id,),
    ).fetchall()
    for row in open_rows:
        if row["name"].strip().casefold() != key:
            continue
        merged = _merge_quantities(row["quantity"], qty)
        if merged is not None:
            conn.execute(
                "UPDATE shopping_items SET quantity = ?, updated_at = ? WHERE id = ?",
                (merged, now, row["id"]),
            )
            return False
    memory = conn.execute(
        "SELECT store_id, price_note FROM product_memory WHERE name_key = ?", (key,)
    ).fetchone()
    conn.execute(
        "INSERT INTO shopping_items (list_id, name, quantity, note, urgent, checked, "
        "checked_at, store_id, price_note, repeat_days, created_by, created_at, updated_at) "
        "VALUES (?, ?, ?, '', 0, 0, NULL, ?, ?, 0, '', ?, ?)",
        (
            list_id,
            name,
            qty,
            memory["store_id"] if memory else None,
            memory["price_note"] if memory else "",
            now,
            now,
        ),
    )
    return True


# ---------------------------------------------------------------------------
# Aufgaben und Müllabfuhr
# ---------------------------------------------------------------------------


def _serialize_task(row):
    return {
        "id": row["id"],
        "title": row["title"],
        "note": row["note"],
        "memberId": row["member_id"],
        "dueDate": row["due_date"],
        "repeatUnit": row["repeat_unit"],
        "repeatEvery": row["repeat_every"],
        "reminderTime": row["reminder_time"],
        "remindDayBefore": bool(row["remind_day_before"]),
        "category": row["category"],
        "done": bool(row["done"]),
        "doneAt": row["done_at"],
        "lastDoneAt": row["last_done_at"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _tasks_payload(conn):
    now_dt = _utc_now()
    now = recurrence.utc_now_iso(now_dt)
    cutoff = (now_dt - timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn.execute(
        "DELETE FROM tasks WHERE done = 1 AND COALESCE(last_done_at, done_at, updated_at) < ?",
        (cutoff,),
    )
    log_cutoff = (now_dt - timedelta(days=90)).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn.execute("DELETE FROM task_log WHERE done_at < ?", (log_cutoff,))
    conn.commit()
    rows = conn.execute(
        "SELECT t.*, m.name AS member_name, m.color AS member_color FROM tasks t "
        "LEFT JOIN members m ON m.id = t.member_id ORDER BY t.done ASC, "
        "CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date ASC, t.id ASC"
    ).fetchall()
    tasks = []
    for row in rows:
        task = _serialize_task(row)
        task["memberName"] = row["member_name"] or ""
        task["memberColor"] = row["member_color"] or ""
        tasks.append(task)
    week_cutoff = (now_dt - timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%SZ")
    week_done = [
        {"memberId": row["member_id"], "count": row["n"]}
        for row in conn.execute(
            "SELECT member_id, COUNT(*) AS n FROM task_log WHERE done_at >= ? "
            "GROUP BY member_id",
            (week_cutoff,),
        ).fetchall()
    ]
    return {"tasks": tasks, "weekDone": week_done}


def _validate_task_payload(conn, data):
    title = _text(data.get("title"), "Titel", 120, required=True)
    note = _text(data.get("note"), "Notiz", 500)
    member_id = _member_id(conn, data.get("memberId"))
    due_date = _optional_date(data.get("dueDate"), "Fällig am")
    repeat_unit = data.get("repeatUnit") or ""
    if not isinstance(repeat_unit, str) or repeat_unit not in ("",) + recurrence.TASK_REPEAT_UNITS:
        raise ApiError(400, "Die Wiederholung ist ungültig.")
    repeat_every = _int_value(data.get("repeatEvery"), "Wiederholung", 1, 52, 1)
    if not repeat_unit:
        repeat_every = 1
    reminder_time = _optional_time(data.get("reminderTime"), "Erinnerungszeit")
    remind_day_before = _bool(data.get("remindDayBefore"), "Am Vortag erinnern")
    category = data.get("category") or "task"
    if category not in ("task", "trash"):
        raise ApiError(400, "Die Art der Aufgabe ist ungültig.")
    return {
        "title": title,
        "note": note,
        "member_id": member_id,
        "due_date": due_date,
        "repeat_unit": repeat_unit,
        "repeat_every": repeat_every,
        "reminder_time": reminder_time,
        "remind_day_before": 1 if remind_day_before else 0,
        "category": category,
    }


def _create_task(conn, data):
    fields = _validate_task_payload(conn, data)
    now = _now_iso()
    cursor = conn.execute(
        "INSERT INTO tasks (title, note, member_id, due_date, repeat_unit, repeat_every, "
        "reminder_time, remind_day_before, category, done, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
        (
            fields["title"],
            fields["note"],
            fields["member_id"],
            fields["due_date"],
            fields["repeat_unit"],
            fields["repeat_every"],
            fields["reminder_time"],
            fields["remind_day_before"],
            fields["category"],
            now,
            now,
        ),
    )
    conn.commit()
    return cursor.lastrowid


def _update_task(conn, task_id, data):
    _one(conn, "SELECT id FROM tasks WHERE id = ?", (task_id,), "Aufgabe nicht gefunden.")
    fields = _validate_task_payload(conn, data)
    conn.execute(
        "UPDATE tasks SET title = ?, note = ?, member_id = ?, due_date = ?, "
        "repeat_unit = ?, repeat_every = ?, reminder_time = ?, remind_day_before = ?, "
        "category = ?, updated_at = ? WHERE id = ?",
        (
            fields["title"],
            fields["note"],
            fields["member_id"],
            fields["due_date"],
            fields["repeat_unit"],
            fields["repeat_every"],
            fields["reminder_time"],
            fields["remind_day_before"],
            fields["category"],
            _now_iso(),
            task_id,
        ),
    )
    conn.commit()


def _toggle_task(conn, task_id):
    row = _one(conn, "SELECT * FROM tasks WHERE id = ?", (task_id,), "Aufgabe nicht gefunden.")
    now_dt = datetime.now()
    now = _now_iso()
    if row["done"]:
        conn.execute(
            "UPDATE tasks SET done = 0, done_at = NULL, updated_at = ? WHERE id = ?",
            (now, task_id),
        )
    else:
        conn.execute(
            "INSERT INTO task_log (task_id, title, member_id, done_at) VALUES (?, ?, ?, ?)",
            (task_id, row["title"], row["member_id"], now),
        )
        if row["repeat_unit"] in recurrence.TASK_REPEAT_UNITS:
            base = (
                recurrence.parse_date(row["due_date"])
                if row["due_date"]
                else now_dt.date()
            )
            next_due = recurrence.next_task_due(
                base, row["repeat_unit"], row["repeat_every"], now_dt.date()
            )
            conn.execute(
                "UPDATE tasks SET done = 0, done_at = NULL, due_date = ?, "
                "last_done_at = ?, updated_at = ? WHERE id = ?",
                (next_due.isoformat(), now, now, task_id),
            )
        else:
            conn.execute(
                "UPDATE tasks SET done = 1, done_at = ?, last_done_at = ?, updated_at = ? "
                "WHERE id = ?",
                (now, now, now, task_id),
            )
    conn.commit()


# ---------------------------------------------------------------------------
# Küche: Rezepte, Wochenplan, Vorrat
# ---------------------------------------------------------------------------


def _all_recipes(conn):
    rows = conn.execute(
        "SELECT * FROM recipes ORDER BY title COLLATE NOCASE ASC, id ASC"
    ).fetchall()
    ingredient_rows = conn.execute(
        "SELECT * FROM recipe_ingredients ORDER BY recipe_id ASC, position ASC, id ASC"
    ).fetchall()
    by_recipe = {}
    for row in ingredient_rows:
        by_recipe.setdefault(row["recipe_id"], []).append(
            {
                "id": row["id"],
                "name": row["name"],
                "quantity": row["quantity"],
                "unit": row["unit"],
            }
        )
    recipes = []
    for row in rows:
        recipes.append(
            {
                "id": row["id"],
                "title": row["title"],
                "url": row["url"],
                "servings": row["servings"],
                "note": row["note"],
                "ingredients": by_recipe.get(row["id"], []),
                "updatedAt": row["updated_at"],
            }
        )
    return recipes


def _recipe_by_id(conn, recipe_id):
    for recipe in _all_recipes(conn):
        if recipe["id"] == recipe_id:
            return recipe
    return None


def _validate_recipe_payload(data):
    title = _text(data.get("title"), "Rezepttitel", 120, required=True)
    url = _text(data.get("url"), "Rezept-Link", 500)
    if url and not _is_url(url):
        raise ApiError(
            400, "Bitte einen gültigen Link angeben (beginnend mit http:// oder https://)."
        )
    servings = _text(data.get("servings"), "Portionen", 40)
    note = _text(data.get("note"), "Notiz", 1000)
    raw_ingredients = data.get("ingredients")
    if raw_ingredients is None:
        raw_ingredients = []
    if not isinstance(raw_ingredients, list) or len(raw_ingredients) > 80:
        raise ApiError(400, "Die Zutatenliste ist ungültig (höchstens 80 Zutaten).")
    ingredients = []
    for item in raw_ingredients:
        if not isinstance(item, dict):
            raise ApiError(400, "Die Zutatenliste ist ungültig.")
        name = _text(item.get("name"), "Zutat", 120, required=True)
        quantity = _text(item.get("quantity"), "Menge", 40)
        unit = _text(item.get("unit"), "Einheit", 30)
        ingredients.append({"name": name, "quantity": quantity, "unit": unit})
    return {
        "title": title,
        "url": url,
        "servings": servings,
        "note": note,
        "ingredients": ingredients,
    }


def _save_recipe(conn, recipe_id, data):
    fields = _validate_recipe_payload(data)
    now = _now_iso()
    if recipe_id is None:
        cursor = conn.execute(
            "INSERT INTO recipes (title, url, servings, note, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (fields["title"], fields["url"], fields["servings"], fields["note"], now, now),
        )
        recipe_id = cursor.lastrowid
    else:
        conn.execute(
            "UPDATE recipes SET title = ?, url = ?, servings = ?, note = ?, updated_at = ? "
            "WHERE id = ?",
            (fields["title"], fields["url"], fields["servings"], fields["note"], now, recipe_id),
        )
        conn.execute("DELETE FROM recipe_ingredients WHERE recipe_id = ?", (recipe_id,))
    for position, ingredient in enumerate(fields["ingredients"]):
        conn.execute(
            "INSERT INTO recipe_ingredients (recipe_id, name, quantity, unit, position) "
            "VALUES (?, ?, ?, ?, ?)",
            (recipe_id, ingredient["name"], ingredient["quantity"], ingredient["unit"], position),
        )
    conn.commit()
    return recipe_id


def _serialize_plan(row):
    return {
        "id": row["id"],
        "date": row["date"],
        "slot": row["slot"],
        "recipeId": row["recipe_id"],
        "title": row["title"] or row["recipe_title"] or "",
        "note": row["note"],
    }


def _plan_rows(conn, start=None, end=None):
    sql = (
        "SELECT p.*, r.title AS recipe_title FROM meal_plan p "
        "LEFT JOIN recipes r ON r.id = p.recipe_id"
    )
    params = ()
    if start and end:
        sql += " WHERE p.date >= ? AND p.date <= ?"
        params = (start, end)
    sql += (
        " ORDER BY p.date ASC, CASE p.slot WHEN 'Mittag' THEN 0 "
        "WHEN 'Abend' THEN 1 WHEN 'Snack' THEN 2 ELSE 3 END, p.id ASC"
    )
    return [_serialize_plan(row) for row in conn.execute(sql, params).fetchall()]


def _kitchen_payload(conn, start=None, end=None):
    lists = [
        {"id": row["id"], "name": row["name"]}
        for row in conn.execute("SELECT id, name FROM shopping_lists ORDER BY id").fetchall()
    ]
    return {
        "recipes": _all_recipes(conn),
        "plan": _plan_rows(conn, start, end),
        "lists": lists,
        "slots": list(PLAN_SLOTS),
    }


def _validate_plan_payload(conn, data):
    day = _validate_date(data.get("date"), "Datum").isoformat()
    slot = data.get("slot") or "Abend"
    if slot not in PLAN_SLOTS:
        raise ApiError(400, "Bitte eine gültige Mahlzeit wählen.")
    recipe_id = data.get("recipeId")
    if recipe_id is not None and recipe_id != "":
        if isinstance(recipe_id, bool) or not isinstance(recipe_id, int) or recipe_id < 1:
            raise ApiError(400, "Das gewählte Rezept ist ungültig.")
        row = conn.execute("SELECT id FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
        if not row:
            raise ApiError(400, "Das gewählte Rezept existiert nicht mehr.")
    else:
        recipe_id = None
    title = _text(data.get("title"), "Titel", 120)
    if not recipe_id and not title:
        raise ApiError(400, "Bitte ein Rezept wählen oder einen eigenen Titel eingeben.")
    note = _text(data.get("note"), "Notiz", 300)
    return {"date": day, "slot": slot, "recipe_id": recipe_id, "title": title, "note": note}


def _serialize_pantry(row):
    return {
        "id": row["id"],
        "name": row["name"],
        "quantity": row["quantity"],
        "unit": row["unit"],
        "location": row["location"],
        "expiresOn": row["expires_on"],
        "note": row["note"],
        "updatedAt": row["updated_at"],
    }


def _pantry_payload(conn):
    rows = conn.execute(
        "SELECT * FROM pantry_items ORDER BY CASE WHEN expires_on IS NULL THEN 1 ELSE 0 END, "
        "expires_on ASC, name COLLATE NOCASE ASC, id ASC"
    ).fetchall()
    return {"items": [_serialize_pantry(row) for row in rows]}


def _validate_pantry_payload(data):
    name = _text(data.get("name"), "Artikel", 120, required=True)
    quantity = _text(data.get("quantity"), "Menge", 40)
    unit = _text(data.get("unit"), "Einheit", 30)
    location = _text(data.get("location"), "Ort", 40) or "Vorratsschrank"
    expires_on = _optional_date(data.get("expiresOn"), "Haltbar bis")
    note = _text(data.get("note"), "Notiz", 300)
    return {
        "name": name,
        "quantity": quantity,
        "unit": unit,
        "location": location,
        "expires_on": expires_on,
        "note": note,
    }


# ---------------------------------------------------------------------------
# Kontakte, Abholplan und Heute-Übersicht
# ---------------------------------------------------------------------------


def _serialize_contact(row):
    return {
        "id": row["id"],
        "name": row["name"],
        "role": row["role"],
        "phone": row["phone"],
        "email": row["email"],
        "note": row["note"],
        "emergency": bool(row["emergency"]),
    }


def _serialize_pickup(row):
    return {
        "id": row["id"],
        "weekday": row["weekday"],
        "time": row["time"],
        "child": row["child"],
        "person": row["person"],
        "note": row["note"],
    }


def _family_payload(conn):
    contacts = [
        _serialize_contact(row)
        for row in conn.execute(
            "SELECT * FROM contacts ORDER BY emergency DESC, name COLLATE NOCASE ASC, id ASC"
        ).fetchall()
    ]
    pickups = [
        _serialize_pickup(row)
        for row in conn.execute(
            "SELECT * FROM pickups ORDER BY weekday ASC, CASE WHEN time IS NULL THEN 1 ELSE 0 END, "
            "time ASC, id ASC"
        ).fetchall()
    ]
    return {"contacts": contacts, "pickups": pickups}


def _validate_contact_payload(data):
    name = _text(data.get("name"), "Name", 80, required=True)
    role = _text(data.get("role"), "Rolle", 60)
    phone = _text(data.get("phone"), "Telefon", 40)
    email = _text(data.get("email"), "E-Mail", 120)
    if email and ("@" not in email or " " in email):
        raise ApiError(400, "Bitte eine gültige E-Mail-Adresse angeben.")
    note = _text(data.get("note"), "Notiz", 500)
    emergency = _bool(data.get("emergency"), "Notfallkontakt")
    return {
        "name": name,
        "role": role,
        "phone": phone,
        "email": email,
        "note": note,
        "emergency": 1 if emergency else 0,
    }


def _validate_pickup_payload(data):
    weekday = _int_value(data.get("weekday"), "Wochentag", 0, 6, -1)
    if weekday < 0:
        raise ApiError(400, "Bitte einen Wochentag wählen.")
    time_value = _optional_time(data.get("time"), "Uhrzeit")
    child = _text(data.get("child"), "Kind", 60)
    person = _text(data.get("person"), "Abholperson", 60, required=True)
    note = _text(data.get("note"), "Notiz", 200)
    return {
        "weekday": weekday,
        "time": time_value,
        "child": child,
        "person": person,
        "note": note,
    }


def _shopping_summary(conn):
    _refresh_shopping(conn)
    lists = conn.execute("SELECT id, name FROM shopping_lists ORDER BY id").fetchall()
    open_rows = conn.execute(
        "SELECT list_id, name, quantity, urgent FROM shopping_items "
        "WHERE checked = 0 ORDER BY urgent DESC, name COLLATE NOCASE ASC, id ASC"
    ).fetchall()
    by_list = {}
    for row in open_rows:
        by_list.setdefault(row["list_id"], []).append(row)
    summaries = []
    total = 0
    urgent_total = 0
    for row in lists:
        entries = by_list.get(row["id"], [])
        urgent = sum(1 for entry in entries if entry["urgent"])
        total += len(entries)
        urgent_total += urgent
        summaries.append(
            {
                "id": row["id"],
                "name": row["name"],
                "openCount": len(entries),
                "urgentCount": urgent,
                "items": [
                    {
                        "name": entry["name"],
                        "quantity": entry["quantity"],
                        "urgent": bool(entry["urgent"]),
                    }
                    for entry in entries[:8]
                ],
            }
        )
    return {
        "lists": summaries,
        "openCount": total,
        "urgentCount": urgent_total,
    }


def build_today(conn, day_iso, events):
    """Erstellt die Heute-Übersicht aus Terminen, Aufgaben, Einkauf, Abholung, Vorrat."""
    day = recurrence.parse_date(day_iso)
    tomorrow_iso = (day + timedelta(days=1)).isoformat()
    rows = conn.execute(
        "SELECT t.*, m.name AS member_name, m.color AS member_color FROM tasks t "
        "LEFT JOIN members m ON m.id = t.member_id WHERE t.done = 0 AND t.due_date IS NOT NULL "
        "ORDER BY t.due_date ASC, t.title COLLATE NOCASE ASC, t.id ASC"
    ).fetchall()
    tasks = []
    trash = []
    for row in rows:
        task = _serialize_task(row)
        task["memberName"] = row["member_name"] or ""
        task["memberColor"] = row["member_color"] or ""
        if row["category"] == "trash":
            if row["due_date"] <= tomorrow_iso:
                trash.append(task)
        elif row["due_date"] <= day_iso:
            tasks.append(task)
    pickup_rows = conn.execute(
        "SELECT * FROM pickups WHERE weekday = ? ORDER BY CASE WHEN time IS NULL THEN 1 ELSE 0 END, "
        "time ASC, id ASC",
        (day.weekday(),),
    ).fetchall()
    expiring_cutoff = (day + timedelta(days=7)).isoformat()
    pantry_rows = conn.execute(
        "SELECT * FROM pantry_items WHERE expires_on IS NOT NULL AND expires_on <= ? "
        "ORDER BY expires_on ASC, name COLLATE NOCASE ASC LIMIT 12",
        (expiring_cutoff,),
    ).fetchall()
    return {
        "date": day_iso,
        "events": events,
        "tasks": tasks,
        "trash": trash,
        "shopping": _shopping_summary(conn),
        "pickups": [_serialize_pickup(row) for row in pickup_rows],
        "pantryExpiring": [_serialize_pantry(row) for row in pantry_rows],
        "notes": _notes_payload(conn)["notes"],
        "reminders": notify.visible_reminders(conn, datetime.now()),
    }


# ---------------------------------------------------------------------------
# Open Food Facts
# ---------------------------------------------------------------------------


def _normalize_off_product(barcode, product):
    name = (
        product.get("product_name_de")
        or product.get("product_name")
        or product.get("brands")
        or ""
    ).strip()
    if not name:
        name = "Produkt {}".format(barcode)
    grade = str(product.get("nutriscore_grade") or "").strip().lower()
    if grade not in ("a", "b", "c", "d", "e"):
        grade = ""
    nova = product.get("nova_group")
    try:
        nova = int(nova)
    except (TypeError, ValueError):
        nova = None
    if nova not in (1, 2, 3, 4):
        nova = None
    allergens = []
    raw_tags = product.get("allergens_tags")
    if isinstance(raw_tags, list):
        for tag in raw_tags:
            if not isinstance(tag, str):
                continue
            token = tag.split(":", 1)[-1].strip().lower()
            if not token or token in ("none", "unknown"):
                continue
            label = ALLERGEN_LABELS.get(token, token.replace("-", " "))
            if label not in allergens:
                allergens.append(label)
    ingredients = (
        product.get("ingredients_text_de") or product.get("ingredients_text") or ""
    ).strip()
    return {
        "barcode": barcode,
        "name": name[:120],
        "brand": str(product.get("brands") or "").strip()[:120],
        "quantity": str(product.get("quantity") or "").strip()[:40],
        "nutriscore": grade,
        "nova": nova,
        "allergens": allergens[:12],
        "ingredients": ingredients[:1000],
    }


def _off_product(conn, barcode):
    barcode = urllib.parse.unquote(barcode).strip()
    if not BARCODE_RE.match(barcode):
        raise ApiError(400, "Bitte eine gültige Barcode-Nummer (8 bis 14 Ziffern) eingeben.")
    row = conn.execute(
        "SELECT fetched_at, payload FROM off_cache WHERE barcode = ?", (barcode,)
    ).fetchone()
    if row:
        try:
            fetched = datetime.strptime(row["fetched_at"], "%Y-%m-%dT%H:%M:%SZ").replace(
                tzinfo=timezone.utc
            )
        except ValueError:
            fetched = None
        if fetched is not None and _utc_now() - fetched < OFF_TTL:
            try:
                cached = json.loads(row["payload"])
                if isinstance(cached, dict):
                    return cached
            except (TypeError, ValueError):
                pass
    url = "{}/api/v2/product/{}.json?fields={}".format(
        OFF_BASE, barcode, urllib.parse.quote(OFF_FIELDS)
    )
    request = urllib.request.Request(
        url, headers={"Accept": "application/json", "User-Agent": OFF_UA}
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return {"found": False, "barcode": barcode}
        raise ApiError(
            502, "Open Food Facts ist gerade nicht erreichbar. Bitte später erneut versuchen."
        )
    except (urllib.error.URLError, OSError, ValueError):
        raise ApiError(
            502,
            "Open Food Facts ist gerade nicht erreichbar. Du kannst den Artikel von Hand eintragen.",
        )
    product = data.get("product") if isinstance(data, dict) else None
    if not isinstance(data, dict) or data.get("status") != 1 or not isinstance(product, dict):
        return {"found": False, "barcode": barcode}
    payload = {"found": True, "product": _normalize_off_product(barcode, product)}
    conn.execute(
        "INSERT INTO off_cache (barcode, fetched_at, payload) VALUES (?, ?, ?) "
        "ON CONFLICT(barcode) DO UPDATE SET fetched_at = excluded.fetched_at, "
        "payload = excluded.payload",
        (barcode, _now_iso(), json.dumps(payload, ensure_ascii=False)),
    )
    conn.commit()
    return payload


# ---------------------------------------------------------------------------
# Familien-Pinnwand
# ---------------------------------------------------------------------------


def _serialize_note(row):
    return {
        "id": row["id"],
        "text": row["text"],
        "authorId": row["author_id"],
        "authorName": row["author_name"] or "",
        "authorColor": row["author_color"] or "",
        "targetId": row["target_id"],
        "targetName": row["target_name"] or "",
        "targetColor": row["target_color"] or "",
        "createdAt": row["created_at"],
        "seenAt": row["seen_at"],
        "doneAt": row["done_at"],
    }


def _notes_payload(conn):
    rows = conn.execute(
        "SELECT n.*, a.name AS author_name, a.color AS author_color, "
        "t.name AS target_name, t.color AS target_color FROM notes n "
        "LEFT JOIN members a ON a.id = n.author_id "
        "LEFT JOIN members t ON t.id = n.target_id "
        "WHERE n.done_at IS NULL "
        "ORDER BY CASE WHEN n.seen_at IS NULL THEN 0 ELSE 1 END, n.created_at DESC, n.id DESC "
        "LIMIT 50"
    ).fetchall()
    return {"notes": [_serialize_note(row) for row in rows]}


def _create_note(conn, data):
    text = _text(data.get("text"), "Notiz", 300, required=True)
    author_id = _member_id(conn, data.get("authorId"))
    target_id = _member_id(conn, data.get("targetId"))
    conn.execute(
        "INSERT INTO notes (text, author_id, target_id, created_at) VALUES (?, ?, ?, ?)",
        (text, author_id, target_id, _now_iso()),
    )
    conn.commit()


def _update_note(conn, note_id, data):
    _one(conn, "SELECT id FROM notes WHERE id = ?", (note_id,), "Notiz nicht gefunden.")
    if "seen" not in data and "done" not in data:
        raise ApiError(400, "Es gibt nichts zu speichern.")
    now = _now_iso()
    if "seen" in data:
        seen = _bool(data.get("seen"), "Gesehen")
        conn.execute(
            "UPDATE notes SET seen_at = ?, seen_by = ? WHERE id = ?",
            (now if seen else None, None, note_id),
        )
    if "done" in data:
        done = _bool(data.get("done"), "Erledigt")
        conn.execute(
            "UPDATE notes SET done_at = ?, done_by = ? WHERE id = ?",
            (now if done else None, None, note_id),
        )
    conn.commit()


# ---------------------------------------------------------------------------
# Wochenansicht und globale Suche
# ---------------------------------------------------------------------------


def build_week(conn, start_iso, end_iso, events):
    """Kombiniert Termine, Essen, Abholung und offene Aufgaben einer Woche."""
    start = recurrence.parse_date(start_iso)
    end = recurrence.parse_date(end_iso)
    plan_rows = _plan_rows(conn, start_iso, end_iso)
    pickup_rows = conn.execute("SELECT * FROM pickups ORDER BY weekday, time, id").fetchall()
    task_rows = conn.execute(
        "SELECT t.*, m.name AS member_name, m.color AS member_color FROM tasks t "
        "LEFT JOIN members m ON m.id = t.member_id "
        "WHERE t.done = 0 AND t.due_date IS NOT NULL AND t.due_date <= ? "
        "ORDER BY t.due_date ASC, t.title COLLATE NOCASE ASC, t.id ASC",
        (end_iso,),
    ).fetchall()
    tasks = []
    for row in task_rows:
        task = _serialize_task(row)
        task["memberName"] = row["member_name"] or ""
        task["memberColor"] = row["member_color"] or ""
        tasks.append(task)
    days = []
    for offset in range(((end - start).days) + 1):
        day = start + timedelta(days=offset)
        day_iso = day.isoformat()
        days.append(
            {
                "date": day_iso,
                "weekday": day.weekday(),
                "plan": [entry for entry in plan_rows if entry["date"] == day_iso],
                "pickups": [
                    _serialize_pickup(row)
                    for row in pickup_rows
                    if row["weekday"] == day.weekday()
                ],
            }
        )
    return {
        "start": start_iso,
        "end": end_iso,
        "days": days,
        "tasks": tasks,
        "events": events,
    }


def _matches(query_key, *values):
    for value in values:
        if value and query_key in str(value).casefold():
            return True
    return False


def _search_hit(scope, item_id, title, subtitle, section, tab="", date_value="", extra=None):
    hit = {
        "scope": scope,
        "id": item_id,
        "title": title,
        "subtitle": subtitle,
        "section": section,
        "tab": tab,
        "date": date_value,
    }
    if extra:
        hit.update(extra)
    return hit


def search_all(conn, query_text, scope="", member_id=None):
    """Durchsucht Termine, Einkauf, Aufgaben, Küche, Vorrat, Familie und Pinnwand."""
    query_text = _text(query_text, "Suchbegriff", 100)
    query_key = query_text.casefold()
    if not query_key:
        return {"query": "", "groups": [], "total": 0}
    if scope not in ("", "all", "events", "tasks", "shopping", "kitchen", "pantry", "family", "notes"):
        raise ApiError(400, "Unbekannter Suchbereich.")
    wanted = [scope] if scope and scope != "all" else [
        "events", "tasks", "shopping", "kitchen", "pantry", "family", "notes"
    ]
    person = None
    person_name = ""
    if member_id not in (None, ""):
        if isinstance(member_id, bool) or not isinstance(member_id, int) or member_id < 1:
            raise ApiError(400, "Die gewählte Person ist ungültig.")
        row = conn.execute("SELECT id, name FROM members WHERE id = ?", (member_id,)).fetchone()
        if not row:
            raise ApiError(400, "Die gewählte Person existiert nicht mehr.")
        person = row["id"]
        person_name = row["name"]
    limit = 8
    groups = []

    def add_group(key, label, items):
        if items:
            groups.append({"key": key, "label": label, "items": items[:limit]})

    if "events" in wanted:
        member_names = {row["id"]: row["name"] for row in conn.execute("SELECT id, name FROM members")}
        member_ids_by_event = {}
        for link in conn.execute("SELECT event_id, member_id FROM event_members"):
            member_ids_by_event.setdefault(link["event_id"], []).append(link["member_id"])
        items = []
        for row in conn.execute("SELECT * FROM events ORDER BY start_date DESC, id DESC").fetchall():
            member_ids = member_ids_by_event.get(row["id"], [])
            if person is not None and person not in member_ids:
                continue
            if not _matches(query_key, row["title"], row["description"], row["location"]):
                continue
            time_text = "ganztägig" if row["all_day"] else (row["start_time"] or "")
            date_range = row["start_date"] if row["start_date"] == row["end_date"] else row["start_date"] + " – " + row["end_date"]
            parts = [date_range, time_text]
            if row["location"]:
                parts.append(row["location"])
            names = [member_names[mid] for mid in member_ids if mid in member_names]
            if names:
                parts.append(", ".join(names))
            items.append(_search_hit(
                "events", row["id"], row["title"], " · ".join(part for part in parts if part),
                "calendar", date_value=row["start_date"], extra={"event": True}
            ))
        if person is None:
            for row in conn.execute(
                "SELECT e.*, s.name AS sub_name FROM external_events e "
                "JOIN calendar_subscriptions s ON s.id = e.subscription_id "
                "ORDER BY e.start_date DESC, e.id DESC"
            ).fetchall():
                if not _matches(query_key, row["title"], row["description"], row["location"]):
                    continue
                time_text = "ganztägig" if row["all_day"] else (row["start_time"] or "")
                items.append(_search_hit(
                    "events", -row["id"], row["title"],
                    " · ".join(part for part in (row["start_date"], time_text, row["sub_name"]) if part),
                    "calendar", date_value=row["start_date"], extra={"event": True, "readOnly": True}
                ))
        add_group("events", "Termine", items)

    if "tasks" in wanted:
        items = []
        for row in conn.execute(
            "SELECT t.*, m.name AS member_name FROM tasks t LEFT JOIN members m ON m.id = t.member_id "
            "ORDER BY t.done ASC, t.due_date DESC, t.id DESC"
        ).fetchall():
            if person is not None and row["member_id"] != person:
                continue
            if not _matches(query_key, row["title"], row["note"]):
                continue
            parts = ["Müllabfuhr" if row["category"] == "trash" else "Aufgabe"]
            if row["due_date"]:
                parts.append("fällig " + row["due_date"])
            if row["member_name"]:
                parts.append(row["member_name"])
            if row["done"]:
                parts.append("erledigt")
            items.append(_search_hit("tasks", row["id"], row["title"], " · ".join(parts), "tasks"))
        add_group("tasks", "Aufgaben & Müll", items)

    if "shopping" in wanted:
        list_names = {row["id"]: row["name"] for row in conn.execute("SELECT id, name FROM shopping_lists")}
        items = []
        for row in conn.execute("SELECT * FROM shopping_items ORDER BY checked ASC, id DESC").fetchall():
            if person is not None and (row["created_by"] or "").casefold() != person_name.casefold():
                continue
            if not _matches(query_key, row["name"], row["note"], row["price_note"], row["created_by"]):
                continue
            parts = [list_names.get(row["list_id"], "Liste")]
            if row["quantity"]:
                parts.append(row["quantity"])
            if row["checked"]:
                parts.append("erledigt")
            items.append(_search_hit("shopping", row["id"], row["name"], " · ".join(parts), "shopping"))
        add_group("shopping", "Einkauf", items)

    if "kitchen" in wanted and person is None:
        recipes = _all_recipes(conn)
        items = []
        for recipe in recipes:
            ingredient_names = [ingredient["name"] for ingredient in recipe["ingredients"]]
            if not _matches(query_key, recipe["title"], recipe["note"], *ingredient_names):
                continue
            parts = ["Rezept"]
            if recipe["servings"]:
                parts.append("für " + recipe["servings"])
            if ingredient_names:
                parts.append(str(len(ingredient_names)) + " Zutaten")
            items.append(_search_hit("kitchen", recipe["id"], recipe["title"], " · ".join(parts), "kitchen", tab="recipes"))
        add_group("kitchen", "Rezepte", items)

    if "pantry" in wanted and person is None:
        items = []
        for row in conn.execute("SELECT * FROM pantry_items ORDER BY name COLLATE NOCASE").fetchall():
            if not _matches(query_key, row["name"], row["note"], row["location"]):
                continue
            parts = [row["location"] or "Vorrat"]
            quantity = ((row["quantity"] or "") + " " + (row["unit"] or "")).strip()
            if quantity:
                parts.append(quantity)
            if row["expires_on"]:
                parts.append("bis " + row["expires_on"])
            items.append(_search_hit("pantry", row["id"], row["name"], " · ".join(parts), "kitchen", tab="pantry"))
        add_group("pantry", "Vorrat", items)

    if "family" in wanted and person is None:
        items = []
        for row in conn.execute("SELECT * FROM contacts ORDER BY name COLLATE NOCASE").fetchall():
            if not _matches(query_key, row["name"], row["role"], row["phone"], row["email"], row["note"]):
                continue
            parts = [row["role"], row["phone"], row["email"]]
            if row["emergency"]:
                parts.insert(0, "Notfallkontakt")
            items.append(_search_hit("family", row["id"], row["name"], " · ".join(part for part in parts if part), "family", tab="contacts"))
        for row in conn.execute("SELECT * FROM pickups ORDER BY weekday, time").fetchall():
            if not _matches(query_key, row["child"], row["person"], row["note"]):
                continue
            parts = [WEEKDAY_NAMES[row["weekday"]], row["time"] or "", row["person"]]
            if row["child"]:
                parts.append("holt " + row["child"] + " ab")
            items.append(_search_hit("family", row["id"], row["person"], " · ".join(part for part in parts if part), "family", tab="pickups"))
        add_group("family", "Familie", items)

    if "notes" in wanted:
        items = []
        for row in conn.execute(
            "SELECT n.*, a.name AS author_name, t.name AS target_name FROM notes n "
            "LEFT JOIN members a ON a.id = n.author_id "
            "LEFT JOIN members t ON t.id = n.target_id "
            "ORDER BY n.created_at DESC, n.id DESC"
        ).fetchall():
            if person is not None and row["author_id"] != person and row["target_id"] != person:
                continue
            if not _matches(query_key, row["text"], row["author_name"], row["target_name"]):
                continue
            parts = []
            if row["author_name"]:
                parts.append("von " + row["author_name"])
            if row["target_name"]:
                parts.append("für " + row["target_name"])
            if row["done_at"]:
                parts.append("erledigt")
            items.append(_search_hit("notes", row["id"], row["text"], " · ".join(parts), "heute"))
        add_group("notes", "Pinnwand", items)

    total = sum(len(group["items"]) for group in groups)
    return {"query": query_text, "groups": groups, "total": total}


WEEKDAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]


# ---------------------------------------------------------------------------
# Kochen mit dem Vorrat
# ---------------------------------------------------------------------------


def _stem_food(word):
    if len(word) >= 4:
        for suffix in ("ern", "en", "er", "em", "es", "e", "n", "s"):
            if word.endswith(suffix) and len(word) - len(suffix) >= 2:
                return word[: -len(suffix)]
    return word


def _food_key(value):
    text = str(value or "").casefold()
    for old, new in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        text = text.replace(old, new)
    text = re.sub(r"\([^)]*\)", " ", text)
    text = re.sub(r"[^a-z0-9]+", " ", text).strip()
    return " ".join(_stem_food(token) for token in text.split())


def _food_matches(left, right):
    raw_left = re.sub(r"[^a-z0-9]+", " ", str(left or "").casefold()).strip()
    raw_right = re.sub(r"[^a-z0-9]+", " ", str(right or "").casefold()).strip()
    if not raw_left or not raw_right:
        return False
    if raw_left == raw_right:
        return True
    key_left = _food_key(left)
    key_right = _food_key(right)
    if not key_left or not key_right:
        return False
    if key_left == key_right:
        return True
    tokens_left = set(key_left.split())
    tokens_right = set(key_right.split())
    if tokens_left and tokens_right and (tokens_left <= tokens_right or tokens_right <= tokens_left):
        if min(len(token) for token in tokens_left | tokens_right) >= 3:
            return True
    if min(len(key_left), len(key_right)) >= 4:
        if key_left.startswith(key_right) or key_right.startswith(key_left):
            return True
        if key_left.endswith(key_right) or key_right.endswith(key_left):
            return True
    return False


def _recipe_suggestion(recipe, pantry_rows, today):
    ingredients = recipe.get("ingredients") or []
    if not ingredients:
        return None
    have_names = []
    missing = []
    expiring = {}
    matched_ids = set()
    for ingredient in ingredients:
        matched = []
        for item in pantry_rows:
            if _food_matches(ingredient["name"], item["name"]):
                matched.append(item)
        if matched:
            have_names.append(ingredient["name"])
            for item in matched:
                matched_ids.add(item["id"])
                if item["expires_on"]:
                    try:
                        expiry = recurrence.parse_date(item["expires_on"])
                    except ValueError:
                        continue
                    if (expiry - today).days <= 7:
                        expiring[item["id"]] = {
                            "name": item["name"],
                            "expiresOn": item["expires_on"],
                            "ingredient": ingredient["name"],
                        }
        else:
            missing.append({
                "name": ingredient["name"],
                "quantity": ingredient.get("quantity") or "",
                "unit": ingredient.get("unit") or "",
            })
    total = len(ingredients)
    percent = int(round(100.0 * len(have_names) / total)) if total else 0
    return {
        "recipeId": recipe["id"],
        "title": recipe["title"],
        "url": recipe["url"],
        "servings": recipe["servings"],
        "note": recipe["note"],
        "matchPercent": percent,
        "haveCount": len(have_names),
        "totalCount": total,
        "have": have_names,
        "missing": missing,
        "expiring": sorted(expiring.values(), key=lambda item: (item["expiresOn"], item["name"])),
        "canCook": len(missing) == 0,
    }


def cook_suggestions(conn):
    pantry_rows = [dict(row) for row in conn.execute("SELECT * FROM pantry_items").fetchall()]
    today = datetime.now().date()
    suggestions = []
    for recipe in _all_recipes(conn):
        suggestion = _recipe_suggestion(recipe, pantry_rows, today)
        if suggestion is not None:
            suggestions.append(suggestion)
    suggestions.sort(
        key=lambda item: (
            -(item["matchPercent"] / 100.0 + 0.12 * len(item["expiring"])),
            -len(item["expiring"]),
            item["title"].casefold(),
        )
    )
    expiring_count = sum(
        1
        for item in pantry_rows
        if item["expires_on"]
        and 0 <= (recurrence.parse_date(item["expires_on"]) - today).days <= 7
    )
    return {
        "suggestions": suggestions,
        "pantryCount": len(pantry_rows),
        "expiringCount": expiring_count,
    }


# ---------------------------------------------------------------------------
# Erinnerungen (ntfy-Einstellungen)
# ---------------------------------------------------------------------------


def _reminders_payload(conn):
    settings = notify.settings_from_db(conn)
    member_topics = [
        {"id": row["id"], "name": row["name"], "topic": row["ntfy_topic"] or ""}
        for row in conn.execute("SELECT id, name, ntfy_topic FROM members ORDER BY id").fetchall()
    ]
    return {
        "url": settings["url"],
        "topic": settings["topic"],
        "hasToken": bool(settings.get("token")),
        "enabled": bool(settings["url"] and settings["topic"]),
        "memberTopics": member_topics,
        "lastError": notify.meta_get(conn, "last_error"),
        "lastErrorAt": notify.meta_get(conn, "last_error_at"),
        "lastOk": notify.meta_get(conn, "last_ok"),
        "lastCheck": notify.meta_get(conn, "last_check"),
    }


def _update_reminders(conn, data):
    url = _text(data.get("url") or notify.DEFAULT_NTFY_URL, "ntfy-Adresse", 300, required=True)
    if not _is_url(url):
        raise ApiError(400, "Bitte eine gültige Adresse angeben (beginnend mit http:// oder https://).")
    topic = _text(data.get("topic"), "ntfy-Thema", 64)
    if not TOPIC_RE.match(topic):
        raise ApiError(400, "Das Thema darf nur Buchstaben, Zahlen, Bindestrich und Unterstrich enthalten.")
    member_topics = None
    if "memberTopics" in data:
        raw_topics = data.get("memberTopics")
        if not isinstance(raw_topics, list):
            raise ApiError(400, "Die Personenthemen sind ungültig.")
        member_topics = {}
        for entry in raw_topics:
            if not isinstance(entry, dict):
                raise ApiError(400, "Die Personenthemen sind ungültig.")
            member_id = _member_id(conn, entry.get("memberId"))
            if member_id is None:
                raise ApiError(400, "Die Personenthemen sind ungültig.")
            extra_topic = _text(entry.get("topic"), "Personenthema", 64)
            if not TOPIC_RE.match(extra_topic):
                raise ApiError(400, "Ein Personenthema enthält ungültige Zeichen.")
            member_topics[member_id] = extra_topic
    with conn:
        db.set_setting(conn, "ntfy_url", url.rstrip("/"))
        db.set_setting(conn, "ntfy_topic", topic)
        if data.get("clearToken") is True:
            db.set_setting(conn, "ntfy_token", "")
        elif isinstance(data.get("token"), str) and data.get("token").strip():
            db.set_setting(conn, "ntfy_token", data.get("token").strip())
        if member_topics is not None:
            for member_id, extra_topic in member_topics.items():
                conn.execute(
                    "UPDATE members SET ntfy_topic = ? WHERE id = ?",
                    (extra_topic, member_id),
                )
    return _reminders_payload(conn)


def _reminder_action(conn, data):
    key = _text(data.get("key"), "Erinnerung", 120, required=True)
    if not REMINDER_KEY_RE.match(key):
        raise ApiError(400, "Die Erinnerung ist ungültig.")
    action = data.get("action")
    now = datetime.now()
    now_iso = _now_iso()
    if action == "snooze":
        minutes = _int_value(data.get("minutes"), "Minuten", 1, 10080, 10)
        until = (now + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%S")
        with conn:
            conn.execute(
                "INSERT INTO reminder_state (key, done, done_at, snooze_until, updated_at) "
                "VALUES (?, 0, NULL, ?, ?) ON CONFLICT(key) DO UPDATE SET done = 0, "
                "done_at = NULL, snooze_until = excluded.snooze_until, updated_at = excluded.updated_at",
                (key, until, now_iso),
            )
            notify.reset_log(conn, key)
        return {"ok": True, "snoozedUntil": until}
    if action in ("done", "reopen"):
        done = 1 if action == "done" else 0
        with conn:
            conn.execute(
                "INSERT INTO reminder_state (key, done, done_at, snooze_until, updated_at) "
                "VALUES (?, ?, ?, NULL, ?) ON CONFLICT(key) DO UPDATE SET done = excluded.done, "
                "done_at = excluded.done_at, updated_at = excluded.updated_at",
                (key, done, now_iso if done else None, now_iso),
            )
            if action == "reopen":
                notify.reset_log(conn, key)
        return {"ok": True}
    raise ApiError(400, "Unbekannte Erinnerungs-Aktion.")


# ---------------------------------------------------------------------------
# Weiche
# ---------------------------------------------------------------------------


def owns_path(path):
    for prefix in PREFIXES:
        if path == prefix or path.startswith(prefix + "/"):
            return True
    return False


def handle_api(conn, method, path, query, read_json):
    """Bearbeitet Anfragen der Familienbereiche. Gibt (status, payload) oder None zurück."""
    if not owns_path(path):
        return None

    # -- Einkauf ------------------------------------------------------------
    if path == "/api/shopping" and method == "GET":
        _ensure_default_list(conn)
        return 200, _shopping_payload(conn)
    if path == "/api/shopping/lists" and method == "POST":
        data = read_json()
        name = _text(data.get("name"), "Listenname", 60, required=True)
        store_id = _store_id(conn, data.get("storeId"))
        cursor = conn.execute(
            "INSERT INTO shopping_lists (name, store_id, created_at) VALUES (?, ?, ?)",
            (name, store_id, _now_iso()),
        )
        conn.commit()
        return 201, {"shopping": _shopping_payload(conn), "id": cursor.lastrowid}
    match = LIST_RE.match(path)
    if match:
        list_id = int(match.group(1))
        _one(conn, "SELECT id FROM shopping_lists WHERE id = ?", (list_id,), "Einkaufsliste nicht gefunden.")
        if method == "PUT":
            data = read_json()
            name = _text(data.get("name"), "Listenname", 60, required=True)
            store_id = _store_id(conn, data.get("storeId")) if "storeId" in data else conn.execute(
                "SELECT store_id FROM shopping_lists WHERE id = ?", (list_id,)
            ).fetchone()["store_id"]
            conn.execute(
                "UPDATE shopping_lists SET name = ?, store_id = ? WHERE id = ?",
                (name, store_id, list_id),
            )
            conn.commit()
            return 200, {"shopping": _shopping_payload(conn)}
        if method == "DELETE":
            count = conn.execute("SELECT COUNT(*) AS n FROM shopping_lists").fetchone()["n"]
            if count <= 1:
                raise ApiError(400, "Die letzte Einkaufsliste kann nicht gelöscht werden.")
            conn.execute("DELETE FROM shopping_lists WHERE id = ?", (list_id,))
            conn.commit()
            return 200, {"shopping": _shopping_payload(conn)}
        raise ApiError(405, "Methode nicht erlaubt.")
    if path == "/api/shopping/items" and method == "POST":
        data = read_json()
        _create_item(conn, data)
        return 201, {"shopping": _shopping_payload(conn)}
    if path == "/api/shopping/clear-checked" and method == "POST":
        data = read_json()
        list_id = _require_list(conn, data.get("listId"))
        # Wiederkehrende Artikel bleiben, bis ihr Intervall abgelaufen ist.
        conn.execute(
            "DELETE FROM shopping_items WHERE list_id = ? AND checked = 1 AND repeat_days = 0",
            (list_id,),
        )
        conn.commit()
        return 200, {"shopping": _shopping_payload(conn)}
    match = ITEM_RE.match(path)
    if match:
        item_id = int(match.group(1))
        if method == "PUT":
            data = read_json()
            _update_item(conn, item_id, data)
            return 200, {"shopping": _shopping_payload(conn)}
        if method == "DELETE":
            _one(conn, "SELECT id FROM shopping_items WHERE id = ?", (item_id,), "Artikel nicht gefunden.")
            conn.execute("DELETE FROM shopping_items WHERE id = ?", (item_id,))
            conn.commit()
            return 200, {"shopping": _shopping_payload(conn)}
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Märkte -------------------------------------------------------------
    if path == "/api/stores" and method == "POST":
        data = read_json()
        name = _text(data.get("name"), "Marktname", 60, required=True)
        for row in conn.execute("SELECT name FROM stores").fetchall():
            if row["name"].casefold() == name.casefold():
                raise ApiError(409, "Diesen Markt gibt es schon.")
        conn.execute(
            "INSERT INTO stores (name, created_at) VALUES (?, ?)", (name, _now_iso())
        )
        conn.commit()
        return 201, {"shopping": _shopping_payload(conn)}
    match = STORE_RE.match(path)
    if match:
        store_id = int(match.group(1))
        _one(conn, "SELECT id FROM stores WHERE id = ?", (store_id,), "Markt nicht gefunden.")
        if method == "PUT":
            data = read_json()
            name = _text(data.get("name"), "Marktname", 60, required=True)
            for row in conn.execute(
                "SELECT id, name FROM stores WHERE id != ?", (store_id,)
            ).fetchall():
                if row["name"].casefold() == name.casefold():
                    raise ApiError(409, "Diesen Markt gibt es schon.")
            conn.execute("UPDATE stores SET name = ? WHERE id = ?", (name, store_id))
            conn.commit()
            return 200, {"shopping": _shopping_payload(conn)}
        if method == "DELETE":
            conn.execute("DELETE FROM stores WHERE id = ?", (store_id,))
            conn.execute(
                "UPDATE product_memory SET store_id = NULL WHERE store_id = ?", (store_id,)
            )
            conn.commit()
            return 200, {"shopping": _shopping_payload(conn)}
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Aufgaben -----------------------------------------------------------
    if path == "/api/tasks":
        if method == "GET":
            return 200, _tasks_payload(conn)
        if method == "POST":
            task_id = _create_task(conn, read_json())
            payload = _tasks_payload(conn)
            payload["id"] = task_id
            return 201, payload
        raise ApiError(405, "Methode nicht erlaubt.")
    match = TASK_TOGGLE_RE.match(path)
    if match and method == "POST":
        read_json()
        _toggle_task(conn, int(match.group(1)))
        return 200, _tasks_payload(conn)
    match = TASK_RE.match(path)
    if match:
        task_id = int(match.group(1))
        if method == "PUT":
            _update_task(conn, task_id, read_json())
            return 200, _tasks_payload(conn)
        if method == "DELETE":
            _one(conn, "SELECT id FROM tasks WHERE id = ?", (task_id,), "Aufgabe nicht gefunden.")
            conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
            conn.commit()
            return 200, _tasks_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Küche --------------------------------------------------------------
    if path == "/api/kitchen" and method == "GET":
        start = query.get("start", [None])[0]
        end = query.get("end", [None])[0]
        if start or end:
            if not start or not end:
                raise ApiError(400, "Bitte einen vollständigen Zeitraum angeben.")
            start_date = _validate_date(start, "Startdatum")
            end_date = _validate_date(end, "Enddatum")
            if end_date < start_date:
                raise ApiError(400, "Das Ende darf nicht vor dem Beginn liegen.")
            if (end_date - start_date).days > 92:
                raise ApiError(400, "Der Zeitraum ist zu lang (höchstens 3 Monate).")
            return 200, _kitchen_payload(conn, start_date.isoformat(), end_date.isoformat())
        return 200, _kitchen_payload(conn)
    if path == "/api/kitchen/suggestions" and method == "GET":
        return 200, cook_suggestions(conn)
    match = SUGGESTION_SHOP_RE.match(path)
    if match and method == "POST":
        recipe_id = int(match.group(1))
        recipe = _recipe_by_id(conn, recipe_id)
        if recipe is None:
            raise ApiError(404, "Rezept nicht gefunden.")
        data = read_json()
        list_id = _require_list(conn, data.get("listId"))
        suggestion = _recipe_suggestion(
            recipe,
            [dict(row) for row in conn.execute("SELECT * FROM pantry_items").fetchall()],
            datetime.now().date(),
        )
        missing = suggestion["missing"] if suggestion else []
        now = _now_iso()
        listed = {
            row["name"].strip().casefold()
            for row in conn.execute(
                "SELECT name FROM shopping_items WHERE list_id = ? AND checked = 0",
                (list_id,),
            ).fetchall()
        }
        added = 0
        already = 0
        for ingredient in missing:
            key = ingredient["name"].strip().casefold()
            if key in listed:
                already += 1
                continue
            _ingredient_to_shopping(
                conn,
                list_id,
                ingredient["name"],
                ingredient["quantity"],
                ingredient["unit"],
                now,
            )
            listed.add(key)
            added += 1
        if added:
            conn.commit()
        return 200, {
            "added": added,
            "alreadyListed": already,
            "missing": [item["name"] for item in missing],
        }
    if path == "/api/recipes" and method == "POST":
        recipe_id = _save_recipe(conn, None, read_json())
        return 201, {"recipe": _recipe_by_id(conn, recipe_id)}
    match = RECIPE_SHOP_RE.match(path)
    if match and method == "POST":
        recipe_id = int(match.group(1))
        recipe = _recipe_by_id(conn, recipe_id)
        if recipe is None:
            raise ApiError(404, "Rezept nicht gefunden.")
        data = read_json()
        list_id = _require_list(conn, data.get("listId"))
        now = _now_iso()
        added = 0
        for ingredient in recipe["ingredients"]:
            _ingredient_to_shopping(
                conn,
                list_id,
                ingredient["name"],
                ingredient["quantity"],
                ingredient["unit"],
                now,
            )
            added += 1
        conn.commit()
        return 200, {"added": added}
    match = RECIPE_RE.match(path)
    if match:
        recipe_id = int(match.group(1))
        if method == "PUT":
            _one(conn, "SELECT id FROM recipes WHERE id = ?", (recipe_id,), "Rezept nicht gefunden.")
            _save_recipe(conn, recipe_id, read_json())
            return 200, {"recipe": _recipe_by_id(conn, recipe_id)}
        if method == "DELETE":
            _one(conn, "SELECT id FROM recipes WHERE id = ?", (recipe_id,), "Rezept nicht gefunden.")
            with conn:
                conn.execute(
                    "UPDATE meal_plan SET title = (SELECT title FROM recipes WHERE id = ?), "
                    "recipe_id = NULL WHERE recipe_id = ?",
                    (recipe_id, recipe_id),
                )
                conn.execute("DELETE FROM recipes WHERE id = ?", (recipe_id,))
            return 200, {"ok": True}
        raise ApiError(405, "Methode nicht erlaubt.")
    if path == "/api/plan/week-to-shopping" and method == "POST":
        data = read_json()
        start_date = _validate_date(data.get("start"), "Startdatum")
        end_date = _validate_date(data.get("end"), "Enddatum")
        if end_date < start_date or (end_date - start_date).days > 31:
            raise ApiError(400, "Der Zeitraum ist ungültig.")
        list_id = _require_list(conn, data.get("listId"))
        rows = conn.execute(
            "SELECT DISTINCT r.id FROM meal_plan p JOIN recipes r ON r.id = p.recipe_id "
            "WHERE p.date >= ? AND p.date <= ?",
            (start_date.isoformat(), end_date.isoformat()),
        ).fetchall()
        if not rows:
            return 200, {"added": 0}
        recipes = {recipe["id"]: recipe for recipe in _all_recipes(conn)}
        now = _now_iso()
        added = 0
        for row in rows:
            recipe = recipes.get(row["id"])
            if not recipe:
                continue
            for ingredient in recipe["ingredients"]:
                _ingredient_to_shopping(
                    conn,
                    list_id,
                    ingredient["name"],
                    ingredient["quantity"],
                    ingredient["unit"],
                    now,
                )
                added += 1
        conn.commit()
        return 200, {"added": added}
    if path == "/api/plan" and method == "POST":
        fields = _validate_plan_payload(conn, read_json())
        now = _now_iso()
        conn.execute(
            "INSERT INTO meal_plan (date, slot, recipe_id, title, note, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                fields["date"],
                fields["slot"],
                fields["recipe_id"],
                fields["title"],
                fields["note"],
                now,
                now,
            ),
        )
        conn.commit()
        return 201, {"ok": True}
    match = PLAN_RE.match(path)
    if match:
        plan_id = int(match.group(1))
        _one(conn, "SELECT id FROM meal_plan WHERE id = ?", (plan_id,), "Eintrag nicht gefunden.")
        if method == "PUT":
            fields = _validate_plan_payload(conn, read_json())
            conn.execute(
                "UPDATE meal_plan SET date = ?, slot = ?, recipe_id = ?, title = ?, note = ?, "
                "updated_at = ? WHERE id = ?",
                (
                    fields["date"],
                    fields["slot"],
                    fields["recipe_id"],
                    fields["title"],
                    fields["note"],
                    _now_iso(),
                    plan_id,
                ),
            )
            conn.commit()
            return 200, {"ok": True}
        if method == "DELETE":
            conn.execute("DELETE FROM meal_plan WHERE id = ?", (plan_id,))
            conn.commit()
            return 200, {"ok": True}
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Vorrat -------------------------------------------------------------
    if path == "/api/pantry":
        if method == "GET":
            return 200, _pantry_payload(conn)
        if method == "POST":
            fields = _validate_pantry_payload(read_json())
            now = _now_iso()
            conn.execute(
                "INSERT INTO pantry_items (name, quantity, unit, location, expires_on, note, "
                "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    fields["name"],
                    fields["quantity"],
                    fields["unit"],
                    fields["location"],
                    fields["expires_on"],
                    fields["note"],
                    now,
                    now,
                ),
            )
            conn.commit()
            return 201, _pantry_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")
    match = PANTRY_RE.match(path)
    if match:
        item_id = int(match.group(1))
        _one(conn, "SELECT id FROM pantry_items WHERE id = ?", (item_id,), "Vorratseintrag nicht gefunden.")
        if method == "PUT":
            fields = _validate_pantry_payload(read_json())
            conn.execute(
                "UPDATE pantry_items SET name = ?, quantity = ?, unit = ?, location = ?, "
                "expires_on = ?, note = ?, updated_at = ? WHERE id = ?",
                (
                    fields["name"],
                    fields["quantity"],
                    fields["unit"],
                    fields["location"],
                    fields["expires_on"],
                    fields["note"],
                    _now_iso(),
                    item_id,
                ),
            )
            conn.commit()
            return 200, _pantry_payload(conn)
        if method == "DELETE":
            conn.execute("DELETE FROM pantry_items WHERE id = ?", (item_id,))
            conn.commit()
            return 200, _pantry_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Kontakte und Abholplan --------------------------------------------
    if path == "/api/family" and method == "GET":
        return 200, _family_payload(conn)
    if path == "/api/contacts" and method == "POST":
        fields = _validate_contact_payload(read_json())
        conn.execute(
            "INSERT INTO contacts (name, role, phone, email, note, emergency, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                fields["name"],
                fields["role"],
                fields["phone"],
                fields["email"],
                fields["note"],
                fields["emergency"],
                _now_iso(),
            ),
        )
        conn.commit()
        return 201, _family_payload(conn)
    match = CONTACT_RE.match(path)
    if match:
        contact_id = int(match.group(1))
        _one(conn, "SELECT id FROM contacts WHERE id = ?", (contact_id,), "Kontakt nicht gefunden.")
        if method == "PUT":
            fields = _validate_contact_payload(read_json())
            conn.execute(
                "UPDATE contacts SET name = ?, role = ?, phone = ?, email = ?, note = ?, "
                "emergency = ? WHERE id = ?",
                (
                    fields["name"],
                    fields["role"],
                    fields["phone"],
                    fields["email"],
                    fields["note"],
                    fields["emergency"],
                    contact_id,
                ),
            )
            conn.commit()
            return 200, _family_payload(conn)
        if method == "DELETE":
            conn.execute("DELETE FROM contacts WHERE id = ?", (contact_id,))
            conn.commit()
            return 200, _family_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")
    if path == "/api/pickups" and method == "POST":
        fields = _validate_pickup_payload(read_json())
        conn.execute(
            "INSERT INTO pickups (weekday, time, child, person, note, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                fields["weekday"],
                fields["time"],
                fields["child"],
                fields["person"],
                fields["note"],
                _now_iso(),
            ),
        )
        conn.commit()
        return 201, _family_payload(conn)
    match = PICKUP_RE.match(path)
    if match:
        pickup_id = int(match.group(1))
        _one(conn, "SELECT id FROM pickups WHERE id = ?", (pickup_id,), "Abholung nicht gefunden.")
        if method == "PUT":
            fields = _validate_pickup_payload(read_json())
            conn.execute(
                "UPDATE pickups SET weekday = ?, time = ?, child = ?, person = ?, note = ? "
                "WHERE id = ?",
                (
                    fields["weekday"],
                    fields["time"],
                    fields["child"],
                    fields["person"],
                    fields["note"],
                    pickup_id,
                ),
            )
            conn.commit()
            return 200, _family_payload(conn)
        if method == "DELETE":
            conn.execute("DELETE FROM pickups WHERE id = ?", (pickup_id,))
            conn.commit()
            return 200, _family_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Pinnwand -----------------------------------------------------------
    if path == "/api/notes":
        if method == "GET":
            return 200, _notes_payload(conn)
        if method == "POST":
            _create_note(conn, read_json())
            return 201, _notes_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")
    match = NOTE_RE.match(path)
    if match:
        note_id = int(match.group(1))
        if method == "PUT":
            _update_note(conn, note_id, read_json())
            return 200, _notes_payload(conn)
        if method == "DELETE":
            _one(conn, "SELECT id FROM notes WHERE id = ?", (note_id,), "Notiz nicht gefunden.")
            conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
            conn.commit()
            return 200, _notes_payload(conn)
        raise ApiError(405, "Methode nicht erlaubt.")

    # -- Globale Suche ------------------------------------------------------
    if path == "/api/search" and method == "GET":
        query_text = query.get("q", [""])[0]
        scope = query.get("scope", [""])[0]
        raw_member = query.get("memberId", [""])[0]
        member_id = None
        if raw_member not in ("", None):
            try:
                member_id = int(raw_member)
            except (TypeError, ValueError):
                raise ApiError(400, "Die gewählte Person ist ungültig.")
        return 200, search_all(conn, query_text, scope, member_id)

    # -- Erinnerungen -------------------------------------------------------
    if path == "/api/reminders":
        if method == "GET":
            return 200, _reminders_payload(conn)
        if method == "PUT":
            return 200, _update_reminders(conn, read_json())
        raise ApiError(405, "Methode nicht erlaubt.")
    if path == "/api/reminders/actions" and method == "POST":
        return 200, _reminder_action(conn, read_json())
    if path == "/api/reminders/test" and method == "POST":
        read_json()
        settings = notify.settings_from_db(conn)
        if not settings["topic"]:
            raise ApiError(400, "Bitte zuerst Adresse und Thema speichern.")
        try:
            notify.send_test(settings["url"], settings["topic"], settings.get("token", ""))
        except notify.NotifyError as exc:
            notify.record_error(conn, str(exc))
            raise ApiError(502, str(exc))
        notify.record_success(conn)
        return 200, {"ok": True}

    # -- Open Food Facts ----------------------------------------------------
    match = OFF_PRODUCT_RE.match(path)
    if match and method == "GET":
        return 200, _off_product(conn, match.group(1))

    raise ApiError(404, "Nicht gefunden.")
