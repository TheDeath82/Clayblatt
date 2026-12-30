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
OFF_UA = "Kleeblatt-Familienmanager/1.2 (self-hosted)"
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
    conn.execute(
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
# Erinnerungen (ntfy-Einstellungen)
# ---------------------------------------------------------------------------


def _reminders_payload(conn):
    settings = notify.settings_from_db(conn)
    return {
        "url": settings["url"],
        "topic": settings["topic"],
        "hasToken": bool(settings.get("token")),
        "enabled": bool(settings["url"] and settings["topic"]),
    }


def _update_reminders(conn, data):
    url = _text(data.get("url") or notify.DEFAULT_NTFY_URL, "ntfy-Adresse", 300, required=True)
    if not _is_url(url):
        raise ApiError(400, "Bitte eine gültige Adresse angeben (beginnend mit http:// oder https://).")
    topic = _text(data.get("topic"), "ntfy-Thema", 64)
    if not TOPIC_RE.match(topic):
        raise ApiError(400, "Das Thema darf nur Buchstaben, Zahlen, Bindestrich und Unterstrich enthalten.")
    with conn:
        db.set_setting(conn, "ntfy_url", url.rstrip("/"))
        db.set_setting(conn, "ntfy_topic", topic)
        if data.get("clearToken") is True:
            db.set_setting(conn, "ntfy_token", "")
        elif isinstance(data.get("token"), str) and data.get("token").strip():
            db.set_setting(conn, "ntfy_token", data.get("token").strip())
    return _reminders_payload(conn)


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
            _create_task(conn, read_json())
            return 201, _tasks_payload(conn)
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

    # -- Erinnerungen -------------------------------------------------------
    if path == "/api/reminders":
        if method == "GET":
            return 200, _reminders_payload(conn)
        if method == "PUT":
            return 200, _update_reminders(conn, read_json())
        raise ApiError(405, "Methode nicht erlaubt.")
    if path == "/api/reminders/test" and method == "POST":
        read_json()
        settings = notify.settings_from_db(conn)
        if not settings["topic"]:
            raise ApiError(400, "Bitte zuerst Adresse und Thema speichern.")
        try:
            notify.send_test(settings["url"], settings["topic"], settings.get("token", ""))
        except notify.NotifyError as exc:
            raise ApiError(502, str(exc))
        return 200, {"ok": True}

    # -- Open Food Facts ----------------------------------------------------
    match = OFF_PRODUCT_RE.match(path)
    if match and method == "GET":
        return 200, _off_product(conn, match.group(1))

    raise ApiError(404, "Nicht gefunden.")
