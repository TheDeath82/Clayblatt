"""Tests für Kleeblatt (nur Standardbibliothek, ohne externe Dienste)."""

import http.cookiejar
import http.server
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from kleeblatt import backup, db, family, holidays, ical, notify, recurrence, security, web  # noqa: E402


class TempDatabaseMixin:
    def make_temp_db(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._old_data_dir = db.DATA_DIR
        self._old_db_path = db.DB_PATH
        db.DATA_DIR = Path(self._tmp.name)
        db.DB_PATH = db.DATA_DIR / "test.db"
        db.init_db()
        self.conn = db.connect()
        self.addCleanup(self._cleanup_db)

    def _cleanup_db(self):
        self.conn.close()
        db.DATA_DIR = self._old_data_dir
        db.DB_PATH = self._old_db_path
        self._tmp.cleanup()


class SecurityTests(unittest.TestCase):
    def test_hash_and_verify(self):
        stored = security.hash_password("geheim123")
        self.assertTrue(stored.startswith("pbkdf2_sha256$240000$"))
        self.assertTrue(security.verify_password("geheim123", stored))
        self.assertFalse(security.verify_password("falsch", stored))
        self.assertFalse(security.verify_password("geheim123", "kaputt"))

    def test_validate_password(self):
        self.assertIsNotNone(security.validate_new_password("12345"))
        self.assertIsNone(security.validate_new_password("123456"))
        self.assertIsNotNone(security.validate_new_password("x" * 201))
        self.assertIsNotNone(security.validate_new_password(None))


class LoginBrakeKeyTests(unittest.TestCase):
    def test_direct_client_cannot_spoof_forwarded_ip(self):
        # Ohne Tunnel zählt allein die echte Verbindungsadresse.
        self.assertEqual(
            web._login_client_key("192.168.1.20", ["8.8.8.8"]),
            "192.168.1.20",
        )

    def test_zrok_visitor_ip_ignores_load_balancer_and_spoofed_prefix(self):
        # Der Tunnel kommt von 127.0.0.1. zrok.io hängt hinter die Besucher-IP
        # noch die interne Adresse seines Lastverteilers. Beide Besucher teilen
        # sich diesen Lastverteiler.
        key_a = web._login_client_key("127.0.0.1", ["8.8.8.8, 10.0.0.5"])
        key_a_spoofed = web._login_client_key(
            "127.0.0.1", ["1.1.1.1, 8.8.8.8, 10.0.0.5"]
        )
        key_b = web._login_client_key("127.0.0.1", ["8.8.4.4, 10.0.0.5"])
        self.assertEqual(key_a, "8.8.8.8")
        self.assertEqual(key_a_spoofed, key_a)
        self.assertEqual(key_b, "8.8.4.4")
        self.assertNotEqual(key_a, key_b)

    def test_zrok_ipv6_and_no_public_forwarded_ip(self):
        key = web._login_client_key(
            "127.0.0.1", ["2001:4860:4860::8888", "fd00::5"]
        )
        self.assertEqual(key, "2001:4860:4860::8888")
        # Ohne öffentliche Besucher-IP keine Sammelsperre für alle Besucher.
        self.assertIsNone(web._login_client_key("127.0.0.1", []))
        self.assertIsNone(
            web._login_client_key("127.0.0.1", ["10.0.0.8, 10.0.0.5"])
        )


class HolidayTests(TempDatabaseMixin, unittest.TestCase):
    def setUp(self):
        self.make_temp_db()
        self.original_fetch = holidays.fetch_upstream
        self.calls = []

    def tearDown(self):
        holidays.fetch_upstream = self.original_fetch

    def test_fetch_cache_and_stale_fallback(self):
        payload = {
            "state": "BY",
            "year": 2026,
            "public": [
                {"id": "p1", "type": "public", "name": "Neujahr", "startDate": "2026-01-01", "endDate": "2026-01-01"}
            ],
            "school": [
                {"id": "s1", "type": "school", "name": "Osterferien", "startDate": "2026-03-30", "endDate": "2026-04-10"}
            ],
        }

        def fake_fetch(state, year):
            self.calls.append((state, year))
            if fake_fetch.fail:
                raise OSError("offline")
            return payload

        fake_fetch.fail = False
        holidays.fetch_upstream = fake_fetch

        first = holidays.get_holidays(self.conn, "BY", 2026)
        self.assertEqual(first["cache"]["stale"], False)
        self.assertEqual(first["public"][0]["name"], "Neujahr")
        self.assertEqual(first["school"][0]["name"], "Osterferien")
        self.assertEqual(self.calls, [("BY", 2026)])

        # Frischer Cache: kein zweiter Abruf.
        second = holidays.get_holidays(self.conn, "BY", 2026)
        self.assertEqual(second["cache"]["stale"], False)
        self.assertEqual(len(self.calls), 1)

        # Abgelaufener Cache + API-Fehler: alter Stand wird als stale geliefert.
        self.conn.execute(
            "UPDATE holiday_cache SET fetched_at = '2020-01-01T00:00:00Z' WHERE state='BY' AND year=2026"
        )
        self.conn.commit()
        fake_fetch.fail = True
        stale = holidays.get_holidays(self.conn, "BY", 2026)
        self.assertEqual(stale["cache"]["stale"], True)
        self.assertEqual(stale["public"][0]["name"], "Neujahr")
        self.assertEqual(len(self.calls), 2)

        # Ohne Cache-Stand führt ein Fehler zu HolidayUnavailable.
        with self.assertRaises(holidays.HolidayUnavailable):
            holidays.get_holidays(self.conn, "BY", 2027)

    def test_invalid_arguments_and_name_picker(self):
        with self.assertRaises(ValueError):
            holidays.get_holidays(self.conn, "XX", 2026)
        with self.assertRaises(ValueError):
            holidays.get_holidays(self.conn, "BY", 1999)
        self.assertEqual(
            holidays._pick_name(
                {"name": [{"language": "EN", "text": "New Year"}, {"language": "DE", "text": "Neujahr"}]}
            ),
            "Neujahr",
        )
        self.assertEqual(holidays._pick_name({"name": []}), "")
        self.assertEqual(holidays._pick_name({"name": "Nur Text"}), "Nur Text")


class ICalTests(unittest.TestCase):
    def test_escape_and_fold(self):
        self.assertEqual(ical.escape_text("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne")
        line = "SUMMARY:" + ("Grüße zum Geburtstag 🎉 " * 12)
        folded = ical.fold_line(line)
        self.assertTrue(all(len(part.encode("utf-8")) <= 75 for part in folded.split("\r\n")))
        unfolded = folded.replace("\r\n ", "")
        self.assertEqual(unfolded, line)

    def test_build_calendar(self):
        events = [
            {
                "id": 7,
                "title": "Omas Geburtstag, Kuchen; Kaffee",
                "description": "Zeile 1\nZeile 2",
                "location": "Bei Oma",
                "allDay": True,
                "startDate": "2026-12-24",
                "endDate": "2026-12-26",
                "startTime": None,
                "endTime": None,
                "memberIds": [1, 2],
                "createdAt": "2026-12-01T10:00:00Z",
                "updatedAt": "2026-12-02T11:00:00Z",
            },
            {
                "id": 8,
                "title": "Silvester",
                "description": "",
                "location": "",
                "allDay": False,
                "startDate": "2026-12-31",
                "startTime": "19:00",
                "endDate": "2027-01-01",
                "endTime": "01:00",
                "memberIds": [],
                "createdAt": "2026-12-01T10:00:00Z",
                "updatedAt": "2026-12-01T10:00:00Z",
            },
        ]
        holiday_list = [
            {"type": "public", "name": "1. Weihnachtsfeiertag", "startDate": "2026-12-25", "endDate": "2026-12-25"},
            {"type": "school", "name": "Weihnachtsferien", "startDate": "2026-12-24", "endDate": "2027-01-08"},
            # Doppelter Eintrag aus einem zweiten Jahresabruf wird entfernt.
            {"type": "school", "name": "Weihnachtsferien", "startDate": "2026-12-24", "endDate": "2027-01-08"},
        ]
        body = ical.build_calendar(
            events,
            member_names={1: "Mama", 2: "Ben"},
            holidays=holiday_list,
            state="BY",
            feed_name="Familie Müller – mit Ferien",
        )
        self.assertTrue(body.endswith("\r\n"))
        self.assertNotIn("\n", body.replace("\r\n", ""))
        raw_lines = body.split("\r\n")
        for line in raw_lines:
            self.assertLessEqual(len(line.encode("utf-8")), 75, line)
        unfolded = body.replace("\r\n ", "")
        self.assertIn("BEGIN:VCALENDAR", unfolded)
        self.assertIn("X-WR-CALNAME:Familie Müller – mit Ferien", unfolded)
        self.assertIn("BEGIN:VTIMEZONE", unfolded)
        # Ganztägiger Mehrtagestermin: DTEND ist der Tag nach dem letzten Tag.
        self.assertIn("DTSTART;VALUE=DATE:20261224", unfolded)
        self.assertIn("DTEND;VALUE=DATE:20261227", unfolded)
        self.assertIn("SUMMARY:Omas Geburtstag\\, Kuchen\\; Kaffee", unfolded)
        self.assertIn("DESCRIPTION:Zeile 1\\nZeile 2\\n\\nMit: Mama\\, Ben", unfolded)
        self.assertIn("LOCATION:Bei Oma", unfolded)
        # Zeitraum über Mitternacht.
        self.assertIn("DTSTART;TZID=Europe/Berlin:20261231T190000", unfolded)
        self.assertIn("DTEND;TZID=Europe/Berlin:20270101T010000", unfolded)
        # Feiertage und Schulferien.
        self.assertIn("SUMMARY:1. Weihnachtsfeiertag", unfolded)
        self.assertIn("DTSTART;VALUE=DATE:20261225", unfolded)
        self.assertIn("DTEND;VALUE=DATE:20261226", unfolded)
        self.assertIn("CATEGORIES:Feiertag", unfolded)
        self.assertIn("CATEGORIES:Schulferien", unfolded)
        self.assertEqual(unfolded.count("SUMMARY:Weihnachtsferien"), 1)
        self.assertIn("UID:termin-7@kleeblatt.local", unfolded)
        self.assertIn("UID:termin-8@kleeblatt.local", unfolded)
        self.assertIn("LAST-MODIFIED:20261202T110000Z", unfolded)

        # Stabile UID für denselben Termin.
        again = ical.build_calendar(events[:1], member_names={})
        self.assertIn("UID:termin-7@kleeblatt.local", again)
        self.assertNotIn("Mit:", again)
        self.assertNotIn("CATEGORIES:", again)
        self.assertNotIn("Weihnachtsferien", again)


class BackupTests(TempDatabaseMixin, unittest.TestCase):
    def setUp(self):
        self.make_temp_db()
        db.set_setting(self.conn, "family_name", "Familie Test")
        db.set_setting(self.conn, "state", "BY")
        db.set_setting(self.conn, "password_hash", security.hash_password("geheim123"))
        db.set_setting(self.conn, "calendar_token", "tok")
        self.conn.commit()
        self._shared_tmp = tempfile.TemporaryDirectory()
        self._old_shared_env = os.environ.get("KLEEBLATT_SHARED_BACKUP_DIR")
        os.environ["KLEEBLATT_SHARED_BACKUP_DIR"] = self._shared_tmp.name
        self.addCleanup(self._cleanup_shared)

    def _cleanup_shared(self):
        if self._old_shared_env is None:
            os.environ.pop("KLEEBLATT_SHARED_BACKUP_DIR", None)
        else:
            os.environ["KLEEBLATT_SHARED_BACKUP_DIR"] = self._old_shared_env
        self._shared_tmp.cleanup()

    def _insert_event(self, title, day="2026-12-24"):
        self.conn.execute(
            "INSERT INTO events (title, description, location, all_day, start_date, "
            "start_time, end_date, end_time, created_at, updated_at) "
            "VALUES (?, '', '', 1, ?, NULL, ?, NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
            (title, day, day),
        )
        self.conn.commit()

    def test_daily_weekly_retention_and_mirror(self):
        now = datetime(2026, 12, 27, 3, 0, 0)
        created = backup.maybe_run_daily(now)
        self.assertEqual(sorted(created), ["daily-2026-12-27.db", "weekly-2026-W52.db"])
        # Ein zweiter Lauf am selben Tag legt nichts Neues an.
        self.assertEqual(backup.maybe_run_daily(now), [])
        # Gemeinsamer Speicher enthält die neueste Tagessicherung.
        shared_file = Path(self._shared_tmp.name) / backup.SHARED_FILE_NAME
        self.assertTrue(shared_file.is_file())
        self.assertEqual(shared_file.read_bytes()[:16], b"SQLite format 3\x00")
        # Aufbewahrung: höchstens 7 Tages- und 4 Wochenstände.
        directory = backup.backup_dir()
        for day in range(1, 12):
            (directory / "daily-2026-11-{:02d}.db".format(day)).write_bytes(b"x")
        for week in range(40, 51):
            (directory / "weekly-2026-W{:02d}.db".format(week)).write_bytes(b"x")
        (directory / "not-a-backup.txt").write_text("bleibt")
        backup._prune_unlocked()
        dailies = sorted(p.name for p in directory.glob("daily-*.db"))
        weeklies = sorted(p.name for p in directory.glob("weekly-*.db"))
        self.assertEqual(len(dailies), backup.DAILY_KEEP)
        self.assertIn("daily-2026-12-27.db", dailies)
        self.assertEqual(len(weeklies), backup.WEEKLY_KEEP)
        self.assertIn("weekly-2026-W52.db", weeklies)
        self.assertTrue((directory / "not-a-backup.txt").exists())

    def test_run_now_and_restore(self):
        self._insert_event("Vorher")
        payload = backup.run_now()
        daily = [item["name"] for item in payload["backups"] if item["kind"] == "daily"][0]
        self._insert_event("Nachher", "2026-12-25")
        self.assertIsNotNone(backup.resolve_backup(daily))
        backup.restore_backup(daily)
        conn = db.connect()
        try:
            titles = [r["title"] for r in conn.execute("SELECT title FROM events ORDER BY id")]
        finally:
            conn.close()
        self.assertEqual(titles, ["Vorher"])
        # Vor der Wiederherstellung wurde der Zwischenstand gesichert.
        pre_files = sorted(backup.backup_dir().glob("pre-restore-*.db"))
        self.assertEqual(len(pre_files), 1)
        self.assertIn(pre_files[0].name, [item["name"] for item in backup.list_backups()])
        pre_conn = sqlite3.connect(str(pre_files[0]))
        try:
            pre_titles = [r[0] for r in pre_conn.execute("SELECT title FROM events ORDER BY id")]
        finally:
            pre_conn.close()
        self.assertEqual(pre_titles, ["Vorher", "Nachher"])
        # Gemeinsamer Speicher wurde auf den wiederhergestellten Stand gebracht.
        shared = sqlite3.connect(str(Path(self._shared_tmp.name) / backup.SHARED_FILE_NAME))
        try:
            shared_titles = [r[0] for r in shared.execute("SELECT title FROM events ORDER BY id")]
        finally:
            shared.close()
        self.assertEqual(shared_titles, ["Vorher"])

    def test_invalid_backups_rejected(self):
        self._insert_event("Bleibt")
        backup.run_now()
        # Pfad-Ausbruch und unbekannte Namen werden abgelehnt.
        self.assertIsNone(backup.resolve_backup("../familycal.db"))
        self.assertIsNone(backup.resolve_backup("daily-2020-01-01.db"))
        with self.assertRaises(backup.BackupError):
            backup.restore_backup("../familycal.db")
        # Beschädigte Datei mit passendem Namen.
        bad = backup.backup_dir() / "daily-2020-01-01.db"
        bad.write_bytes(b"kein sqlite")
        with self.assertRaises(backup.BackupError):
            backup.restore_backup(bad.name)
        # Fremde SQLite-Datei ohne Kleeblatt-Tabellen.
        foreign = backup.backup_dir() / "daily-2020-01-02.db"
        foreign_conn = sqlite3.connect(str(foreign))
        foreign_conn.execute("CREATE TABLE x (id INTEGER)")
        foreign_conn.commit()
        foreign_conn.close()
        with self.assertRaises(backup.BackupError):
            backup.restore_backup(foreign.name)
        # Der aktuelle Stand ist unverändert.
        conn = db.connect()
        try:
            titles = [r["title"] for r in conn.execute("SELECT title FROM events")]
        finally:
            conn.close()
        self.assertEqual(titles, ["Bleibt"])

    def test_run_requires_setup(self):
        self.conn.execute("DELETE FROM settings WHERE key = 'password_hash'")
        self.conn.commit()
        with self.assertRaises(backup.BackupError):
            backup.run_now()
        self.assertEqual(backup.maybe_run_daily(), [])


class LargeEventListTests(TempDatabaseMixin, unittest.TestCase):
    def setUp(self):
        self.make_temp_db()

    def test_list_events_with_more_than_sqlite_variable_limit(self):
        now = "2026-12-01T00:00:00Z"
        self.conn.execute(
            "INSERT INTO members (name, color, created_at) VALUES ('Anna', 'coral', ?)",
            (now,),
        )
        member_id = self.conn.execute("SELECT id FROM members").fetchone()["id"]
        rows = []
        for i in range(1100):
            day = "2026-12-{:02d}".format((i % 28) + 1)
            rows.append(("Termin {}".format(i), "", "", 1, day, None, day, None, now, now))
        self.conn.executemany(
            "INSERT INTO events (title, description, location, all_day, start_date, start_time, "
            "end_date, end_time, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            rows,
        )
        self.conn.executemany(
            "INSERT INTO event_members (event_id, member_id) VALUES (?, ?)",
            [(i, member_id) for i in range(1, 1101)],
        )
        self.conn.commit()
        events = web._list_events(self.conn)
        self.assertEqual(len(events), 1100)
        self.assertTrue(all(event["memberIds"] == [member_id] for event in events))


class ApiClient:
    def __init__(self, base_url):
        self.base_url = base_url
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def request(self, method, path, body=None, headers=None):
        data = None
        request_headers = {"Accept": "application/json"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            request_headers["Content-Type"] = "application/json"
        if headers:
            request_headers.update(headers)
        req = urllib.request.Request(self.base_url + path, data=data, method=method, headers=request_headers)
        try:
            with self.opener.open(req, timeout=15) as response:
                return response.status, dict(response.headers), response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, dict(exc.headers), exc.read()

    def json(self, method, path, body=None, headers=None):
        status, response_headers, raw = self.request(method, path, body, headers)
        try:
            data = json.loads(raw.decode("utf-8"))
        except ValueError:
            data = None
        return status, response_headers, data


class ApiFlowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        cls.port = sock.getsockname()[1]
        sock.close()
        env = os.environ.copy()
        env["KLEEBLATT_DATA_DIR"] = cls.tmp.name
        env["HOST"] = "127.0.0.1"
        env["PORT"] = str(cls.port)
        env["PYTHONUNBUFFERED"] = "1"
        cls.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")],
            cwd=str(ROOT),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        cls.base = "http://127.0.0.1:{}".format(cls.port)
        deadline = time.time() + 8
        ready = False
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(cls.base + "/api/health", timeout=1) as response:
                    if response.status == 200:
                        ready = True
                        break
            except Exception:  # noqa: BLE001
                time.sleep(0.1)
        if not ready:
            cls.proc.terminate()
            raise RuntimeError("Testserver ist nicht gestartet")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        cls.tmp.cleanup()

    def test_full_api_flow(self):
        client = ApiClient(self.base)
        other = ApiClient(self.base)

        # Statische Dateien und Sicherheits-Header.
        status, headers, raw = client.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("Kleeblatt", raw.decode("utf-8"))
        self.assertIn("Content-Security-Policy", headers)
        self.assertNotIn("X-Frame-Options", headers)
        self.assertEqual(client.request("GET", "/manifest.webmanifest")[0], 200)
        self.assertEqual(client.request("GET", "/sw.js")[0], 200)
        self.assertEqual(client.request("GET", "/icons/icon-192.png")[0], 200)
        self.assertEqual(client.request("GET", "/..%2f..%2fserver.py")[0], 404)
        self.assertEqual(client.request("GET", "/foo%00.txt")[0], 404)
        self.assertEqual(client.request("GET", "/api/gibtsnicht")[0], 404)
        self.assertEqual(client.json("GET", "/api/health")[2]["ok"], True)

        # Einrichtung.
        status, _, data = client.json("GET", "/api/auth/status")
        self.assertEqual(status, 200)
        self.assertEqual(data, {"setupRequired": True, "authenticated": False})
        self.assertEqual(client.request("GET", "/api/app")[0], 401)

        bad_payloads = [
            {"familyName": "", "state": "BY", "password": "geheim123", "members": [{"name": "Anna"}]},
            {"familyName": "Test", "state": "XX", "password": "geheim123", "members": [{"name": "Anna"}]},
            {"familyName": "Test", "state": "BY", "password": "123", "members": [{"name": "Anna"}]},
            {"familyName": "Test", "state": "BY", "password": "geheim123", "members": []},
            {"familyName": "Test", "state": "BY", "password": "geheim123", "members": [{"name": "Anna"}, {"name": "anna"}]},
        ]
        for payload in bad_payloads:
            status, _, data = client.json("POST", "/api/setup", payload)
            self.assertEqual(status, 400, (payload, data))
            self.assertIn("error", data)

        setup_payload = {
            "familyName": "Familie Test",
            "state": "BE",
            "password": "geheim123",
            "members": [{"name": "Anna"}, {"name": "Ben"}],
        }
        status, headers, data = client.json("POST", "/api/setup", setup_payload)
        self.assertEqual(status, 200, data)
        self.assertIn("Set-Cookie", headers)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        app = data["app"]
        self.assertEqual(app["familyName"], "Familie Test")
        self.assertEqual(app["stateName"], "Berlin")
        self.assertEqual([m["name"] for m in app["members"]], ["Anna", "Ben"])
        self.assertEqual([m["color"] for m in app["members"]], ["coral", "sage"])
        self.assertGreaterEqual(len(app["calendarToken"]), 20)
        token1 = app["calendarToken"]

        # Über den zrok-Tunnel beendet das Frontend TLS: Cookie muss Secure sein.
        zrok_client = ApiClient(self.base)
        status, zrok_headers, _ = zrok_client.json(
            "POST", "/api/login", {"password": "geheim123"}, headers={"X-Proxy": "zrok"}
        )
        self.assertEqual(status, 200)
        self.assertIn("Secure", zrok_headers["Set-Cookie"])

        self.assertEqual(client.json("POST", "/api/setup", setup_payload)[0], 409)
        status, _, data = client.json("GET", "/api/auth/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["authenticated"])
        self.assertEqual(data["app"]["familyName"], "Familie Test")
        self.assertEqual(other.request("GET", "/api/app")[0], 401)

        # Mitglieder: Groß-/Kleinschreibung auch bei Umlauten eindeutig.
        status, _, data = client.json("POST", "/api/members", {"name": "Änne"})
        self.assertEqual(status, 201, data)
        self.assertEqual(data["members"][2]["color"], "honey")
        self.assertEqual(client.json("POST", "/api/members", {"name": "änne"})[0], 409)
        aenne_id = data["members"][2]["id"]
        status, _, data = client.json("DELETE", "/api/members/{}".format(aenne_id))
        self.assertEqual(status, 200, data)
        self.assertEqual(len(data["members"]), 2)

        # Mitglieder.
        status, _, data = client.json("POST", "/api/members", {"name": "Carla"})
        self.assertEqual(status, 201, data)
        self.assertEqual(len(data["members"]), 3)
        self.assertEqual(data["members"][2]["color"], "honey")
        self.assertEqual(client.json("POST", "/api/members", {"name": "carla"})[0], 409)
        self.assertEqual(client.json("POST", "/api/members", {"name": ""})[0], 400)
        carla_id = data["members"][2]["id"]
        status, _, data = client.json(
            "PUT", "/api/members/{}".format(carla_id), {"name": "Carla Marie", "color": "plum"}
        )
        self.assertEqual(status, 200, data)
        self.assertEqual(data["members"][2]["name"], "Carla Marie")
        self.assertEqual(data["members"][2]["color"], "plum")
        self.assertEqual(client.json("PUT", "/api/members/{}".format(carla_id), {"color": "neon"})[0], 400)
        self.assertEqual(client.json("PUT", "/api/members/9999", {"name": "X"})[0], 404)

        # Termine: Prüfungen.
        invalid_events = [
            {"title": " ", "allDay": True, "startDate": "2026-12-24", "endDate": "2026-12-24", "memberIds": []},
            {"title": "X", "allDay": True, "startDate": "2026-13-40", "endDate": "2026-12-24", "memberIds": []},
            {"title": "X", "allDay": True, "startDate": "2026-12-25", "endDate": "2026-12-24", "memberIds": []},
            {"title": "X", "allDay": False, "startDate": "2026-12-24", "startTime": "10:00", "endDate": "2026-12-24", "endTime": "10:00", "memberIds": []},
            {"title": "X", "allDay": False, "startDate": "2026-12-24", "startTime": "25:00", "endDate": "2026-12-24", "endTime": "11:00", "memberIds": []},
            {"title": "X", "allDay": True, "startDate": "2026-12-24", "endDate": "2026-12-24", "memberIds": [999]},
        ]
        for payload in invalid_events:
            status, _, data = client.json("POST", "/api/events", payload)
            self.assertEqual(status, 400, (payload, data))

        # Termin 1: mehrtägig, ganztägig.
        event1_payload = {
            "title": "Oma's Geburtstag, Kuchen & Spaß",
            "description": "Zeile 1\nZeile 2",
            "location": "Bei Oma",
            "allDay": True,
            "startDate": "2026-12-24",
            "endDate": "2026-12-26",
            "memberIds": [1, 2],
        }
        status, _, data = client.json("POST", "/api/events", event1_payload)
        self.assertEqual(status, 201, data)
        event1 = data["event"]
        self.assertTrue(event1["allDay"])
        self.assertIsNone(event1["startTime"])
        self.assertEqual(event1["memberIds"], [1, 2])
        self.assertIn("createdAt", event1)

        # Termin 2: über Mitternacht, mit drei Mitgliedern.
        event2_payload = {
            "title": "Silvester",
            "allDay": False,
            "startDate": "2026-12-31",
            "startTime": "19:00",
            "endDate": "2027-01-01",
            "endTime": "01:00",
            "memberIds": [1, 2, carla_id, 1],
        }
        status, _, data = client.json("POST", "/api/events", event2_payload)
        self.assertEqual(status, 201, data)
        event2 = data["event"]
        self.assertFalse(event2["allDay"])
        self.assertEqual(event2["memberIds"], [1, 2, carla_id])
        self.assertEqual(event2["endTime"], "01:00")

        status, _, data = client.json("GET", "/api/events?start=2026-12-01&end=2026-12-31")
        self.assertEqual(status, 200)
        self.assertEqual([e["id"] for e in data["events"]], [event1["id"], event2["id"]])
        status, _, data = client.json("GET", "/api/events?start=2027-01-01&end=2027-01-31")
        self.assertEqual([e["id"] for e in data["events"]], [event2["id"]])
        status, _, data = client.json("GET", "/api/events?start=2027-02-01&end=2027-02-28")
        self.assertEqual(data["events"], [])
        self.assertEqual(client.json("GET", "/api/events?start=kein-datum")[0], 400)

        # Termin 1 aktualisieren (jetzt mit Uhrzeit, anderes Mitglied).
        update_payload = {
            "title": "Geburtstagsbrunch",
            "description": "Tisch reserviert",
            "location": "Café Nord",
            "allDay": False,
            "startDate": "2026-12-24",
            "startTime": "10:30",
            "endDate": "2026-12-24",
            "endTime": "13:00",
            "memberIds": [2, carla_id],
        }
        status, _, data = client.json("PUT", "/api/events/{}".format(event1["id"]), update_payload)
        self.assertEqual(status, 200, data)
        self.assertEqual(data["event"]["title"], "Geburtstagsbrunch")
        self.assertEqual(data["event"]["memberIds"], [2, carla_id])
        self.assertEqual(client.json("PUT", "/api/events/99999", update_payload)[0], 404)

        # Einstellungen.
        status, _, data = client.json("PUT", "/api/settings", {"familyName": "Familie Test2", "state": "HH"})
        self.assertEqual(status, 200, data)
        self.assertEqual(data["app"]["stateName"], "Hamburg")
        self.assertEqual(data["app"]["familyName"], "Familie Test2")
        self.assertEqual(client.json("PUT", "/api/settings", {"state": "XX"})[0], 400)
        self.assertEqual(client.json("PUT", "/api/settings", {})[0], 400)

        # iCal-Feed (ohne Ferien, damit der Test offline bleibt).
        status, headers, raw = other.request("GET", "/calendar/{}.ics".format(token1))
        self.assertEqual(status, 200)
        self.assertIn("text/calendar", headers["Content-Type"])
        feed = raw.decode("utf-8")
        self.assertTrue(feed.endswith("\r\n"))
        self.assertNotIn("\n", feed.replace("\r\n", ""))
        unfolded = feed.replace("\r\n ", "")
        self.assertIn("X-WR-CALNAME:Familie Test2 – Familienkalender", unfolded)
        self.assertIn("SUMMARY:Geburtstagsbrunch", unfolded)
        self.assertIn("DTSTART;TZID=Europe/Berlin:20261224T103000", unfolded)
        self.assertIn("DESCRIPTION:Tisch reserviert\\n\\nMit: Ben\\, Carla Marie", unfolded)
        self.assertIn("SUMMARY:Silvester", unfolded)
        self.assertIn("DTEND;TZID=Europe/Berlin:20270101T010000", unfolded)
        self.assertNotIn("Schulferien", unfolded)
        self.assertEqual(other.request("GET", "/calendar/falscher-token.ics")[0], 404)
        self.assertEqual(other.json("POST", "/calendar/{}.ics".format(token1))[0], 405)

        # Token erneuern.
        status, _, data = client.json("POST", "/api/calendar-token/regenerate", {})
        self.assertEqual(status, 200, data)
        token2 = data["app"]["calendarToken"]
        self.assertNotEqual(token1, token2)
        self.assertEqual(other.request("GET", "/calendar/{}.ics".format(token1))[0], 404)
        self.assertEqual(other.request("GET", "/calendar/{}.ics".format(token2))[0], 200)

        # Mitglied entfernen: Termine bleiben, Zuordnung verschwindet.
        status, _, data = client.json("DELETE", "/api/members/{}".format(carla_id))
        self.assertEqual(status, 200, data)
        self.assertEqual([m["name"] for m in data["members"]], ["Anna", "Ben"])
        status, _, data = client.json("GET", "/api/events?start=2026-12-01&end=2026-12-31")
        by_id = {e["id"]: e for e in data["events"]}
        self.assertEqual(by_id[event1["id"]]["memberIds"], [2])
        self.assertEqual(by_id[event2["id"]]["memberIds"], [1, 2])
        self.assertEqual(client.json("DELETE", "/api/members/{}".format(carla_id))[0], 404)

        # Termin löschen.
        self.assertEqual(client.json("DELETE", "/api/events/{}".format(event2["id"]))[0], 200)
        self.assertEqual(client.json("DELETE", "/api/events/{}".format(event2["id"]))[0], 404)
        status, _, data = client.json("GET", "/api/events?start=2027-01-01&end=2027-01-31")
        self.assertEqual(data["events"], [])

        # Datensicherung: anlegen, auflisten, herunterladen, wiederherstellen.
        anon = ApiClient(self.base)
        self.assertEqual(anon.request("GET", "/api/backups")[0], 401)
        status, _, data = client.json("GET", "/api/backups")
        self.assertEqual(status, 200, data)
        self.assertIsInstance(data["backups"], list)
        status, _, data = client.json("POST", "/api/backups/run", {})
        self.assertEqual(status, 200, data)
        names = [item["name"] for item in data["backups"]]
        daily_names = [n for n in names if n.startswith("daily-")]
        self.assertEqual(len(daily_names), 1)
        daily_name = daily_names[0]
        self.assertTrue(any(n.startswith("weekly-") for n in names))
        # Download liefert eine SQLite-Datei, nur für Angemeldete.
        status, headers, raw = client.request("GET", "/api/backups/" + daily_name)
        self.assertEqual(status, 200)
        self.assertEqual(raw[:16], b"SQLite format 3\x00")
        self.assertIn("attachment", headers.get("Content-Disposition", ""))
        self.assertEqual(anon.request("GET", "/api/backups/" + daily_name)[0], 401)
        self.assertEqual(client.request("GET", "/api/backups/../familycal.db")[0], 404)
        self.assertEqual(client.request("GET", "/api/backups/gibtsnicht.db")[0], 404)
        self.assertEqual(client.json("POST", "/api/backups/restore", {"name": "../familycal.db"})[0], 404)
        self.assertEqual(client.json("POST", "/api/backups/restore", {})[0], 400)

        # Wiederherstellen: Termin nach der Sicherung verschwindet, andere
        # Geräte werden abgemeldet, dieses Gerät bleibt angemeldet.
        status, _, data = client.json("POST", "/api/events", {
            "title": "Nach der Sicherung",
            "allDay": True,
            "startDate": "2027-02-10",
            "endDate": "2027-02-10",
            "memberIds": [],
        })
        self.assertEqual(status, 201, data)
        other_device = ApiClient(self.base)
        self.assertEqual(other_device.json("POST", "/api/login", {"password": "geheim123"})[0], 200)
        old_cookie = "; ".join("{}={}".format(c.name, c.value) for c in client.jar)
        self.assertTrue(old_cookie)
        status, _, data = client.json("POST", "/api/backups/restore", {"name": daily_name})
        self.assertEqual(status, 200, data)
        self.assertIn("app", data)
        self.assertEqual(data["app"]["familyName"], "Familie Test2")
        self.assertEqual(client.request("GET", "/api/app")[0], 200)
        self.assertEqual(other_device.request("GET", "/api/app")[0], 401)
        # Auch die Sitzung, die schon vor der Sicherung bestand, ist ungültig.
        old_req = urllib.request.Request(
            self.base + "/api/app",
            headers={"Accept": "application/json", "Cookie": old_cookie},
        )
        try:
            with urllib.request.urlopen(old_req, timeout=5) as old_resp:
                old_status = old_resp.status
        except urllib.error.HTTPError as exc:
            old_status = exc.code
        self.assertEqual(old_status, 401)
        status, _, data = client.json("GET", "/api/events?start=2027-02-01&end=2027-02-28")
        self.assertEqual(data["events"], [])
        status, _, data = client.json("GET", "/api/backups")
        self.assertTrue(any(item["kind"] == "pre-restore" for item in data["backups"]))

        # CSRF-Schutz: schreibende Anfragen müssen JSON sein.
        plain_req = urllib.request.Request(
            self.base + "/api/login",
            data=b'{"password": "geheim123"}',
            method="POST",
            headers={"Content-Type": "text/plain"},
        )
        try:
            urllib.request.urlopen(plain_req, timeout=5)
            plain_status = 200
        except urllib.error.HTTPError as exc:
            plain_status = exc.code
        self.assertEqual(plain_status, 415)

        # Passwort ändern: andere Sitzung wird abgemeldet, aktuelle bleibt.
        status, _, data = other.json("POST", "/api/login", {"password": "geheim123"})
        self.assertEqual(status, 200, data)
        self.assertEqual(other.request("GET", "/api/app")[0], 200)
        self.assertEqual(client.json("PUT", "/api/password", {"currentPassword": "falsch", "newPassword": "neuespasswort"})[0], 400)
        self.assertEqual(client.json("PUT", "/api/password", {"currentPassword": "geheim123", "newPassword": "123"})[0], 400)
        status, _, data = client.json("PUT", "/api/password", {"currentPassword": "geheim123", "newPassword": "neuespasswort"})
        self.assertEqual(status, 200, data)
        self.assertEqual(other.request("GET", "/api/app")[0], 401)
        self.assertEqual(client.request("GET", "/api/app")[0], 200)

        # Anmeldung mit altem/neuem Passwort.
        third = ApiClient(self.base)
        self.assertEqual(third.json("POST", "/api/login", {"password": "geheim123"})[0], 401)
        self.assertEqual(third.json("POST", "/api/login", {"password": "neuespasswort"})[0], 200)
        self.assertEqual(third.request("GET", "/api/app")[0], 200)

        # Abmelden.
        status, _, data = client.json("POST", "/api/logout", {})
        self.assertEqual(status, 200, data)
        self.assertEqual(client.request("GET", "/api/app")[0], 401)
        self.assertEqual(third.request("GET", "/api/app")[0], 200)

        # Login-Bremse hinter zrok: Falsche Passwörter von Besucher A sperren
        # nur A – nicht Besucher B und nicht die Familie im Heimnetz.
        visitor_a_headers = {
            "X-Proxy": "zrok",
            "X-Forwarded-For": "8.8.8.8, 10.0.0.5",
        }
        visitor_a = ApiClient(self.base)
        for _ in range(web.LOGIN_MAX_FAILS):
            status, _, _ = visitor_a.json(
                "POST", "/api/login", {"password": "falsch"}, headers=visitor_a_headers
            )
            self.assertEqual(status, 401)
        status, _, _ = visitor_a.json(
            "POST", "/api/login", {"password": "neuespasswort"}, headers=visitor_a_headers
        )
        self.assertEqual(status, 429)
        # Ein gefälschter Eintrag links im Header ändert den Schlüssel nicht.
        status, _, _ = visitor_a.json(
            "POST",
            "/api/login",
            {"password": "neuespasswort"},
            headers={
                "X-Proxy": "zrok",
                "X-Forwarded-For": "1.1.1.1, 8.8.8.8, 10.0.0.5",
            },
        )
        self.assertEqual(status, 429)

        # Besucher B nutzt denselben Tunnel und Lastverteiler, aber eine andere IP.
        visitor_b = ApiClient(self.base)
        status, _, data = visitor_b.json(
            "POST",
            "/api/login",
            {"password": "neuespasswort"},
            headers={"X-Proxy": "zrok", "X-Forwarded-For": "8.8.4.4, 10.0.0.5"},
        )
        self.assertEqual(status, 200, data)
        self.assertEqual(data["app"]["familyName"], "Familie Test2")

        # Ohne Besucher-IP im Header gibt es keinen Schlüssel und keine Sperre.
        no_ip = ApiClient(self.base)
        status, _, data = no_ip.json(
            "POST",
            "/api/login",
            {"password": "neuespasswort"},
            headers={"X-Proxy": "zrok"},
        )
        self.assertEqual(status, 200, data)

        # Auch direkt auf dem Tablet (ohne Tunnel) ist die Anmeldung möglich.
        local = ApiClient(self.base)
        status, _, data = local.json("POST", "/api/login", {"password": "neuespasswort"})
        self.assertEqual(status, 200, data)


class RecurrenceTests(unittest.TestCase):
    def test_expand_weekly_with_until(self):
        event = {
            "id": 1,
            "title": "Turnen",
            "startDate": "2027-01-01",
            "endDate": "2027-01-01",
            "recurrence": "weekly",
            "recurrenceUntil": "2027-01-22",
        }
        occurrences = recurrence.expand_event(event, date(2027, 1, 1), date(2027, 2, 28))
        self.assertEqual(
            [item["startDate"] for item in occurrences],
            ["2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22"],
        )
        # Jedes Vorkommen kennt Beginn und Ende der Serie (für das Bearbeiten).
        self.assertEqual(occurrences[1]["seriesStartDate"], "2027-01-01")
        self.assertEqual(occurrences[1]["seriesEndDate"], "2027-01-01")
        # Der Zeitraum schneidet die Serie an: nur passende Vorkommen.
        clipped = recurrence.expand_event(event, date(2027, 1, 8), date(2027, 1, 9))
        self.assertEqual([item["startDate"] for item in clipped], ["2027-01-08"])
        self.assertEqual(recurrence.expand_event(event, date(2027, 1, 10), date(2027, 1, 12)), [])

    def test_expand_monthly_clamps_month_end(self):
        event = {
            "id": 2,
            "title": "Miete",
            "startDate": "2027-01-31",
            "endDate": "2027-01-31",
            "recurrence": "monthly",
            "recurrenceUntil": None,
        }
        occurrences = recurrence.expand_event(event, date(2027, 1, 1), date(2027, 4, 30))
        self.assertEqual(
            [item["startDate"] for item in occurrences],
            ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"],
        )

    def test_expand_biweekly_multiday_overlap(self):
        event = {
            "id": 3,
            "title": "Wochenende",
            "startDate": "2027-01-01",
            "endDate": "2027-01-03",
            "recurrence": "biweekly",
            "recurrenceUntil": None,
        }
        occurrences = recurrence.expand_event(event, date(2027, 1, 10), date(2027, 1, 31))
        starts = [item["startDate"] for item in occurrences]
        # 15.1.–17.1. und 29.1.–31.1. liegen im Zeitraum.
        self.assertEqual(starts, ["2027-01-15", "2027-01-29"])
        self.assertEqual(occurrences[0]["endDate"], "2027-01-17")

    def test_next_task_due_rolls_forward(self):
        self.assertEqual(
            recurrence.next_task_due(date(2026, 12, 1), "week", 1, date(2026, 12, 30)),
            date(2027, 1, 5),
        )
        self.assertEqual(
            recurrence.next_task_due(date(2026, 12, 29), "day", 1, date(2026, 12, 30)),
            date(2026, 12, 31),
        )
        self.assertEqual(
            recurrence.next_task_due(date(2026, 1, 31), "month", 1, date(2026, 2, 1)),
            date(2026, 2, 28),
        )
        self.assertIsNone(recurrence.next_task_due(date(2026, 1, 1), "", 1, date(2026, 1, 1)))


class FamilyApiTests(TempDatabaseMixin, unittest.TestCase):
    def setUp(self):
        self.make_temp_db()

    def call(self, method, path, body=None, query=None):
        return family.handle_api(
            self.conn, method, path, query or {}, lambda: body if body is not None else {}
        )

    def test_shopping_flow_with_price_note_and_repeat(self):
        status, data = self.call("GET", "/api/shopping")
        self.assertEqual(status, 200)
        list_id = data["lists"][0]["id"]
        status, data = self.call("POST", "/api/stores", {"name": "Rewe"})
        self.assertEqual(status, 201)
        store_id = data["shopping"]["stores"][0]["id"]
        status, data = self.call(
            "POST",
            "/api/shopping/items",
            {
                "listId": list_id,
                "name": "Milch",
                "quantity": "1 l",
                "storeId": store_id,
                "priceNote": "1,29 €",
                "repeatDays": 7,
                "urgent": True,
            },
        )
        self.assertEqual(status, 201)
        item = data["shopping"]["items"][0]
        self.assertEqual(item["priceNote"], "1,29 €")
        self.assertEqual(item["storeId"], store_id)
        self.assertTrue(item["urgent"])
        self.assertEqual(item["repeatDays"], 7)
        self.assertEqual(data["shopping"]["recent"][0]["name"], "Milch")

        status, data = self.call("PUT", "/api/shopping/items/{}".format(item["id"]), {"checked": True})
        self.assertEqual(status, 200)
        checked = [entry for entry in data["shopping"]["items"] if entry["id"] == item["id"]][0]
        self.assertTrue(checked["checked"])
        self.assertTrue(checked["checkedAt"])
        # Erledigte löschen lässt wiederkehrende Artikel stehen.
        status, data = self.call("POST", "/api/shopping/clear-checked", {"listId": list_id})
        self.assertEqual(status, 200)
        self.assertEqual([entry["id"] for entry in data["shopping"]["items"]], [item["id"]])
        # Nach Ablauf der Wiederholung taucht der Artikel wieder auf.
        old = recurrence.utc_now_iso(datetime.now(timezone.utc) - timedelta(days=8))
        self.conn.execute(
            "UPDATE shopping_items SET checked = 1, checked_at = ? WHERE id = ?",
            (old, item["id"]),
        )
        self.conn.commit()
        status, data = self.call("GET", "/api/shopping")
        self.assertFalse(data["items"][0]["checked"])
        # Die letzte Liste und ungültige Märkte sind geschützt.
        with self.assertRaises(family.ApiError):
            self.call("DELETE", "/api/shopping/lists/{}".format(list_id))
        with self.assertRaises(family.ApiError):
            self.call("POST", "/api/stores", {"name": "rewe"})

    def test_recipe_and_plan_merge_into_shopping(self):
        list_id = self.call("GET", "/api/shopping")[1]["lists"][0]["id"]
        self.call("POST", "/api/shopping/items", {"listId": list_id, "name": "Mehl", "quantity": "300 g"})
        status, data = self.call(
            "POST",
            "/api/recipes",
            {
                "title": "Pfannkuchen",
                "url": "https://www.chefkoch.de/rezepte/1/pfannkuchen.html",
                "servings": "4",
                "ingredients": [
                    {"name": "Mehl", "quantity": "200", "unit": "g"},
                    {"name": "Eier", "quantity": "2", "unit": ""},
                    {"name": "Mehl", "quantity": "100", "unit": "g"},
                ],
            },
        )
        self.assertEqual(status, 201)
        recipe_id = data["recipe"]["id"]
        with self.assertRaises(family.ApiError):
            self.call("POST", "/api/recipes", {"title": "Kaputt", "url": "javascript:alert(1)"})
        status, data = self.call("POST", "/api/recipes/{}/to-shopping".format(recipe_id), {"listId": list_id})
        self.assertEqual(status, 200)
        self.assertEqual(data["added"], 3)
        items = self.call("GET", "/api/shopping")[1]["items"]
        mehl = [entry for entry in items if entry["name"] == "Mehl"]
        self.assertEqual(len(mehl), 1)
        self.assertEqual(mehl[0]["quantity"], "600 g")
        self.assertEqual(len([entry for entry in items if entry["name"] == "Eier"]), 1)

        status, _ = self.call("POST", "/api/plan", {"date": "2027-01-04", "slot": "Abend", "recipeId": recipe_id})
        self.assertEqual(status, 201)
        kitchen = self.call("GET", "/api/kitchen", query={"start": ["2027-01-04"], "end": ["2027-01-10"]})[1]
        self.assertEqual(len(kitchen["plan"]), 1)
        self.assertEqual(kitchen["plan"][0]["title"], "Pfannkuchen")
        status, data = self.call(
            "POST", "/api/plan/week-to-shopping", {"start": "2027-01-04", "end": "2027-01-10", "listId": list_id}
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["added"], 3)

    def test_tasks_trash_and_today(self):
        status, data = self.call(
            "POST",
            "/api/tasks",
            {
                "title": "Restmüll",
                "category": "trash",
                "dueDate": "2026-12-30",
                "repeatUnit": "week",
                "repeatEvery": 1,
                "reminderTime": "18:00",
            },
        )
        self.assertEqual(status, 201)
        task = data["tasks"][0]
        self.assertEqual(task["category"], "trash")
        status, data = self.call("POST", "/api/tasks/{}/toggle".format(task["id"]), {})
        self.assertEqual(status, 200)
        rolled = [entry for entry in data["tasks"] if entry["id"] == task["id"]][0]
        self.assertFalse(rolled["done"])
        self.assertGreater(rolled["dueDate"], "2026-12-30")
        self.assertEqual(data["weekDone"][0]["count"], 1)
        status, data = self.call("POST", "/api/tasks", {"title": "Fenster putzen", "dueDate": "2026-12-30"})
        one_off = [entry for entry in data["tasks"] if entry["title"] == "Fenster putzen"][0]
        status, data = self.call("POST", "/api/tasks/{}/toggle".format(one_off["id"]), {})
        self.assertTrue([entry for entry in data["tasks"] if entry["id"] == one_off["id"]][0]["done"])

        # Heute-Übersicht enthält Aufgaben und Müllabfuhr.
        self.call("POST", "/api/tasks", {"title": "Heute wichtig", "dueDate": "2026-12-30"})
        today = family.build_today(self.conn, "2026-12-30", [])
        for key in ("date", "events", "tasks", "trash", "shopping", "pickups", "pantryExpiring"):
            self.assertIn(key, today)
        self.assertIn("Heute wichtig", [entry["title"] for entry in today["tasks"]])

    def test_contacts_pickups_and_reminder_validation(self):
        status, data = self.call(
            "POST",
            "/api/contacts",
            {"name": "Oma", "role": "Oma", "phone": "0170", "emergency": True},
        )
        self.assertEqual(status, 201)
        self.assertTrue(data["contacts"][0]["emergency"])
        status, data = self.call(
            "POST", "/api/pickups", {"weekday": 2, "time": "15:30", "child": "Ben", "person": "Oma"}
        )
        self.assertEqual(status, 201)
        self.assertEqual(data["pickups"][0]["weekday"], 2)
        status, data = self.call("PUT", "/api/reminders", {"url": "https://ntfy.sh", "topic": "familie-test"})
        self.assertEqual(status, 200)
        self.assertTrue(data["enabled"])
        self.assertFalse(data["hasToken"])
        status, data = self.call("GET", "/api/family")
        self.assertEqual(status, 200)
        self.assertIn("contacts", data)
        self.assertIn("pickups", data)
        for bad in (
            {"url": "ftp://ntfy.sh", "topic": "test"},
            {"url": "https://ntfy.sh", "topic": "kein thema!"},
        ):
            self.call("PUT", "/api/reminders", {"url": "https://ntfy.sh", "topic": ""})
            with self.assertRaises(family.ApiError):
                self.call("PUT", "/api/reminders", bad)

    def test_off_cache_unknown_barcode(self):
        # Unbekannte Barcodes werden abgelehnt, ohne das Netz zu fragen.
        with self.assertRaises(family.ApiError):
            self.call("GET", "/api/off/product/123")


class MigrationTests(unittest.TestCase):
    def test_old_database_gets_new_columns_and_tables(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_dir, old_path = db.DATA_DIR, db.DB_PATH
            db.DATA_DIR = Path(tmp)
            db.DB_PATH = db.DATA_DIR / "old.db"
            try:
                conn = sqlite3.connect(str(db.DB_PATH))
                conn.executescript(
                    "CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, "
                    "description TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', "
                    "all_day INTEGER NOT NULL DEFAULT 0, start_date TEXT NOT NULL, start_time TEXT, "
                    "end_date TEXT NOT NULL, end_time TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);"
                    "INSERT INTO events (title, start_date, end_date, created_at, updated_at) "
                    "VALUES ('Alt', '2026-01-01', '2026-01-01', 'x', 'x');"
                )
                conn.commit()
                conn.close()
                db.init_db()
                conn = db.connect()
                columns = {row["name"] for row in conn.execute("PRAGMA table_info(events)")}
                self.assertTrue({"reminder_minutes", "recurrence", "recurrence_until"}.issubset(columns))
                row = conn.execute("SELECT * FROM events").fetchone()
                self.assertEqual(row["title"], "Alt")
                self.assertEqual(row["recurrence"], "")
                self.assertIsNone(row["reminder_minutes"])
                tables = {
                    row["name"]
                    for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
                }
                for name in (
                    "stores",
                    "shopping_lists",
                    "shopping_items",
                    "tasks",
                    "recipes",
                    "meal_plan",
                    "pantry_items",
                    "contacts",
                    "pickups",
                    "reminder_log",
                    "off_cache",
                ):
                    self.assertIn(name, tables)
                conn.close()
            finally:
                db.DATA_DIR = old_dir
                db.DB_PATH = old_path


class ReminderTests(TempDatabaseMixin, unittest.TestCase):
    def setUp(self):
        self.make_temp_db()

    def test_due_reminders_and_deduplication(self):
        self.conn.execute(
            "INSERT INTO events (title, all_day, start_date, end_date, start_time, "
            "reminder_minutes, recurrence, created_at, updated_at) "
            "VALUES ('Arzt', 0, '2027-01-10', '2027-01-10', '10:00', 30, '', 'x', 'x')"
        )
        self.conn.execute(
            "INSERT INTO tasks (title, due_date, reminder_time, category, created_at, updated_at) "
            "VALUES ('Müll raus', '2027-01-10', '09:30', 'trash', 'x', 'x')"
        )
        self.conn.commit()
        now = datetime(2027, 1, 10, 9, 30)
        due = notify.due_reminders(self.conn, now)
        self.assertEqual(len(due), 2)
        keys = sorted(item["key"] for item in due)
        self.assertEqual(keys, ["event:1:2027-01-10:10:00", "task:1:2027-01-10"])
        event_item = [item for item in due if item["kind"] == "event"][0]
        self.assertEqual(event_item["message"], "Heute 10:00")
        task_item = [item for item in due if item["kind"] == "task"][0]
        self.assertEqual(task_item["message"], "Heute fällig · Müll rausstellen")
        # Zu früh: noch nichts fällig.
        self.assertEqual(notify.due_reminders(self.conn, datetime(2027, 1, 10, 8, 0)), [])

        settings = {"url": "https://ntfy.sh", "topic": "familie-test", "token": ""}
        calls = []
        original = notify.send_ntfy
        notify.send_ntfy = lambda url, topic, token, title, message: calls.append((title, message))
        try:
            sent = notify.run_due(self.conn, now, settings)
            self.assertEqual(sorted(sent), keys)
            self.assertEqual(len(calls), 2)
            # Zweiter Lauf schickt nichts doppelt.
            self.assertEqual(notify.run_due(self.conn, now, settings), [])
            self.assertEqual(len(calls), 2)
        finally:
            notify.send_ntfy = original

    def test_failed_send_is_not_marked(self):
        self.conn.execute(
            "INSERT INTO events (title, all_day, start_date, end_date, start_time, "
            "reminder_minutes, recurrence, created_at, updated_at) "
            "VALUES ('Arzt', 0, '2027-01-10', '2027-01-10', '10:00', 30, '', 'x', 'x')"
        )
        self.conn.commit()
        now = datetime(2027, 1, 10, 9, 30)
        settings = {"url": "https://ntfy.sh", "topic": "familie-test", "token": ""}
        original = notify.send_ntfy

        def failing(*args, **kwargs):
            raise notify.NotifyError("nicht erreichbar")

        notify.send_ntfy = failing
        try:
            self.assertEqual(notify.run_due(self.conn, now, settings), [])
        finally:
            notify.send_ntfy = original
        count = self.conn.execute("SELECT COUNT(*) AS n FROM reminder_log").fetchone()["n"]
        self.assertEqual(count, 0)
        # Ohne Thema wird gar nichts versucht.
        self.assertEqual(notify.run_due(self.conn, now, {"url": "https://ntfy.sh", "topic": "", "token": ""}), [])

    def test_ical_recurrence_and_alarm(self):
        events = [
            {
                "id": 1,
                "title": "Turnen",
                "description": "",
                "location": "",
                "allDay": False,
                "startDate": "2027-01-05",
                "startTime": "15:30",
                "endDate": "2027-01-05",
                "endTime": "16:30",
                "reminderMinutes": 60,
                "recurrence": "weekly",
                "recurrenceUntil": "2027-02-02",
                "memberIds": [],
                "createdAt": "x",
                "updatedAt": "x",
            },
            {
                "id": 2,
                "title": "Müllabfuhr",
                "description": "",
                "location": "",
                "allDay": True,
                "startDate": "2027-01-06",
                "endDate": "2027-01-06",
                "startTime": None,
                "endTime": None,
                "reminderMinutes": 360,
                "recurrence": "biweekly",
                "recurrenceUntil": "2027-03-31",
                "memberIds": [],
                "createdAt": "x",
                "updatedAt": "x",
            },
        ]
        body = ical.build_calendar(events).replace("\r\n ", "")
        self.assertIn("RRULE:FREQ=WEEKLY;UNTIL=20270202T235959Z", body)
        self.assertIn("RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270331", body)
        self.assertIn("TRIGGER:-PT60M", body)
        self.assertIn("TRIGGER:-PT360M", body)
        self.assertEqual(body.count("BEGIN:VALARM"), 2)


class FeatureTests(TempDatabaseMixin, unittest.TestCase):
    def setUp(self):
        self.make_temp_db()
        from kleeblatt import ics  # lokal, damit der Import oben schlank bleibt
        self.ics = ics
        now = "2026-12-30T10:00:00Z"
        self.conn.execute(
            "INSERT INTO members (name, color, ntfy_topic, created_at) VALUES ('Anna', 'coral', 'anna-thema', ?)",
            (now,),
        )
        self.conn.execute(
            "INSERT INTO members (name, color, created_at) VALUES ('Ben', 'sage', ?)",
            (now,),
        )
        self.conn.commit()
        self.anna = 1
        self.ben = 2

    def call(self, method, path, body=None, query=None):
        return family.handle_api(
            self.conn, method, path, query or {}, lambda: body if body is not None else {}
        )

    def insert_event(self, title, start="2027-01-10", end=None, start_time="10:00", end_time="11:00", reminder=30, all_day=0, extra=None):
        end = end or start
        if all_day:
            start_time = end_time = None
        cur = self.conn.execute(
            "INSERT INTO events (title, description, location, all_day, start_date, end_date, "
            "start_time, end_time, reminder_minutes, recurrence, created_at, updated_at) "
            "VALUES (?, '', '', ?, ?, ?, ?, ?, ?, '', 'x', 'x')",
            (title, all_day, start, end, start_time, end_time, reminder),
        )
        self.conn.commit()
        return cur.lastrowid

    def test_sync_version_trigger(self):
        before = db.get_sync_version(self.conn)
        self.call("POST", "/api/notes", {"text": "Hallo Pinnwand", "authorId": self.anna, "targetId": self.ben})
        after_note = db.get_sync_version(self.conn)
        self.assertGreater(after_note, before)
        self.call("POST", "/api/tasks", {"title": "Aufräumen", "dueDate": "2026-12-30"})
        self.assertGreater(db.get_sync_version(self.conn), after_note)
        list_id = self.call("GET", "/api/shopping")[1]["lists"][0]["id"]
        before_item = db.get_sync_version(self.conn)
        self.call("POST", "/api/shopping/items", {"listId": list_id, "name": "Milch"})
        self.assertGreater(db.get_sync_version(self.conn), before_item)

    def test_notes_pinnwand_and_today(self):
        status, data = self.call("POST", "/api/notes", {"text": "Turnzeug einpacken", "authorId": self.anna, "targetId": self.ben})
        self.assertEqual(status, 201)
        note = data["notes"][0]
        self.assertEqual(note["authorName"], "Anna")
        self.assertEqual(note["targetName"], "Ben")
        self.assertIsNone(note["seenAt"])
        status, data = self.call("PUT", "/api/notes/{}".format(note["id"]), {"seen": True})
        self.assertEqual(status, 200)
        self.assertTrue(data["notes"][0]["seenAt"])
        # Offline-Nachzügler: ältere ungelesene Nachricht bleibt sichtbar.
        self.conn.execute("UPDATE notes SET created_at = '2026-12-01T08:00:00Z' WHERE id = ?", (note["id"],))
        self.conn.commit()
        self.assertEqual(len(self.call("GET", "/api/notes")[1]["notes"]), 1)
        status, data = self.call("PUT", "/api/notes/{}".format(note["id"]), {"done": True})
        self.assertEqual(data["notes"], [])
        self.call("POST", "/api/notes", {"text": "Müll rausstellen"})
        today = family.build_today(self.conn, date.today().isoformat(), [])
        self.assertEqual([entry["text"] for entry in today["notes"]], ["Müll rausstellen"])
        self.assertIn("reminders", today)

    def test_reminders_catchup_retry_member_topics_and_actions(self):
        event_id = self.insert_event("Turnen", start="2027-01-10", start_time="10:00", end_time="11:00", reminder=30)
        self.conn.execute("INSERT INTO event_members (event_id, member_id) VALUES (?, ?)", (event_id, self.anna))
        self.conn.commit()
        settings = {"url": "https://ntfy.sh", "topic": "familie-test", "token": ""}
        calls = []
        original_send = notify.send_ntfy

        def fake_send(url, topic, token, title, message):
            calls.append((topic, title))

        notify.send_ntfy = fake_send
        try:
            # Tablet war seit dem Vortag aus: Erinnerung wird nachgetragen.
            notify.meta_set(self.conn, "last_check", "2027-01-09T20:00:00")
            sent = notify.run_due(self.conn, datetime(2027, 1, 10, 12, 0), settings)
            self.assertEqual(sent, ["event:{}:2027-01-10:10:00".format(event_id)])
            self.assertEqual(calls, [("familie-test", "Turnen"), ("anna-thema", "Turnen")])
            meta = notify.meta_get(self.conn, "last_ok")
            self.assertEqual(meta, "2027-01-10T12:00:00")
            self.assertEqual(notify.meta_get(self.conn, "last_error"), "")
            # Auch nach dem Versand bleibt die Erinnerung in Heute erledigbar.
            visible = notify.visible_reminders(self.conn, datetime(2027, 1, 10, 12, 0))
            self.assertEqual([item["title"] for item in visible], ["Turnen"])
        finally:
            notify.send_ntfy = original_send

        # Fehlgeschlagener Versand bleibt offen und wird beim nächsten Lauf erneut versucht.
        task_id = self.call("POST", "/api/tasks", {"title": "Müll raus", "dueDate": "2027-01-11", "reminderTime": "09:00", "category": "trash"})[1]["id"]
        notify.meta_set(self.conn, "last_check", "2027-01-11T08:00:00")
        original_send = notify.send_ntfy

        def failing(*args, **kwargs):
            raise notify.NotifyError("nicht erreichbar")

        notify.send_ntfy = failing
        try:
            self.assertEqual(notify.run_due(self.conn, datetime(2027, 1, 11, 9, 5), settings), [])
            self.assertIn("nicht erreichbar", notify.meta_get(self.conn, "last_error"))
            self.assertEqual(notify.meta_get(self.conn, "last_check"), "2027-01-11T08:00:00")
        finally:
            notify.send_ntfy = original_send
        calls = []
        notify.send_ntfy = fake_send
        try:
            sent = notify.run_due(self.conn, datetime(2027, 1, 11, 9, 6), settings)
            self.assertEqual(sent, ["task:{}:2027-01-11".format(task_id)])
            self.assertEqual(notify.meta_get(self.conn, "last_error"), "")
        finally:
            notify.send_ntfy = original_send

        # Snooze, Erledigt und Wiederöffnen.
        notify.meta_set(self.conn, "last_check", "2027-01-11T08:00:00")
        self.insert_event("Arzt", start="2027-01-12", start_time="10:00", end_time="11:00", reminder=30)
        key = "event:2:2027-01-12:10:00"
        def visible_keys(at):
            return [item["key"] for item in notify.visible_reminders(self.conn, at)]

        self.assertIn(key, visible_keys(datetime(2027, 1, 12, 9, 35)))
        real_datetime = family.datetime

        class FrozenDateTime(real_datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is not None:
                    return real_datetime.now(tz)
                return cls(2027, 1, 12, 9, 35)

        family.datetime = FrozenDateTime
        try:
            self.call("POST", "/api/reminders/actions", {"key": key, "action": "snooze", "minutes": 10})
        finally:
            family.datetime = real_datetime
        self.assertNotIn(key, visible_keys(datetime(2027, 1, 12, 9, 39)))
        self.assertIn(key, visible_keys(datetime(2027, 1, 12, 9, 46)))
        self.call("POST", "/api/reminders/actions", {"key": key, "action": "done"})
        self.assertNotIn(key, visible_keys(datetime(2027, 1, 12, 9, 46)))
        self.call("POST", "/api/reminders/actions", {"key": key, "action": "reopen"})
        self.assertIn(key, visible_keys(datetime(2027, 1, 12, 9, 46)))
        with self.assertRaises(family.ApiError):
            self.call("POST", "/api/reminders/actions", {"key": "kaputt", "action": "done"})

        status, data = self.call("PUT", "/api/reminders", {
            "url": "https://ntfy.sh", "topic": "familie-test",
            "memberTopics": [{"memberId": self.anna, "topic": "anna-neu"}, {"memberId": self.ben, "topic": ""}],
        })
        self.assertEqual(status, 200)
        topics = {entry["id"]: entry["topic"] for entry in data["memberTopics"]}
        self.assertEqual(topics[self.anna], "anna-neu")
        self.assertEqual(topics[self.ben], "")
        with self.assertRaises(family.ApiError):
            self.call("PUT", "/api/reminders", {
                "url": "https://ntfy.sh", "topic": "familie-test",
                "memberTopics": [{"memberId": self.anna, "topic": "kein thema!"}],
            })
        with self.assertRaises(family.ApiError):
            self.call("PUT", "/api/reminders", {
                "url": "https://ntfy.sh", "topic": "familie-test",
                "memberTopics": [{"memberId": 999, "topic": "gueltig"}],
            })

    def test_reminder_partial_topic_failure_retries_only_missing_topic(self):
        event_id = self.insert_event("Turnen", start="2027-01-10", start_time="10:00", end_time="11:00", reminder=30)
        self.conn.execute("INSERT INTO event_members (event_id, member_id) VALUES (?, ?)", (event_id, self.anna))
        self.conn.commit()
        settings = {"url": "https://ntfy.sh", "topic": "familie-test", "token": ""}
        notify.meta_set(self.conn, "last_check", "2027-01-09T20:00:00")
        calls = []
        original_send = notify.send_ntfy

        def partial_send(url, topic, token, title, message):
            calls.append(topic)
            if topic == "anna-thema":
                raise notify.NotifyError("anna nicht erreichbar")

        notify.send_ntfy = partial_send
        try:
            self.assertEqual(notify.run_due(self.conn, datetime(2027, 1, 10, 12, 0), settings), [])
            self.assertEqual(calls, ["familie-test", "anna-thema"])
            self.assertIn("anna nicht erreichbar", notify.meta_get(self.conn, "last_error"))
            self.assertEqual(notify.meta_get(self.conn, "last_check"), "2027-01-09T20:00:00")
            self.assertEqual(len(notify.visible_reminders(self.conn, datetime(2027, 1, 10, 12, 0))), 1)
        finally:
            notify.send_ntfy = original_send
        calls = []
        notify.send_ntfy = lambda url, topic, token, title, message: calls.append(topic)
        try:
            sent = notify.run_due(self.conn, datetime(2027, 1, 10, 12, 1), settings)
            self.assertEqual(sent, ["event:{}:2027-01-10:10:00".format(event_id)])
            # Nur das fehlgeschlagene Personen-Thema wird nachgeholt.
            self.assertEqual(calls, ["anna-thema"])
            self.assertEqual(notify.meta_get(self.conn, "last_error"), "")
        finally:
            notify.send_ntfy = original_send
        # Erledigt und Wiederöffnen wirken auch nach dem Versand.
        key = "event:{}:2027-01-10:10:00".format(event_id)
        self.call("POST", "/api/reminders/actions", {"key": key, "action": "done"})
        self.assertEqual(notify.visible_reminders(self.conn, datetime(2027, 1, 10, 12, 5)), [])
        self.call("POST", "/api/reminders/actions", {"key": key, "action": "reopen"})
        self.assertEqual(len(notify.visible_reminders(self.conn, datetime(2027, 1, 10, 12, 5))), 1)

    def test_ical_import_dedupe_and_subscriptions(self):
        sample = "\r\n".join([
            "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT",
            "UID:verein-spiel-1", "DTSTART;TZID=Europe/Berlin:20270110T100000",
            "DTEND;TZID=Europe/Berlin:20270110T120000", "SUMMARY:Spiel\\, Heim",
            "LOCATION:Sporthalle", "RRULE:FREQ=WEEKLY;COUNT=3",
            "BEGIN:VALARM", "TRIGGER:-PT30M", "ACTION:DISPLAY", "DESCRIPTION:Erinnerung", "END:VALARM",
            "END:VEVENT", "BEGIN:VEVENT", "UID:ferien-1", "DTSTART;VALUE=DATE:20270115",
            "DTEND;VALUE=DATE:20270116", "SUMMARY:Ferientag", "END:VEVENT", "END:VCALENDAR",
        ])
        parsed = self.ics.parse_ics(sample)
        self.assertEqual(len(parsed), 2)
        self.assertEqual(parsed[0]["title"], "Spiel, Heim")
        self.assertEqual(parsed[0]["startDate"], "2027-01-10")
        self.assertEqual(parsed[0]["startTime"], "10:00")
        self.assertEqual(parsed[0]["reminderMinutes"], 30)
        self.assertEqual(parsed[0]["recurrence"], "weekly")
        self.assertEqual(parsed[0]["recurrenceUntil"], "2027-01-24")
        self.assertTrue(parsed[1]["allDay"])
        self.assertEqual(parsed[1]["startDate"], "2027-01-15")
        self.assertEqual(parsed[1]["endDate"], "2027-01-15")
        until_ics = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:until-1\r\n"
            "DTSTART;VALUE=DATE:20270110\r\nDTEND;VALUE=DATE:20270111\r\n"
            "RRULE:FREQ=DAILY;UNTIL=20270124T235959Z\r\nSUMMARY:Serie\r\n"
            "END:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        self.assertEqual(self.ics.parse_ics(until_ics)[0]["recurrenceUntil"], "2027-01-24")

        first_import = web._import_events(self.conn, parsed)
        self.assertEqual((first_import["imported"], first_import["updated"], first_import["skipped"]), (2, 0, 0))
        second_import = web._import_events(self.conn, parsed)
        self.assertEqual((second_import["imported"], second_import["updated"], second_import["skipped"]), (0, 0, 2))
        parsed[0]["title"] = "Spiel, Heim (neu)"
        third_import = web._import_events(self.conn, parsed)
        self.assertEqual((third_import["imported"], third_import["updated"], third_import["skipped"]), (0, 1, 1))
        rows = self.conn.execute("SELECT title, external_uid FROM events ORDER BY id").fetchall()
        self.assertEqual(rows[0]["external_uid"], "import:verein-spiel-1")
        self.assertEqual(rows[0]["title"], "Spiel, Heim (neu)")
        events = web._list_events(self.conn, "2027-01-10", "2027-01-16")
        self.assertTrue(any(event["title"] == "Spiel, Heim (neu)" and event["readOnly"] is False for event in events))

        # Abo mit externen Terminen: nur lesend beimischen, nie exportieren.
        cur = self.conn.execute(
            "INSERT INTO calendar_subscriptions (name, url, created_at) VALUES ('Verein', 'https://example.org/kalender.ics', 'x')"
        )
        sub_id = cur.lastrowid
        external = self.ics.parse_ics(sample.replace("verein-spiel-1", "extern-1").replace("Spiel\\, Heim", "Auswärtsspiel"))
        original_fetch = self.ics.fetch_ics
        self.ics.fetch_ics = lambda url: external
        try:
            self.assertEqual(self.ics.refresh_subscription(self.conn, sub_id), 2)
        finally:
            self.ics.fetch_ics = original_fetch
        events = web._list_events(self.conn, "2027-01-10", "2027-01-16")
        ext = [event for event in events if event["readOnly"]]
        self.assertEqual(len(ext), 2)
        self.assertTrue(all(event["id"] < 0 and event["source"] == "Verein" for event in ext))
        export_events, _ = web._all_events_with_members(self.conn)
        self.assertTrue(all(not event["readOnly"] for event in export_events))
        exported = ical.build_calendar(export_events)
        self.assertIn("Heim (neu)", exported)
        self.assertNotIn("Auswärtsspiel", exported)
        # Auch ohne eigene Termine erscheinen externe Termine.
        self.conn.execute("DELETE FROM events")
        self.conn.commit()
        only_external = web._list_events(self.conn, "2027-01-10", "2027-01-16")
        self.assertEqual(len(only_external), 2)
        self.assertTrue(all(event["readOnly"] for event in only_external))
        # Fehler beim Abruf werden gespeichert und alte Termine bleiben erhalten.
        def broken(url):
            raise self.ics.IcsError("nicht erreichbar")
        self.ics.fetch_ics = broken
        try:
            self.assertEqual(self.ics.refresh_subscription(self.conn, sub_id), 0)
        finally:
            self.ics.fetch_ics = original_fetch
        self.assertEqual(len(web._list_events(self.conn, "2027-01-10", "2027-01-16")), 2)
        self.assertIn("nicht erreichbar", web._subscriptions_payload(self.conn)["subscriptions"][0]["lastError"])

    def test_suggestions_and_to_shopping(self):
        soon = (date.today() + timedelta(days=2)).isoformat()
        status, data = self.call("POST", "/api/recipes", {
            "title": "Pfannkuchen",
            "servings": "4",
            "ingredients": [
                {"name": "Mehl", "quantity": "500", "unit": "g"},
                {"name": "Eier", "quantity": "2", "unit": ""},
                {"name": "Milch", "quantity": "200", "unit": "ml"},
                {"name": "Zucker", "quantity": "50", "unit": "g"},
            ],
        })
        self.assertEqual(status, 201)
        recipe_id = data["recipe"]["id"]
        self.call("POST", "/api/pantry", {"name": "Mehl", "quantity": "1", "unit": "kg"})
        self.call("POST", "/api/pantry", {"name": "Eier", "quantity": "6", "expiresOn": soon})
        self.call("POST", "/api/pantry", {"name": "Milch", "quantity": "1", "unit": "l"})
        status, data = self.call("GET", "/api/kitchen/suggestions")
        self.assertEqual(status, 200)
        self.assertEqual(data["pantryCount"], 3)
        self.assertEqual(data["expiringCount"], 1)
        suggestion = data["suggestions"][0]
        self.assertEqual(suggestion["recipeId"], recipe_id)
        self.assertFalse(suggestion["canCook"])
        self.assertEqual([item["name"] for item in suggestion["missing"]], ["Zucker"])
        self.assertEqual([item["name"] for item in suggestion["expiring"]], ["Eier"])
        self.assertEqual(suggestion["haveCount"], 3)
        self.assertEqual(suggestion["totalCount"], 4)
        self.assertEqual(suggestion["matchPercent"], 75)
        list_id = self.call("GET", "/api/shopping")[1]["lists"][0]["id"]
        status, data = self.call("POST", "/api/kitchen/suggestions/{}/to-shopping".format(recipe_id), {"listId": list_id})
        self.assertEqual(status, 200)
        self.assertEqual(data["added"], 1)
        items = self.call("GET", "/api/shopping")[1]["items"]
        self.assertEqual([item["name"] for item in items], ["Zucker"])
        # Zweiter Aufruf legt nichts doppelt an.
        status, data = self.call("POST", "/api/kitchen/suggestions/{}/to-shopping".format(recipe_id), {"listId": list_id})
        self.assertEqual(data["added"], 0)
        self.assertEqual(data["alreadyListed"], 1)
        items = self.call("GET", "/api/shopping")[1]["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["quantity"], "50 g")

    def test_week_and_global_search(self):
        self.call("POST", "/api/plan", {"date": "2027-01-04", "slot": "Abend", "title": "Nudeln"})
        self.call("POST", "/api/pickups", {"weekday": 0, "time": "15:30", "child": "Ben", "person": "Oma"})
        self.call("POST", "/api/tasks", {"title": "Alte Aufgabe", "dueDate": "2027-01-02"})
        self.call("POST", "/api/tasks", {"title": "Wochenaufgabe", "dueDate": "2027-01-06", "memberId": self.anna})
        ext_event = {"id": -1, "title": "Verein", "startDate": "2027-01-05", "endDate": "2027-01-05", "readOnly": True, "source": "Verein"}
        week = family.build_week(self.conn, "2027-01-04", "2027-01-10", [ext_event])
        self.assertEqual(len(week["days"]), 7)
        self.assertEqual(week["days"][0]["plan"][0]["title"], "Nudeln")
        self.assertEqual(week["days"][0]["pickups"][0]["person"], "Oma")
        self.assertEqual([task["title"] for task in week["tasks"]], ["Alte Aufgabe", "Wochenaufgabe"])
        self.assertEqual(week["events"][0]["readOnly"], True)

        event_id = self.insert_event("Zahnarzt Termin", start="2027-01-10")
        self.conn.execute("INSERT INTO event_members (event_id, member_id) VALUES (?, ?)", (event_id, self.anna))
        self.conn.commit()
        self.call("POST", "/api/tasks", {"title": "Zahnarzt anrufen", "dueDate": "2027-01-05", "memberId": self.ben})
        self.call("POST", "/api/notes", {"text": "Zahnarzt Karte mitnehmen"})
        self.call("POST", "/api/contacts", {"name": "Zahnarzt Dr. Müller", "phone": "0170"})
        list_id = self.call("GET", "/api/shopping")[1]["lists"][0]["id"]
        self.call("POST", "/api/shopping/items", {"listId": list_id, "name": "Zahnarzt Rezept"})
        status, data = self.call("GET", "/api/search", query={"q": ["zahnarzt"]})
        self.assertEqual(status, 200)
        scopes = {group["key"] for group in data["groups"]}
        self.assertTrue({"events", "tasks", "shopping", "family", "notes"}.issubset(scopes))
        events_group = [group for group in data["groups"] if group["key"] == "events"][0]
        self.assertTrue(events_group["items"][0]["event"])
        self.assertEqual(events_group["items"][0]["date"], "2027-01-10")
        status, data = self.call("GET", "/api/search", query={"q": ["zahnarzt"], "scope": ["tasks"]})
        self.assertEqual([group["key"] for group in data["groups"]], ["tasks"])
        self.assertEqual(data["total"], 1)
        status, data = self.call("GET", "/api/search", query={"q": ["zahnarzt"], "memberId": [str(self.anna)]})
        task_hits = [item for group in data["groups"] if group["key"] == "tasks" for item in group["items"]]
        self.assertEqual(task_hits, [])
        event_hits = [item for group in data["groups"] if group["key"] == "events" for item in group["items"]]
        self.assertEqual([item["title"] for item in event_hits], ["Zahnarzt Termin"])
        status, data = self.call("GET", "/api/search", query={"q": ["zahnarzt"], "memberId": [str(self.ben)]})
        task_hits = [item for group in data["groups"] if group["key"] == "tasks" for item in group["items"]]
        self.assertEqual([item["title"] for item in task_hits], ["Zahnarzt anrufen"])
        self.assertEqual(self.call("GET", "/api/search", query={"q": [""]})[1]["total"], 0)
        with self.assertRaises(family.ApiError):
            self.call("GET", "/api/search", query={"q": ["x"], "scope": ["kaputt"]})
        with self.assertRaises(family.ApiError):
            self.call("GET", "/api/search", query={"q": ["x"], "memberId": ["999"]})


class FeatureHttpTests(unittest.TestCase):
    ICS_BODY = (
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:extern-training-1\r\n"
        "DTSTART;VALUE=DATE:20270112\r\nDTEND;VALUE=DATE:20270113\r\n"
        "SUMMARY:Vereinstraining Extern\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
    )

    @classmethod
    def setUpClass(cls):
        cls.ics_payload = cls.ICS_BODY.encode("utf-8")
        payload_holder = cls

        class IcsHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                payload = payload_holder.ics_payload
                self.send_response(200)
                self.send_header("Content-Type", "text/calendar; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args):
                pass

        cls.ics_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), IcsHandler)
        cls.ics_thread = threading.Thread(target=cls.ics_server.serve_forever, daemon=True)
        cls.ics_thread.start()
        cls.ics_url = "http://127.0.0.1:{}/kalender.ics".format(cls.ics_server.server_address[1])

        cls.tmp = tempfile.TemporaryDirectory()
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        cls.port = sock.getsockname()[1]
        sock.close()
        env = os.environ.copy()
        env["KLEEBLATT_DATA_DIR"] = cls.tmp.name
        env["HOST"] = "127.0.0.1"
        env["PORT"] = str(cls.port)
        env["PYTHONUNBUFFERED"] = "1"
        cls.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")],
            cwd=str(ROOT),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        cls.base = "http://127.0.0.1:{}".format(cls.port)
        deadline = time.time() + 8
        ready = False
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(cls.base + "/api/health", timeout=1) as response:
                    if response.status == 200:
                        ready = True
                        break
            except Exception:  # noqa: BLE001
                time.sleep(0.1)
        if not ready:
            cls.proc.terminate()
            raise RuntimeError("Testserver ist nicht gestartet")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        cls.ics_server.shutdown()
        cls.ics_server.server_close()
        cls.tmp.cleanup()

    def test_new_http_routes(self):
        client = ApiClient(self.base)
        status, _, data = client.json("POST", "/api/setup", {
            "familyName": "Familie HTTP",
            "state": "BY",
            "password": "geheim123",
            "members": [{"name": "Anna"}, {"name": "Ben"}],
        })
        self.assertEqual(status, 200, data)
        token = data["app"]["calendarToken"]
        anna = data["app"]["members"][0]["id"]

        # Live-Abgleich: Zähler steigt bei Änderungen.
        status, _, sync1 = client.json("GET", "/api/sync")
        self.assertEqual(status, 200)
        self.assertIsInstance(sync1["version"], int)
        status, _, note_data = client.json("POST", "/api/notes", {"text": "HTTP Pinnwand", "authorId": anna})
        self.assertEqual(status, 201, note_data)
        note = note_data["notes"][0]
        self.assertEqual(note["text"], "HTTP Pinnwand")
        status, _, sync2 = client.json("GET", "/api/sync")
        self.assertGreater(sync2["version"], sync1["version"])
        today_iso = date.today().isoformat()
        status, _, today = client.json("GET", "/api/today?date=" + today_iso)
        self.assertEqual(status, 200)
        self.assertEqual(today["notes"][0]["text"], "HTTP Pinnwand")
        self.assertIn("reminders", today)
        status, _, seen = client.json("PUT", "/api/notes/{}".format(note["id"]), {"seen": True})
        self.assertEqual(status, 200)
        self.assertTrue(seen["notes"][0]["seenAt"])
        status, _, done = client.json("PUT", "/api/notes/{}".format(note["id"]), {"done": True})
        self.assertEqual(done["notes"], [])

        # Wochenansicht und Suche über HTTP.
        status, _, week = client.json("GET", "/api/week?start=2027-01-04")
        self.assertEqual(status, 200)
        self.assertEqual(len(week["days"]), 7)
        self.assertEqual(week["start"], "2027-01-04")

        # iCal-Import mit Dedupe.
        ics_text = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:schule-1\r\n"
            "DTSTART;VALUE=DATE:20270111\r\nDTEND;VALUE=DATE:20270112\r\n"
            "SUMMARY:Schulferien Import\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        status, _, imported = client.json("POST", "/api/calendar/import", {"content": ics_text})
        self.assertEqual(status, 200, imported)
        self.assertEqual(imported["imported"], 1)
        status, _, again = client.json("POST", "/api/calendar/import", {"content": ics_text})
        self.assertEqual(again["skipped"], 1)
        self.assertEqual(client.json("POST", "/api/calendar/import", {"content": ""})[0], 400)
        self.assertEqual(client.json("POST", "/api/calendar/import", {"content": "kein kalender"})[0], 400)

        # Externes Abo anlegen, Termine erscheinen nur lesend, nicht im Export.
        status, _, subs = client.json("POST", "/api/calendar/subscriptions", {"name": "Verein", "url": self.ics_url})
        self.assertEqual(status, 201, subs)
        self.assertEqual(len(subs["subscriptions"]), 1)
        self.assertEqual(subs["subscriptions"][0]["eventCount"], 1)
        self.assertEqual(subs["subscriptions"][0]["lastError"], "")
        self.assertEqual(client.json("POST", "/api/calendar/subscriptions", {"name": "Doppelt", "url": self.ics_url})[0], 409)
        status, _, events = client.json("GET", "/api/events?start=2027-01-10&end=2027-01-16")
        self.assertEqual(status, 200)
        titles = {event["title"]: event for event in events["events"]}
        self.assertIn("Schulferien Import", titles)
        self.assertIn("Vereinstraining Extern", titles)
        self.assertEqual(titles["Vereinstraining Extern"]["readOnly"], True)
        self.assertEqual(titles["Vereinstraining Extern"]["source"], "Verein")
        self.assertLess(titles["Vereinstraining Extern"]["id"], 0)
        status, _, raw = client.request("GET", "/calendar/{}.ics".format(token))
        self.assertEqual(status, 200)
        export_text = raw.decode("utf-8")
        self.assertIn("Schulferien Import", export_text)
        self.assertNotIn("Vereinstraining Extern", export_text)
        status, _, search = client.json("GET", "/api/search?q=Training&scope=events")
        self.assertEqual(status, 200)
        self.assertEqual(search["total"], 1)
        self.assertTrue(search["groups"][0]["items"][0]["readOnly"])

        sub_id = subs["subscriptions"][0]["id"]
        status, _, refreshed = client.json("POST", "/api/calendar/subscriptions/{}/refresh".format(sub_id), {})
        self.assertEqual(status, 200, refreshed)
        # Fehler beim Abruf: Abo bleibt mit Fehlermeldung erhalten.
        self.__class__.ics_payload = b"kaputt"
        status, _, _ = client.json("POST", "/api/calendar/subscriptions/{}/refresh".format(sub_id), {})
        self.assertEqual(status, 502)
        status, _, listed = client.json("GET", "/api/calendar/subscriptions")
        self.assertEqual(status, 200)
        self.assertEqual(listed["subscriptions"][0]["eventCount"], 1)
        status, _, deleted = client.json("DELETE", "/api/calendar/subscriptions/{}".format(sub_id))
        self.assertEqual(status, 200, deleted)
        self.assertEqual(deleted["subscriptions"], [])
        status, _, events_after = client.json("GET", "/api/events?start=2027-01-10&end=2027-01-16")
        self.assertEqual([event["title"] for event in events_after["events"]], ["Schulferien Import"])


if __name__ == "__main__":
    unittest.main()
