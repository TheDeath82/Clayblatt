"""Tests für Kleeblatt (nur Standardbibliothek, ohne externe Dienste)."""

import http.cookiejar
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from kleeblatt import backup, db, holidays, ical, security, web  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
