# Kleeblatt – Familienmanager zum Selbsthosten

**Mehr als ein Familienkalender: Alles, was eure Familie koordiniert – auf eurem eigenen Gerät.**
Der rote Faden: ein Ort für Termine, Listen, Aufgaben und Betreuung, ohne Cloud-Konto
und ohne fremde Daten.

Kleeblatt läuft komplett auf eurem eigenen Gerät – am
besten in **Termux auf einem Android-Tablet ab Android 7**. Euer Samsung Galaxy Tab 2
P5100 mit Android 7.1.2 ist dafür gut geeignet. Das Tablet kann als
Küchen-Wandkalender dienen, eure Handys und iPads greifen im WLAN oder über eine
HTTPS-Adresse darauf zu.

- **Web-Oberfläche und installierbare Web-App (PWA):** Termine eintragen, ändern und
  löschen – auf dem Tablet, auf Android-Handys, iPhones und iPads. Für die
  App-Installation auf Handys und Zugriff von unterwegs gibt es einen fertigen,
  kostenlosen HTTPS-Tunnel über zrok (Abschnitt 7).
- **Feiertage und Schulferien für alle 16 Bundesländer:** werden pro Jahr automatisch
  geladen, zwischengespeichert und im Monatskalender farbig angezeigt.
- **Kalender-Abos (iCal):** euren Familienkalender zusätzlich in Apple Kalender,
  Google Kalender & Co. abonnieren – wahlweise mit oder ohne Ferien und Feiertage.
  Umgekehrt lassen sich `.ics`-Dateien importieren und fremde Kalender als
  schreibgeschütztes Abo einbinden.
- **Termine mit Wiederholung und Erinnerung:** täglich, wöchentlich, alle 2 Wochen,
  monatlich oder jährlich (mit optionalem Serienende); Erinnerungen per ntfy,
  zuverlässig mit Nachholen verpasster Erinnerungen und eigenen Themen pro Person.
- **Live-Abgleich:** Änderungen auf einem Gerät erscheinen innerhalb weniger
  Sekunden auf allen anderen Geräten.
- **Pinnwand, Wochenansicht und Suche:** kurze Nachrichten für die Familie,
  sieben Tage auf einen Blick (Termine, Essen, Abholung, Aufgaben) und eine
  globale Suche über alle Bereiche.
- **Einkauf:** mehrere Listen, Lieblingsmärkte mit Sortierung nach Markt, Menge,
  Notiz, Dringend-Markierung, Preisnotiz pro Artikel, wiederkehrende Artikel,
  „Zuletzt gekauft“-Vorschläge, Barcode-Suche über Open Food Facts und Offline-Abhaken.
- **Aufgaben & Müllabfuhr:** Aufgaben und Abholtage mit Person, Fälligkeit,
  Wiederholung und Erinnerung; Wochenstatistik „Diese Woche erledigt“.
- **Küche:** Wochenplan, Rezepte mit Link (z. B. chefkoch.de oder
  monsieur-cuisine.com) und Zutatenliste, Zutaten mit einem Klick auf die
  Einkaufsliste, Vorrat mit Haltbarkeit und Hinweis auf bald Ablaufendes;
  **Was kochen?** schlägt Gerichte aus dem Vorrat vor und listet fehlende Zutaten.
- **Familie:** Kontakte mit Notfall-Markierung und Anruf-/E-Mail-Link, Abholplan
  nach Wochentagen, Pinnwand und Erinnerungen per ntfy (auch selbst gehostet).
- **Automatische Datensicherung:** jeden Tag eine Sicherung auf dem Tablet, 7 Tages-
  und 4 Wochenstände, zusätzlich eine Kopie im gemeinsamen Speicher; Herunterladen
  und Wiederherstellen direkt in den Einstellungen.
- **Wandmodus für die Küchenwand:** große Uhr, „Heute“ und „Morgen“ auf einen Blick,
  darunter Aufgaben & Müll, Einkauf und Abholung von heute; nachts gedimmt, Wechsel
  auf den neuen Tag um Mitternacht.
- **Drei Farbschemata und eigene Farbe:** Hellblau (Standard), Salmon und Rose
  sowie eine eigene Hauptfarbe – pro Gerät in den Einstellungen wählbar, auch im
  Wandmodus.
- **Offline:** die zuletzt geladenen Monate und Familienbereiche bleiben ohne
  Verbindung sichtbar; Termine und Aufgaben lassen sich offline anlegen, ändern,
  abhaken und löschen, auf der Einkaufsliste abhaken. Die Änderungen werden später
  automatisch übertragen.
- **Komfort beim Eintragen:** Hinweis bei zeitlichen Überschneidungen, Vorschläge für
  zuletzt genutzte Uhrzeiten und Personen, „Kopieren“ für wiederkehrende Abläufe.
- **Eigene Daten:** SQLite-Datei auf eurem Gerät, Familienpasswort statt Cloud-Konto,
  keine externen Python-Pakete, kein Build-Schritt.

---

## Schnellstart für das Tablet (Android 7.1.2)

1. **Termux installieren:** Termux 0.118.3 für 32-Bit-ARM auf dem Tablet
   installieren (Datei `termux-app_v0.118.3+github-debug_armeabi-v7a.apk` aus dem
   offiziellen Termux-Release). Details stehen in Abschnitt 1.
2. **Termux öffnen** und nacheinander eingeben:

   ```sh
   pkg update
   pkg upgrade -y
   pkg install -y git python
   ```

3. **Kleeblatt von GitHub holen:**

   ```sh
   git clone https://github.com/TheDeath82/Clayblatt.git ~/kleeblatt
   ```

   Das Repository ist öffentlich. Ein GitHub-Konto oder Passwort ist nicht nötig.
4. **Kleeblatt starten:**

   ```sh
   cd ~/kleeblatt
   python server.py
   ```

5. **Browser öffnen:** Auf dem Tablet `http://127.0.0.1:8080` aufrufen und den
   Einrichtungsassistenten ausfüllen. Die ausführlichen Erklärungen und Befehle
   stehen in Abschnitt 2.

---

## 1. Was ihr braucht

- Ein Android-Tablet mit **Android 7 oder neuer**, WLAN und Ladekabel. Euer Samsung
  Galaxy Tab 2 P5100 mit Android 7.1.2 passt.
- **Termux** vom offiziellen Release des Termux-Projekts. Für das P5100
  (32-Bit-ARM) ist das die Datei `termux-app_v0.118.3+github-debug_armeabi-v7a.apk`.
  Wichtig: **nicht** die Play-Store-Version nehmen.
- Optional: **Termux:Boot** für den Autostart, ebenfalls vom offiziellen Release des
  Termux-Projekts: die Datei `termux-boot-app_v0.8.1+github.debug.apk`.
- **Git** und **Python 3.8 oder neuer** (werden in Termux per `pkg install`
  installiert). Weitere Pakete braucht Kleeblatt nicht.
- Für die App-Installation auf Handys und Zugriff von unterwegs: ein kostenloses
  zrok-Konto (Abschnitt 7). Das Paket `zrok2` installiert das Einrichtungsskript
  in Termux automatisch mit.

> Immer alle Termux-Apps aus derselben Quelle installieren (GitHub **oder** F-Droid).
> Gemischte Quellen lassen sich wegen unterschiedlicher Signaturen nicht installieren.

---

## 2. Installation in Termux – Schritt für Schritt

### Termux installieren

1. Auf dem Tablet die Termux-APK für 32-Bit-ARM
   (`termux-app_v0.118.3+github-debug_armeabi-v7a.apk`) aus dem offiziellen
   Termux-Release herunterladen. Sie passt für das Samsung P5100 mit Android 7.1.2.
2. Die APK antippen und die Installation bestätigen. Android fragt beim ersten Mal
   nach der Erlaubnis, Apps aus dieser Quelle zu installieren – hier zustimmen.
3. War schon eine Termux-App aus einer anderen Quelle installiert, diese vorher
   entfernen. Sonst lässt sich die neue APK nicht installieren.

### Git und Python installieren

Termux öffnen und diese drei Befehle nacheinander eingeben (jeweils mit Enter
bestätigen):

```sh
pkg update
pkg upgrade -y
pkg install -y git python
```

- `pkg update` und `pkg upgrade -y` bringen die Paketliste auf den neuesten Stand.
  Das kann beim ersten Mal einige Minuten dauern. Fragt Termux nach einer
  Einstellung, einfach mit Enter die vorgeschlagene Antwort nehmen.
- `pkg install -y git python` installiert Git (für den Download von GitHub) und
  Python (für Kleeblatt).

### Kleeblatt von GitHub holen

```sh
git clone https://github.com/TheDeath82/Clayblatt.git ~/kleeblatt
```

Das Repository `Clayblatt` ist öffentlich. Ein GitHub-Konto, Passwort oder Token
ist nicht nötig. Der Befehl legt den Projektordner direkt in eurem Termux-Home als
`~/kleeblatt` an. Wichtig: nicht auf die geteilte SD-Karte legen, sondern in `~`.

### Server starten

```sh
cd ~/kleeblatt
python server.py
```

In Termux erscheint zum Beispiel:

```text
Auf diesem Gerät:  http://127.0.0.1:8080
Im WLAN:           http://192.168.1.50:8080
```

### Im Browser öffnen

1. Auf dem Tablet einen Browser öffnen und `http://127.0.0.1:8080` aufrufen.
   Ist der eingebaute Browser zu alt, nehmt Firefox 143 für Android (32-Bit-ARM) aus
   dem Mozilla-Archiv (Ordner `fenix-143.0.4-android-armeabi-v7a`).
2. Der Einrichtungsassistent führt durch die ersten Schritte: Familienname,
   Bundesland, Familienpasswort und die ersten Personen.
3. Auf Handys und iPads im gleichen WLAN die WLAN-Adresse öffnen, z. B.
   `http://192.168.1.50:8080`. Für die App-Installation auf Handys und Zugriff
   von unterwegs richtet ihr zusätzlich HTTPS ein (Abschnitt 7).

**Wichtig:** Das Termux-Fenster muss geöffnet bleiben und der Server laufen. Der
Bildschirm darf dabei ausgeschaltet sein, wenn Android die App nicht beendet
(siehe Autostart und Akku-Optimierung in Abschnitt 3).

### Kleeblatt später aktualisieren

Neue Fassungen holt ihr mit Git. Vorher den Server beenden (im Termux-Fenster
`Strg + C`, bei Autostart mit `bash scripts/https.sh stop`):

```sh
cd ~/kleeblatt
git pull --ff-only
python server.py
```

Eure Termine und Einstellungen liegen in `data/`. Dieser Ordner ist aus dem Git
ausgeschlossen und bleibt beim Aktualisieren erhalten. Bei eingerichtetem HTTPS
startet ihr danach mit `bash scripts/https.sh start` neu (siehe Abschnitt 10).

---

## 3. Für die Küchenwand: Dauerbetrieb und Autostart

### Tablet wach halten

- In Termux `termux-wake-lock` ausführen (hält die CPU wach).
- In den Android-Einstellungen für **Termux** und **Termux:Boot** die
  Akku-Optimierung ausschalten.
- In den Android-Entwickleroptionen „Aktiv bleiben“ aktivieren, während das Tablet
  am Ladegerät hängt – oder die Bildschirm-Zeitschaltung auf „Nie“ stellen.
- Im Kalender oben rechts auf das **Vollbild-Symbol** tippen. Damit verschwindet
  die Browserleiste.

### Autostart nach dem Einschalten

1. **Termux:Boot** aus derselben Quelle wie Termux installieren (Datei-Hinweis in
   Abschnitt 1) und die App **einmal öffnen**.
2. Im Projektordner ausführen:

   ```sh
   cd ~/kleeblatt
   sh scripts/termux-boot.sh
   ```

   Das Skript legt `~/.termux/boot/kleeblatt` an. Bei jedem Start des Tablets
   werden dann `termux-wake-lock` gesetzt und Server und – falls eingerichtet –
   der HTTPS-Tunnel gestartet (`scripts/https.sh start`). Protokoll:
   `~/kleeblatt.log`; Server- und Tunnel-Protokoll liegen in `data/`.
   Habt ihr den Autostart schon vor der HTTPS-Einrichtung eingerichtet, führt
   `sh scripts/termux-boot.sh` danach noch einmal aus.

### Wandmodus für die Küchenwand

Oben rechts auf das **Bildschirm-Symbol** (neben dem Vollbild-Symbol) tippen.
Kleeblatt zeigt dann eine ruhige Übersicht mit großer Uhr, Datum sowie „Heute“
und „Morgen“ – gut lesbar aus der Entfernung. Darunter stehen drei Spalten mit
**Aufgaben & Müll**, **Einkauf** und **Abholung** für heute (sofern vorhanden).

- **Mitternacht:** Der Wandmodus springt von selbst auf den neuen Tag. Auch im
  normalen Kalender wechselt die Ansicht nach Mitternacht auf „Heute“, wenn dort
  noch der alte Tag ausgewählt war.
- **Nachts gedimmt:** Zwischen 21 und 7 Uhr wechselt die Anzeige in eine dunkle,
  ruhige Nachtansicht.
- **Bedienung:** „Zum Kalender“ oben rechts (oder die Esc-Taste) beendet den
  Wandmodus. Auf Handys und Tablets im Browser wird dabei nach Möglichkeit auch
  das Vollbild eingeschaltet. Die Einstellung bleibt auf dem Gerät gespeichert:
  Nach einem Neustart oder Neuladen öffnet das Tablet direkt wieder den Wandmodus.
- **Aktuell:** Die Termine werden alle 60 Sekunden neu geladen; beim Zurückkehren
  in die App sofort.

### Als App auf dem Tablet installieren

Auf dem Tablet selbst ist `http://127.0.0.1:8080` ein „sicherer Kontext“. Damit
könnt ihr Kleeblatt in Chrome über **Menü → App installieren** bzw. **Zum
Startbildschirm hinzufügen** installieren. Die App startet dann ohne Browserleiste
und nutzt das eigene Kleeblatt-Icon.

### Feste WLAN-Adresse

Damit sich die Adresse des Tablets nicht ändert, im Router eine feste IP bzw. eine
DHCP-Reservierung für das Tablet eintragen (z. B. `192.168.1.50`). Die aktuelle
Adresse steht beim Start in Termux oder im Kalender unter **Einstellungen → App &
Kalender** bei den Abo-Links (dort ggf. `127.0.0.1` durch die WLAN-Adresse ersetzen).

---

## 4. Termine, Personen und Einstellungen

- **Monat wählen:** Pfeile links/rechts neben dem Monatsnamen, „Heute“ oder auf den
  Monatsnamen tippen und Monat sowie Jahr direkt auswählen.
- **Tag auswählen:** auf eine Tageszelle tippen. Rechts (auf Handys darunter)
  erscheint die Tageskarte mit allen Terminen, Ferien und Feiertagen.
- **Termin eintragen:** „Termin eintragen“ oben rechts, „Termin hinzufügen“ in der
  Tageskarte oder der runde Plus-Button auf Handys. Titel, ganztägig oder mit
  Uhrzeit, Beginn und Ende, Personen, Ort und Notiz sind möglich. Mehrtägige
  Termine und Termine über Mitternacht (z. B. Silvester) werden unterstützt.
- **Schneller eintragen:** Kleeblatt merkt sich auf jedem Gerät die zuletzt
  genutzten Uhrzeiten und Personen und schlägt sie beim nächsten Termin vor.
  Liegt zur gleichen Zeit schon ein Termin, erscheint ein Hinweis – speichern geht
  trotzdem. Über **Kopieren** im Termin-Dialog wird ein Termin zur Vorlage für einen
  neuen Termin.
- **Termin bearbeiten oder löschen:** auf den Termin tippen. Im Dialog ändern und
  speichern oder unten links löschen.
- **Wiederholung und Erinnerung:** Im Termin-Dialog lässt sich eine Wiederholung
  wählen (täglich, wöchentlich, alle 2 Wochen, monatlich, jährlich) – optional mit
  Serienende. Wiederkehrende Termine erscheinen an jedem passenden Tag; bearbeitet
  oder gelöscht wird die ganze Serie. Für Erinnerungen wählt ihr „Am Vortag um
  18:00“, „Am Vortag um 09:00“ oder „Keine“ (Einrichtung unter Familie →
  Erinnerungen). Der iCal-Export enthält Wiederholung und Erinnerung (RRULE und
  VALARM), sodass auch abonnierende Kalender-Apps daran erinnern.
- **Personen:** Jede Person hat eine Farbe. Termine werden in der Farbe der ersten
  zugeordneten Person eingefärbt. Personen lassen sich unter **Einstellungen →
  Personen** hinzufügen, umbenennen, umfärben und entfernen. Beim Entfernen bleiben
  Termine erhalten und verlieren nur die Zuordnung.
- **Einstellungen:** Familienname und Bundesland ändern, Farbschema wählen,
  Familienpasswort ändern, Gerät abmelden, App-Installation und Kalender-Abos.
- **Farbschema:** Unter **Einstellungen → Aussehen** wählt jedes Gerät sein eigenes
  Farbschema: **Hellblau** (Standard), **Salmon**, **Rose** oder eine **eigene
  Hauptfarbe**. Bei eigener Hauptfarbe berechnet Kleeblatt Hell, Akzent und Dunkel
  automatisch nach HSB-Regeln: Akzent mit Farbton − 137,5° und Helligkeit 95 %,
  Hell mit Sättigung × 0,382 und Helligkeit 100 %, Dunkel mit Helligkeit × 0,382.
  Die Auswahl wird nur auf diesem Gerät gespeichert und gilt auch im Wandmodus.
  Jedes Handy und Tablet kann eine andere Farbe verwenden.
- **Automatisch aktuell:** Kleeblatt gleicht alle 5 Sekunden live ab (Anzeige
  „Live“ oben rechts). Änderungen von Handys erscheinen so fast sofort auf dem
  Küchentablet; zusätzlich wird beim Zurückkehren in den Tab und alle 60 Sekunden
  vollständig nachgeladen. Termine aus abonnierten fremden Kalendern tragen den
  Hinweis „extern“ und sind nur lesbar; importierte `.ics`-Termine werden normale,
  bearbeitbare Termine.

---

## 5. Familienbereiche: Heute, Woche, Einkauf, Aufgaben, Küche, Familie und Suche

Unter dem Kalender liegen in der Navigation die weiteren Bereiche. Jeder Bereich
lädt nur, wenn er geöffnet wird; die zuletzt geladenen Daten werden auf dem Gerät
gespeichert, damit sie ohne Verbindung sichtbar bleiben.

### Heute

Die Startübersicht des Tages: **Pinnwand** (kurze Nachrichten mit „Gesehen“,
„Erledigt“ und Löschen, optional von Person zu Person), fällige **Erinnerungen**
(mit „Später“ und „Erledigt“), Termine, offene Aufgaben, Müllabfuhr, Einkauf,
Abholung und Vorrat, der bald abläuft. Über die Kacheln springt ihr direkt in den
passenden Bereich oder legt einen neuen Termin an.

### Woche

Sieben Tageskarten mit Terminen (auch externen), Essen aus dem Wochenplan,
Abholung und offenen Aufgaben. Aufgaben und Plan-Einträge lassen sich mit einem
Tipp auf den Pfeil um einen Tag verschieben; überfällige Aufgaben stehen oben.
Mit „Vorige“, „Diese Woche“ und „Nächste“ blättert ihr durch die Wochen.

### Suche

Durchsucht Termine, Einkauf, Aufgaben, Rezepte, Vorrat, Kontakte/Abholplan und
Pinnwand auf einmal. Suchbereich und Person lassen sich einschränken; ein Treffer
öffnet direkt den passenden Eintrag bzw. Termin.

### Einkauf

- **Listen:** beliebig viele Listen (z. B. „Einkauf“, „Drogerie“, „Baumarkt“), jede
  mit eigenem Standard-Markt. Die letzte Liste bleibt geschützt.
- **Artikel:** Name, Menge, Notiz, „Dringend“, Markt, **Preisnotiz** (z. B.
  „1,29 €“) und optionale **Wiederholung** (alle 7, 14 oder 30 Tage).
- **Lieblingsmärkte:** unter **Märkte** anlegen und entfernen. Die Reihenfolge dort
  ist die Sortierung der Einkaufsliste („Ohne Markt“ steht am Ende) – so läuft man
  den Markt in einer Runde ab.
- **Zuletzt gekauft:** Kleeblatt merkt sich Name, Markt und Preisnotiz der zuletzt
  eingetragenen Artikel und bietet sie als Vorschläge an.
- **Abhaken:** erledigte Artikel wandern nach „Erledigt“. „Erledigte löschen“ räumt
  sie weg; wiederkehrende Artikel bleiben dabei stehen und tauchen nach Ablauf
  ihres Intervalls automatisch wieder auf.
- **Offline abhaken:** Ohne Verbindung zeigt Kleeblatt den gespeicherten Stand.
  Abhaken funktioniert trotzdem und wird übertragen, sobald die Verbindung zurück
  ist (der Hinweis oben zeigt, wie viele Änderungen warten).
- **Barcode:** „Barcode“ öffnet die Kamera (auf Android/Chrome mit Barcode-Erkennung)
  oder ein Feld zum Eintippen. Die Nummer wird bei **Open Food Facts** nachgeschlagen
  (kostenlos, ohne Konto; nur mit Internet). Name, Marke, Nutri-Score, Allergene und
  Zutaten erscheinen, wenn die Daten dort gepflegt sind; das Ergebnis kommt direkt
  auf die Einkaufsliste oder in den Vorrat. Nichts wird an OFF gesendet außer der
  Barcode-Nummer; Ergebnisse werden 14 Tage lokal zwischengespeichert.

### Aufgaben & Müllabfuhr

- **Aufgaben** mit Person, Fälligkeit, Notiz, Wiederholung (täglich, wöchentlich,
  alle 2 oder 4 Wochen, monatlich, jährlich) und optionaler Erinnerung
  (Uhrzeit, wahlweise „am Vortag“).
- **Müllabfuhr** ist eine eigene Art mit denselben Feldern – z. B. Restmüll alle 2
  Wochen mit Erinnerung am Vortag um 18:00.
- **Abhaken:** Einmalige Aufgaben wandern nach „Erledigt“. Wiederkehrende Aufgaben
  bleiben offen und springen auf das nächste Fälligkeitsdatum. „Diese Woche
  erledigt“ zählt die erledigten Aufgaben je Person.
- **Offline:** Aufgaben und Müllabfuhr lassen sich ohne Verbindung anlegen, ändern,
  abhaken und löschen. Kleeblatt zeigt „wird übertragen“ und schickt die Änderungen
  automatisch, sobald die Verbindung zurück ist.

### Küche

- **Wochenplan:** Montag bis Sonntag mit Mittag, Abend oder Snack – als Rezept
  oder als Freitext (z. B. „Reste“). **Woche einkaufen** setzt alle Zutaten der in
  dieser Woche geplanten Rezepte auf eine Einkaufsliste.
- **Rezepte:** Links von [chefkoch.de](https://www.chefkoch.de/) oder
  [monsieur-cuisine.com](https://www.monsieur-cuisine.com/de/rezepte) eintragen und
  die Zutatenzeilen einfach hineinkopieren. Menge und Einheit am Zeilenanfang
  (z. B. „500 g Mehl“, „2 Eier“) werden erkannt. Die Originalseite wird nur als
  Link geöffnet – Kleeblatt liest keine fremden Seiten aus und braucht dort kein
  Konto. **Zutaten auf die Liste** übernimmt die Zutaten; gleiche Artikel mit
  gleicher Einheit werden zusammengezählt.
- **Vorrat:** Schrank, Kühlschrank, Gefrierschrank oder Obst & Gemüse mit Menge,
  Haltbarkeit und Notiz. Was in den nächsten 7 Tagen abläuft, steht oben und
  erscheint auch bei „Heute“. Erledigte Einkäufe lassen sich mit einem Klick in den
  Vorrat übernehmen, Vorratseinträge wieder auf die Einkaufsliste setzen.
- **Was kochen?:** schlägt Rezepte nach Trefferquote im Vorrat vor, nennt fehlende
  Zutaten und bald ablaufende Lebensmittel. **Fehlende auf die Liste** setzt nur
  das, was noch fehlt und nicht schon auf der Einkaufsliste steht.

### Familie

- **Kontakte:** Name, Rolle, Telefon, E-Mail, Notiz und Markierung als
  **Notfallkontakt**. Telefonnummern und E-Mail-Adressen öffnen direkt die
  Telefon- bzw. Mail-App.
- **Abholplan:** pro Wochentag Uhrzeit, Kind, abholende Person und Notiz. Die
  heutige Abholung erscheint bei „Heute“ und im Wandmodus.
- **Erinnerungen per ntfy:** Server (Standard `https://ntfy.sh`), Thema und optional
  ein Zugangs-Token eintragen. Die kostenlose ntfy-App auf den Handys abonniert
  dasselbe Thema; **Test senden** prüft die Einrichtung. Zusätzlich lässt sich pro
  Person ein eigenes Thema hinterlegen (z. B. für Benachrichtigungen nur auf dem
  eigenen Handy). Verpasste Erinnerungen werden bis zu 24 Stunden nachgetragen;
  ein fehlgeschlagener Versand wird wiederholt. In **Heute** stehen fällige
  Erinnerungen mit „Später“ und „Erledigt“, und ein Fehlerhinweis zeigt, wenn ntfy
  zuletzt nicht erreichbar war. Das Tablet schickt die Erinnerungen (auch an einen
  selbst gehosteten ntfy-Server). Themen bei ntfy.sh sind nicht geheim – am besten
  ein schwer zu erratendes Thema wählen. Die Schritte für die ntfy-App stehen
  unten.

**ntfy-App einrichten (Android und iPhone/iPad):**

Zuerst in Kleeblatt unter **Familie → Erinnerungen** den Server (Standard
`https://ntfy.sh`) und ein Hauptthema eintragen, z. B. `kleeblatt-mueller-x7k2p9`,
und **Speichern** wählen. Das Thema muss lang und schwer zu erraten sein. Jedes
Handy abonniert dieses Hauptthema; optionale Personen-Themen kommen zusätzlich
dazu. **Test senden** prüft nur das Hauptthema.

**Android:**

1. ntfy installieren: aus dem **Google Play Store** (empfohlen, sofortige
   Zustellung über Google) oder von **F-Droid**. App öffnen und Benachrichtigungen
   erlauben.
2. Auf **+** tippen und das Thema genau wie in Kleeblatt eingeben. Für ntfy.sh
   „Use another server“ aus lassen. Bei eigenem Server einschalten und `https://…`
   eintragen. Dann **Subscribe** wählen.
3. Akku-Optimierung für ntfy ausschalten: Einstellungen → Apps → ntfy → Akku →
   **Nicht eingeschränkt**. Bei Samsung und Xiaomi zusätzlich Autostart erlauben.
4. Testen: In Kleeblatt **Test senden**. Alternativ in der App das Thema öffnen →
   **⋮** → **Send test notification**.

**iPhone und iPad:**

1. ntfy aus dem **App Store** installieren (braucht iOS/iPadOS 15 oder neuer). App
   öffnen und Benachrichtigungen erlauben.
2. Auf **+** tippen, das Thema eingeben und abonnieren. Für ntfy.sh ist keine
   weitere Einstellung nötig. Bei eigenem Server die Serveradresse eintragen bzw.
   „Use another server“ einschalten.
3. **Nur bei eigenem ntfy-Server:** Der Server braucht
   `upstream-base-url: "https://ntfy.sh"`. Sonst kommen Nachrichten auf dem iPhone
   erst nach 20–30 Minuten oder noch später an. Mit dem Standard `https://ntfy.sh`
   ist das nicht nötig.
4. Testen: In Kleeblatt **Test senden**. Kommt nichts an, das Thema in der App
   löschen und neu abonnieren sowie Fokus- und Stummmodus prüfen.

**Nicht enthalten:** Dokumente und Notfallmappe (Schulbriefe, Impfpass,
Versicherungen) sowie eine eigene Schule/Kita-Planung wurden bewusst nicht
eingebaut.

---

## 6. Feiertage und Schulferien

Kleeblatt lädt gesetzliche Feiertage und offizielle Schulferien für das in den
Einstellungen gewählte Bundesland automatisch aus der
[OpenHolidays API](https://openholidaysapi.org) (kostenlos, ohne Schlüssel, Daten
unter ODbL). Die Daten werden pro Bundesland und Jahr in der lokalen SQLite-Datenbank
gespeichert:

- **7 Tage frisch:** Innerhalb dieser Zeit kommt alles aus dem lokalen Cache.
- **Danach:** Wird automatisch aktualisiert. Schlägt das fehl (kein Internet), nutzt
  Kleeblatt den letzten gespeicherten Stand und zeigt einen Hinweis.
- **Jedes Jahr:** Beim Wechsel in ein anderes Jahr (Monatsauswahl) werden die Daten
  für dieses Jahr nachgeladen. Ist für ein zukünftiges Jahr noch nichts veröffentlicht,
  bleiben die Ferien-/Feiertagsmarkierungen für dieses Jahr leer, sobald die Quelle
  keine Daten liefert; Termine funktionieren normal weiter.
- **Bundesland wechseln:** Einstellungen → Familie → Bundesland. Die passenden Daten
  werden neu geladen; Termine bleiben erhalten.

In der Monatsansicht haben Feiertage eine rosafarbene, Schulferien eine gelbe
Zellmarkierung. Fehlt das Internet beim ersten Laden, erscheint über dem Kalender
ein Hinweis mit „Erneut versuchen“.

---

## 7. HTTPS für Handys und iPhones – ohne Netzwerk-Wissen

Damit die Familie Kleeblatt auf Android-Handys und iPhones als App installieren
kann, braucht die Seite eine **HTTPS-Adresse** – das ist das kleine Schloss in der
Adressleiste des Browsers. Kleeblatt bringt dafür einen fertigen Weg über den
kostenlosen Dienst **zrok** mit.

### Was passiert da? (in einfachen Worten)

- Euer Tablet steht zu Hause im WLAN. Von außen ist es normalerweise nicht
  erreichbar – und das ist gut so.
- **zrok ist wie ein sicherer Paketbote.** Das Tablet baut von sich aus eine
  verschlüsselte Verbindung zu zrok auf. Wer eure Internetadresse öffnet, kommt
  über zrok beim Tablet an. Ihr müsst dafür **keinen Router umstellen und keinen
  Port öffnen**.
- zrok gibt euch eine feste Adresse wie `https://kleeblatt-ab12.shares.zrok.io`
  und ein gültiges HTTPS-Schloss. Die Adresse bleibt gleich, auch nach einem
  Neustart des Tablets, solange der Name in eurem zrok-Konto reserviert bleibt.
- zrok ist für euch **kostenlos** und braucht **keine Kreditkarte**. Der
  kostenlose Tarif hat laut zrok (Stand 2026) ein Datenlimit von 5 GB pro Tag;
  für einen Familienkalender ist das mehr als genug. Wie bei jedem Internetdienst
  können sich die Bedingungen von zrok später ändern.
- **Wichtig zu wissen:** Eure Kalenderdaten laufen über den zrok-Dienst. Kleeblatt
  bleibt durch das Familienpasswort geschützt; ohne Passwort kommt niemand an die
  Termine. Auch der iCal-Abo-Link ist mit seinem langen Geheim-Token von außen
  erreichbar, sobald ihr HTTPS nutzt.

Ihr braucht dafür nur euer Tablet mit Termux und Kleeblatt, ein kostenloses
zrok-Konto (nur E-Mail-Adresse) und etwa 10 Minuten Zeit.

### Schritt 1: zrok-Konto anlegen und Token holen

1. Auf dem Tablet (oder am Computer) **https://myzrok.io/** öffnen und ein
   kostenloses Konto anlegen. Die E-Mail-Adresse bestätigen und anmelden.
2. In der linken Leiste auf das **zrok-Symbol** tippen. Damit öffnet sich die
   API-Konsole.
3. Auf den grünen Knopf **CLICK HERE TO GET STARTED!** tippen.
4. Im Assistenten unter **Schritt 2** den **Account Token** kopieren. Das ist eine
   kurze Zeichenkette aus Buchstaben und Zahlen, zum Beispiel `7g3K6gVKikWb`.
   Er ist wie ein Passwort für euer zrok-Konto: nicht weitergeben.

Die Oberfläche von zrok ist auf Englisch. Heißen die Knöpfe bei euch etwas anders,
sucht nach „Get Started“, „API Console“ oder „Account Token“.

### Schritt 2: In Termux einrichten

Termux öffnen und eingeben:

```sh
cd ~/kleeblatt
bash scripts/https.sh setup
```

Das Skript erledigt fast alles selbst:

1. Fehlt das Programm `zrok2`, installiert es das Skript einmalig per
   `pkg install -y zrok2`. Klappt das nicht, vorher `pkg update` ausführen und das
   Skript erneut starten.
2. Es fragt nach dem **zrok-Konto-Token**. Token einfügen und Enter drücken. Die
   Eingabe wird dabei nicht angezeigt (wie bei einem Passwort). In Termux fügt ein
   langer Druck auf den Bildschirm das Kopierte ein.
3. Es schlägt einen **Namen** für eure Adresse vor, z. B. `kleeblatt-7k2m`.
   Einfach Enter drücken, um den Vorschlag zu nehmen. Ihr könnt auch einen eigenen
   Namen eingeben (3 bis 63 Zeichen: Kleinbuchstaben, Zahlen, Bindestriche). Der
   Name gilt weltweit nur einmal; ist er schon vergeben, sagt das Skript Bescheid
   und ihr startet die Einrichtung einfach mit einem anderen Namen noch einmal.
4. Das Skript reserviert den Namen in eurem zrok-Konto, speichert Name, zrok-Domain
   und Port in `.https.conf`, startet Kleeblatt und den Tunnel und prüft, ob die
   Adresse von außen erreichbar ist.

Am Ende sieht die Ausgabe zum Beispiel so aus:

```text
Fertig! Eure HTTPS-Adresse:
  https://kleeblatt-7k2m.shares.zrok.io
```

Die Adresse könnt ihr jederzeit wieder anzeigen lassen mit
`bash scripts/https.sh status` oder `bash scripts/https.sh url`.

### Schritt 3: Auf dem Handy oder iPhone öffnen

1. Die HTTPS-Adresse in **Chrome** (Android) oder **Safari** (iPhone/iPad) öffnen.
   Wichtig: nicht im eingebauten Browser von WhatsApp, Instagram & Co., sonst
   klappt die App-Installation nicht.
2. Beim allerersten Besuch zeigt zrok eine englische Hinweisseite
   („You are about to visit a zrok share …“). Tippt auf **Visit Share**. Das ist
   der Missbrauchsschutz von zrok und kein Fehler. Beim nächsten Öffnen erscheint
   die Seite normalerweise nicht mehr; falls doch, einfach wieder auf **Visit Share**
   tippen.
3. Es erscheint Kleeblatt. Meldet euch mit dem **Familienpasswort** an.

### Schritt 4: Als App installieren

Jedes Handy und jedes iPad macht das einmal. Die Adresse und das Familienpasswort
bleiben gleich.

**Android (Chrome):**

1. Kleeblatt über die HTTPS-Adresse öffnen und anmelden.
2. Auf das Menü **⋮** tippen → **App installieren** (oder **Zum Startbildschirm
   hinzufügen**). Alternativ könnt ihr in Kleeblatt unter **Einstellungen → App &
   Kalender** auf **App installieren** tippen.
3. Bestätigen. Das Kleeblatt-Icon erscheint auf dem Startbildschirm.

**iPhone und iPad (nur Safari):**

1. Die HTTPS-Adresse in **Safari** öffnen (nicht in Chrome oder einer anderen App).
2. Auf das **Teilen-Symbol** tippen (Quadrat mit Pfeil nach oben).
3. **Zum Home-Bildschirm** wählen, „Öffnen als Web-App“ eingeschaltet lassen und
   **Hinzufügen** tippen.
4. Kleeblatt über das neue Icon öffnen und gegebenenfalls einmal mit dem
   Familienpasswort anmelden.

Auf dem Tablet selbst könnt ihr Kleeblatt weiter über `http://127.0.0.1:8080`
installieren oder ebenfalls die HTTPS-Adresse verwenden.

### Schritt 5: Nach einem Neustart automatisch starten

1. **Termux:Boot** aus derselben Quelle wie Termux installieren (Datei-Hinweis in
   Abschnitt 1) und die App **einmal öffnen**.
2. In Termux ausführen:

   ```sh
   cd ~/kleeblatt
   sh scripts/termux-boot.sh
   ```

   Habt ihr den Autostart schon vorher eingerichtet, führt den Befehl noch einmal
   aus, damit der Tunnel mitgestartet wird.
3. In den Android-Einstellungen für **Termux** und **Termux:Boot** die
   Akku-Optimierung ausschalten. Das Tablet sollte am Ladegerät hängen.

Ab jetzt startet `scripts/https.sh start` beim Hochfahren Kleeblatt und den
zrok-Tunnel. Der Tunnel startet sich auch selbst neu, wenn er einmal beendet wird
oder die Internetverbindung kurz weg ist.

### Schritt 6: Prüfen, pausieren, Logs ansehen

```sh
bash scripts/https.sh status   # Läuft der Server? Läuft der Tunnel? Ist die Adresse erreichbar?
bash scripts/https.sh url      # Nur die HTTPS-Adresse anzeigen
bash scripts/https.sh stop     # Tunnel und den vom Skript gestarteten Server beenden
bash scripts/https.sh start    # Beides wieder starten
```

- **Protokolle:** `data/kleeblatt-server.log` (Kleeblatt), `data/kleeblatt-tunnel.log`
  (zrok) und `~/kleeblatt.log` (Autostart).
- **Tablet aus oder offline?** Dann ist die HTTPS-Adresse nicht erreichbar. Im
  Heim-WLAN funktioniert Kleeblatt trotzdem, solange das Tablet an ist.
- **Adresse gleich lassen:** Der Name ist in eurem zrok-Konto reserviert. Wenn ihr
  den Namen löscht oder ändert, funktionieren bereits installierte Apps nicht mehr
  und müssen mit der neuen Adresse neu installiert werden.
- **zrok-Hinweisseite kommt wieder?** Auf **Visit Share** tippen. Kleeblatt umgeht
  die Seite für die App normalerweise automatisch.

### Gut zu wissen

- Der Tunnel öffnet **nur Kleeblatt**: `zrok2` leitet ausschließlich an
  `127.0.0.1:8080` auf dem Tablet weiter. Andere Dienste oder Geräte in eurem
  Heimnetz werden nicht freigegeben.
- Der zrok-Konto-Token wird **nicht** in `.https.conf` oder im Projekt gespeichert.
  Er liegt nur in `~/.zrok2` auf dem Tablet. `.https.conf` enthält nur Name,
  zrok-Domain und Port und ist wie `data/` aus dem Git ausgeschlossen.
- Das Familienpasswort schützt die Seite. Wählt ein starkes Passwort (länger als
  die 6 Mindestzeichen) und gebt es nur in der Familie weiter.
- Wer den iCal-Abo-Link hat, kann den Kalender lesen. Erneuert die Abo-Links unter
  **Einstellungen → App & Kalender**, falls der Link einmal abhandenkommt.

---

## 8. Handys, Tablets und die „App“

Es gibt eine gemeinsame Oberfläche für alles:

- **Im Web:** einfach die Adresse im Browser öffnen (WLAN oder HTTPS).
- **Als App:** Kleeblatt als PWA auf den Startbildschirm legen. Da ist die Bedienung
  identisch, es gibt ein eigenes Icon und (unter HTTPS bzw. auf `127.0.0.1`) einen
  Offline-Rahmen.

**Android (Chrome):** Menü `⋮` → **App installieren** (oder „Zum Startbildschirm
hinzufügen“). Auf dem Tablet mit `http://127.0.0.1:8080` funktioniert das direkt;
auf Handys braucht ihr dafür die HTTPS-Adresse aus Abschnitt 7.
**iPhone/iPad (Safari):** Teilen-Symbol → **Zum Home-Bildschirm** → „Öffnen als
Web-App“ (bei iOS 26 standardmäßig an).

### Ohne Verbindung (Offline)

Kleeblatt merkt sich auf jedem Gerät die zuletzt geladenen Monate (bis zu 8), die
nächsten Termine und die zuletzt geöffneten Familienbereiche (Heute, Woche,
Einkauf, Aufgaben, Küche, Familie). Ist das Tablet oder Handy gerade nicht
erreichbar (kein WLAN, Flugmodus, Tunnel weg), zeigt die App den gespeicherten
Stand mit dem Hinweis „Offline“: Monate durchblättern und alles ansehen
funktioniert weiter. **Offline schreiben:** Termine lassen sich anlegen, ändern und
löschen, Aufgaben und Müllabfuhr anlegen, ändern, abhaken und löschen, und auf der
Einkaufsliste Artikel abhaken. Die Änderungen warten auf dem Gerät und werden
übertragen, sobald die Verbindung zurück ist; Termine aus fremden Kalendern,
Pinnwand-Nachrichten und die Einstellungen brauchen eine Verbindung. Sobald die
Verbindung zurück ist, aktualisiert sich die Anzeige von selbst. Beim Abmelden oder
wenn die Anmeldung abläuft, wird die Offline-Kopie auf dem Gerät gelöscht. Die
Offline-Daten liegen nur im Browser des jeweiligen Geräts.

### WLAN oder HTTPS?

- **Im Heim-WLAN** (`http://192.168.1.50:8080`): praktisch für alle, die zu Hause
  sind. Die Webseite funktioniert dort normal, Termine eintragen klappt in beide
  Richtungen. Die echte App-Installation auf Android-Handys und iPhones braucht
  aber HTTPS (Ausnahme: das Tablet selbst mit `127.0.0.1`). Außerdem ist Kleeblatt
  so nur zu Hause erreichbar.
- **Über eure HTTPS-Adresse** (Abschnitt 7): Damit klappt die App-Installation auf
  Android-Handys und iPhones, und Kleeblatt ist überall erreichbar, solange das
  Tablet an und online ist. Auch die iCal-Abos für Google Kalender funktionieren
  dann.

Chrome (Android) bietet die echte App-Installation und den Service Worker für
Offline-Nutzung nur auf **HTTPS-Adressen** oder auf `localhost`/`127.0.0.1` an.
Öffnet deshalb **niemals den unverschlüsselten Port direkt ins Internet**;
`scripts/https.sh` baut die Verbindung verschlüsselt vom Tablet aus auf.

In der App weist euch **Einstellungen → App & Kalender** auf diesen Punkt hin.
Auf einer HTTPS-Adresse zeigt die App beim Installieren außerdem einen Hinweis
zur ersten zrok-Seite an.

### Eintragen „über die App“ und native Kalender-Apps

Eintragen, Ändern und Löschen funktioniert in der Web-Oberfläche genauso wie in der
installierten Kleeblatt-App – beides sind dieselbe Anwendung. Zusätzlich könnt ihr
euren Kalender in **nativen Kalender-Apps** abonnieren. Diese Abos sind
**schreibgeschützt**: Was ihr dort eintragt, landet nicht in Kleeblatt. Zum
Eintragen nutzt ihr die Kleeblatt-App/Webseite; Änderungen erscheinen dann im Abo.

---

## 9. Kalender-Abos in Apple Kalender, Google Kalender & Co.

Unter **Einstellungen → App & Kalender** findet ihr zwei Links:

1. `…/calendar/<geheimer-token>.ics` – nur Familientermine
2. `…/calendar/<geheimer-token>.ics?holidays=1` – Familientermine plus Feiertage und
   Schulferien (für das eingestellte Bundesland)

Der Token ist lang und zufällig; wer den Link hat, kann den Kalender lesen. Über
„Abo-Links erneuern“ macht ihr alte Links ungültig (bestehende Abos müssen dann neu
eingerichtet werden).

Am einfachsten öffnet ihr **Einstellungen → App & Kalender** über eure
HTTPS-Adresse aus Abschnitt 7. Dann enthalten die Kopier-Links bereits die
öffentliche HTTPS-Adresse, die auch Google Kalender erreicht.

- **Apple Kalender (iPhone/iPad):** Einstellungen → Kalender → Kalender-Accounts →
  Account hinzufügen → Andere → **Kalenderabo hinzufügen**, URL einfügen. Mit der
  HTTPS-Adresse funktioniert das überall; im Heim-WLAN könnt ihr auch die
  WLAN-Adresse des Tablets verwenden (nicht `127.0.0.1`).
- **Google Kalender:** „Weitere Kalender“ → „Per URL“ funktioniert nur, wenn die
  URL aus dem **Internet** erreichbar ist, weil Google die Datei von seinen eigenen
  Servern abruft. Eine reine `192.168.x.x`-Adresse im Heim-WLAN kann Google nicht
  laden. Mit dem HTTPS-Zugang aus Abschnitt 7 klappt es: Öffnet die Einstellungen
  über die HTTPS-Adresse und kopiert dort den Link mit `https://…shares.zrok.io`.
  Alternativ nutzt ihr eine Kalender-App, die Abos direkt vom Gerät lädt.
- **Andere Kalender-Apps:** Nach „iCal-Abo“, „Kalender per URL“ oder „Internet-Kalender“
  suchen und dort die passende URL eintragen.

**Aktualisierung:** Die Abo-Datei wird bei jedem Abruf frisch erzeugt und enthält
alle Termine. Wann eine Kalender-App neu lädt, entscheidet die App selbst (meist
alle paar Stunden); die Datei bittet um Aktualisierung im 6-Stunden-Takt.

**Fremde Kalender importieren und abonnieren:** In **Einstellungen → App &
Kalender** könnt ihr eine `.ics`-Datei importieren (z. B. Schul- oder
Vereinskalender; höchstens 2 MB). Bereits vorhandene Termine werden anhand ihrer
UID bzw. Inhalte erkannt, nicht doppelt angelegt und bei Änderungen aktualisiert.
Importierte Termine werden normale Kleeblatt-Termine: sie sind bearbeitbar,
erscheinen im Export und können wie eigene Termine erinnert werden.
Zusätzlich lassen sich externe `http(s)://…/kalender.ics`-Adressen als Abo
hinterlegen; Kleeblatt lädt sie regelmäßig (etwa alle 30 Minuten) und zeigt die
Termine schreibgeschützt mit dem Hinweis „extern“ im Kalender, in der Wochenansicht
und in der Suche an. Abonnierte Termine werden nicht in eure eigenen Abo-Links
exportiert und lösen keine eigenen Erinnerungen aus. Schlägt ein Abruf fehl,
bleiben die zuletzt geladenen Termine erhalten und der Fehler steht beim Abo.

---

## 10. Datensicherung, Passwort vergessen, Update

Alle Daten liegen in `data/familycal.db` (SQLite) im Projektordner – Termine,
Einkaufslisten, Märkte, Aufgaben, Müllabfuhr, Rezepte, Wochenplan, Vorrat, Kontakte,
Abholplan und Einstellungen. Eine Sicherung umfasst deshalb immer alles.

### Automatische Datensicherung

Kleeblatt sichert die Datenbank jede Nacht automatisch (spätestens 5 Minuten nach
Mitternacht, solange der Server läuft) in den Ordner `data/backups/`:

- **Täglich:** die letzten 7 Tage (`daily-JJJJ-MM-TT.db`)
- **Wöchentlich:** die letzten 4 Wochen (`weekly-JJJJ-Www.db`)
- **Vor Wiederherstellungen:** die letzten 3 Sicherungen (`pre-restore-….db`)

Unter **Einstellungen → Sicherung** seht ihr alle Sicherungen und könnt **Jetzt
sichern** tippen, eine Sicherung **Herunterladen** oder eine frühere wiederherstellen.
Beim Wiederherstellen legt Kleeblatt zuerst eine Sicherung des aktuellen Stands an,
setzt den Kalender dann auf die gewählte Sicherung zurück und meldet andere Geräte
ab. Termine, die nach der gewählten Sicherung eingetragen wurden, gehen verloren.

Zusätzlich kopiert Kleeblatt die neueste Tagessicherung in den gemeinsamen Speicher
des Tablets (`~/storage/shared/Kleeblatt-Backups/kleeblatt-backup.db`), sofern der
Speicherzugriff erlaubt ist. Einmalig in Termux ausführen und die Android-Rückfrage
bestätigen:

```sh
termux-setup-storage
```

Danach die nächste Sicherung abwarten oder unter **Einstellungen → Sicherung** auf
**Jetzt sichern** tippen. Von dort lässt sich die Datei bequem auf einen USB-Stick
oder in einen Cloud-Ordner kopieren. **Hinweis:** Sicherungen enthalten eure Termine,
das Familienpasswort nur als Prüfsumme und die geheimen Abo-Links – bitte sicher
aufbewahren und nicht weitergeben.

**Manuelle Sicherung:** Server stoppen (im Vordergrund mit `Strg + C`, sonst mit
`bash scripts/https.sh stop`), dann den Ordner `data/` komplett kopieren (z. B.
auf eine SD-Karte oder per `termux-setup-storage` in den gemeinsamen Speicher).
Danach den Server wieder starten. Alternativ mit installiertem `sqlite`:

```sh
pkg install -y sqlite
sqlite3 data/familycal.db ".backup 'backup-$(date +%F).db'"
```

**Wiederherstellen von Hand:** Server stoppen, `familycal.db` zurück nach `data/`
kopieren, Server starten (bei eingerichtetem HTTPS mit `bash scripts/https.sh start`).
Oder bequem über **Einstellungen → Sicherung → Wiederherstellen**.

**HTTPS-Zugang:** Die HTTPS-Einrichtung steckt nicht in `data/`. In `.https.conf`
stehen nur Name, zrok-Domain und Port; die zrok-Anmeldung liegt in `~/.zrok2` auf dem Tablet.
Nach einem Gerätewechsel oder Neuaufsetzen reicht es, `bash scripts/https.sh setup`
mit demselben Konto-Token und demselben Namen erneut auszuführen.

**Passwort vergessen:** Im Projektordner in Termux:

```sh
python server.py --reset-password
```

Das setzt ein neues Familienpasswort und meldet alle Geräte ab. Termine, Personen
und Einstellungen bleiben erhalten.

**Update über GitHub:** Server stoppen (im Vordergrund mit `Strg + C`, sonst mit
`bash scripts/https.sh stop`), dann in Termux ausführen:

```sh
cd ~/kleeblatt
git pull --ff-only
```

Danach den Server wieder starten: `python server.py` oder bei eingerichtetem HTTPS
`bash scripts/https.sh start`. `data/` und `.https.conf` sind aus dem Git
ausgeschlossen und bleiben erhalten. Es gibt keine Datenbank-Migrationen mit
externen Werkzeugen; neue Tabellen und Spalten (ab 1.3.0 z. B. Pinnwand,
Erinnerungsstatus, Kalender-Abos, Live-Abgleich) werden beim Start automatisch
angelegt. Vor dem Update lohnt sich trotzdem eine Sicherung (Einstellungen →
Sicherung → Jetzt sichern). Die Browser-App lädt ihre Dateien nach dem Neustart
neu (Cache-Version wird automatisch erneuert). Danach `sh scripts/termux-boot.sh`
einmal erneut ausführen, damit der Autostart die aktuelle Fassung nutzt.

**Neu anfangen (alles zurücksetzen):** Server stoppen (`bash scripts/https.sh stop`
oder `Strg + C`), `rm -rf data` ausführen und neu starten. Dann erscheint wieder
der Einrichtungsassistent. Die HTTPS-Adresse bleibt dabei erhalten. Achtung:
`rm -rf data` löscht auch `data/backups/` – wer die Sicherungen behalten will,
kopiert den Ordner `data/backups/` vorher heraus.

**Anderer Port:** `PORT=8090 python server.py` (z. B. wenn 8080 belegt ist).
Mit HTTPS-Tunnel einmalig `PORT=8090 bash scripts/https.sh setup` ausführen; der
Port wird dann in `.https.conf` gespeichert.

---

## 11. Fehlersuche

| Problem | Lösung |
| --- | --- |
| `git: command not found` | In Termux `pkg install -y git` ausführen. |
| `python: command not found` | In Termux `pkg install -y python` ausführen. |
| `git clone` meldet `Repository not found` | Internetverbindung prüfen und die Adresse genau eingeben: `https://github.com/TheDeath82/Clayblatt.git`. Das Repository ist öffentlich; ein GitHub-Konto ist nicht nötig. |
| `Der Server konnte nicht starten: [Errno 98] Address already in use` | Port ist belegt. Anderen Port wählen: `PORT=8090 python server.py`, oder einen alten Kleeblatt-Prozess beenden. |
| Handy erreicht den Kalender nicht | Gleiches WLAN? Router-Einstellung „AP-Isolation“/„Gastnetz“ trennt Geräte? IP des Tablets geändert? In Termux die angezeigte WLAN-Adresse prüfen. |
| Kleeblatt startet nach Neustart nicht | Termux:Boot installiert und einmal geöffnet? `sh scripts/termux-boot.sh` ausgeführt? Akku-Optimierung für Termux und Termux:Boot aus? Protokoll `~/kleeblatt.log` ansehen. |
| Keine Feiertage/Ferien | Beim ersten Laden braucht das Tablet Internet. Hinweis über dem Kalender → „Erneut versuchen“. Bundesland in den Einstellungen prüfen. |
| App-Installation auf dem Handy wird nicht angeboten | HTTPS nötig (Abschnitt 7). Android: Chrome und die `https://…shares.zrok.io`-Adresse verwenden. iPhone/iPad: Safari verwenden. Auf dem Tablet funktioniert `http://127.0.0.1:8080` direkt. |
| `zrok2: command not found` | In Termux `pkg update && pkg install -y zrok2` ausführen und `bash scripts/https.sh setup` erneut starten. |
| `https.sh setup` meldet „Name konnte nicht reserviert werden“ | Der Name ist vielleicht weltweit schon vergeben oder das Tablet hat gerade keine Internetverbindung. Internet prüfen, Skript erneut starten und Enter für einen neuen Vorschlag drücken oder einen anderen Namen eingeben. |
| Beim Öffnen erscheint eine englische zrok-Seite | Auf **Visit Share** tippen. Das ist der Missbrauchsschutz von zrok. Falls die Seite wieder erscheint, einfach erneut tippen. |
| HTTPS-Adresse ist nicht erreichbar | `bash scripts/https.sh status` prüfen. Ist das Tablet an und mit dem Internet verbunden? Läuft der Tunnel nicht: `bash scripts/https.sh start` ausführen. Protokolle: `data/kleeblatt-server.log` und `data/kleeblatt-tunnel.log`. |
| Nach Neustart ist die HTTPS-Adresse weg, im WLAN geht es | `sh scripts/termux-boot.sh` erneut ausführen, damit der Autostart auch den Tunnel startet. Akku-Optimierung für Termux und Termux:Boot ausschalten. |
| Kalender-Abo in Google Kalender bleibt leer | Die Abo-URL muss aus dem Internet erreichbar sein. Einstellungen über die HTTPS-Adresse öffnen und den dort angezeigten Link kopieren (Abschnitt 9). |
| Datumsfeld zeigt `MM/TT/JJJJ` | Das richtet sich nach der Sprache des Browsers/Geräts; bei deutscher Gerätesprache erscheint `TT.MM.JJJJ`. Die gespeicherten Daten sind davon unabhängig. |

---

## 12. Entwicklung und Tests

Quellcode: [github.com/TheDeath82/Clayblatt](https://github.com/TheDeath82/Clayblatt)

```sh
# Server lokal starten (Standard: 0.0.0.0:8080, Daten in ./data)
python3 server.py

# Alle Tests (Standardbibliothek, keine externen Dienste nötig)
python3 -m unittest discover -s tests -v

# Icons neu erzeugen (optional, nur Standardbibliothek)
python3 scripts/make_icons.py
```

Aufbau:

```text
server.py                 Start, Port/Host, --reset-password
kleeblatt/
  config.py               Bundesländer, Farben, Grenzwerte
  db.py                   SQLite-Schema, Migrationen und Verbindungen
  errors.py               Einheitlicher API-Fehler
  security.py             PBKDF2-Passwort-Hashing
  holidays.py             OpenHolidays-Abruf, Cache, Ausfallsicherheit
  backup.py               Automatische Sicherungen, Aufbewahrung, Wiederherstellen
  ical.py                 iCalendar-Export (RFC 5545) mit RRULE und Erinnerung
  ics.py                  iCalendar-Import und externe Kalender-Abos
  recurrence.py           Wiederholungen für Termine und Aufgaben
  family.py               Einkauf, Aufgaben, Küche, Vorrat, Kontakte, Abholplan, Pinnwand, Woche, Suche
  notify.py               ntfy-Erinnerungen, Nachholen, Snooze/Erledigt, Personen-Themen
  web.py                  HTTP-Server, JSON-API, iCal-Feed, statische Dateien
static/
  index.html, theme.js, styles.css, themes.css, app.js   Oberfläche (ohne Framework/Build)
  hub.css, hub.js         Bereiche Heute, Woche, Einkauf, Aufgaben, Küche, Familie, Suche
  sw.js, manifest.webmanifest      PWA-Hülle und App-Manifest
  icons/                           App-Icons
scripts/
  https.sh                HTTPS-Tunnel über zrok einrichten und verwalten
  termux-boot.sh          Autostart für Server und HTTPS-Tunnel einrichten
  make_icons.py           Icons ohne Bildbibliothek erzeugen
tests/
  test_kleeblatt.py       Unit- und API-Tests
data/                     (wird zur Laufzeit angelegt; nicht im Git)
  familycal.db            Alle Daten (Kalender, Einkauf, Aufgaben, Küche, Kontakte …)
  backups/                Automatische Sicherungen (daily-, weekly-, pre-restore-)
```

**API in Kurzform** (alle `/api/*`-Routen außer Health, Auth-Status, Setup und Login
brauchen das Session-Cookie):

| Methode | Pfad | Zweck |
| --- | --- | --- |
| `GET` | `/api/health` | Lebenszeichen |
| `GET` | `/api/auth/status` | Einrichtung/Anmeldung prüfen |
| `POST` | `/api/setup` | Erst-Einrichtung |
| `POST` | `/api/login`, `/api/logout` | An- und Abmelden |
| `GET` | `/api/app` | Einstellungen, Personen, Token |
| `PUT` | `/api/settings` | Familienname/Bundesland |
| `PUT` | `/api/password` | Familienpasswort ändern |
| `GET/POST` | `/api/members` | Personen lesen/anklegen |
| `PUT/DELETE` | `/api/members/<id>` | Person ändern/entfernen |
| `GET/POST` | `/api/events?start=YYYY-MM-DD&end=YYYY-MM-DD` | Termine lesen/anklegen (mit Wiederholung/Erinnerung) |
| `PUT/DELETE` | `/api/events/<id>` | Termin ändern/löschen |
| `GET` | `/api/holidays?year=2026[&state=BY]` | Feiertage und Schulferien |
| `GET` | `/api/today?date=YYYY-MM-DD` | Heute-Übersicht inkl. Pinnwand und fälliger Erinnerungen |
| `GET` | `/api/sync` | Live-Abgleich (Versionszähler) |
| `GET` | `/api/week?start=YYYY-MM-DD` | Wochenansicht (Termine, Essen, Abholung, Aufgaben) |
| `GET` | `/api/search?q=…[&scope=…][&memberId=…]` | Globale Suche |
| `GET/POST/PUT/DELETE` | `/api/notes[/<id>]` | Pinnwand |
| `POST` | `/api/reminders/actions` | Erinnerung später/erledigt/wieder öffnen |
| `POST` | `/api/calendar/import` | `.ics`-Datei importieren |
| `GET/POST/DELETE` | `/api/calendar/subscriptions[/<id>[/refresh]]` | Externe Kalender-Abos |
| `GET` | `/api/shopping` | Listen, Märkte, Artikel, Zuletzt gekauft |
| `POST/PUT/DELETE` | `/api/shopping/lists[/<id>]` | Einkaufslisten |
| `POST/PUT/DELETE` | `/api/shopping/items[/<id>]` | Artikel (Abhaken, Preisnotiz, Markt, Wiederholung) |
| `POST` | `/api/shopping/clear-checked` | Erledigte löschen (wiederkehrende bleiben) |
| `POST/PUT/DELETE` | `/api/stores[/<id>]` | Lieblingsmärkte |
| `GET/POST/PUT/DELETE` | `/api/tasks[/<id>]`, `/api/tasks/<id>/toggle` | Aufgaben und Müllabfuhr |
| `GET` | `/api/kitchen?start=…&end=…` | Rezepte, Wochenplan, Listen |
| `GET` | `/api/kitchen/suggestions` | Kochvorschläge aus dem Vorrat |
| `POST` | `/api/kitchen/suggestions/<id>/to-shopping` | Fehlende Zutaten auf die Einkaufsliste |
| `POST/PUT/DELETE` | `/api/recipes[/<id>]`, `/api/recipes/<id>/to-shopping` | Rezepte und Zutaten auf die Liste |
| `POST/PUT/DELETE` | `/api/plan[/<id>]`, `/api/plan/week-to-shopping` | Wochenplan |
| `GET/POST/PUT/DELETE` | `/api/pantry[/<id>]` | Vorrat |
| `GET` | `/api/family` | Kontakte und Abholplan |
| `POST/PUT/DELETE` | `/api/contacts[/<id>]`, `/api/pickups[/<id>]` | Kontakte und Abholungen |
| `GET/PUT` | `/api/reminders`, `POST /api/reminders/test` | ntfy-Einstellungen (inkl. Personen-Themen, Fehlerstatus) und Testnachricht |
| `GET` | `/api/off/product/<barcode>` | Produktdaten von Open Food Facts (Barcode) |
| `POST` | `/api/calendar-token/regenerate` | Abo-Token erneuern |
| `GET` | `/api/backups` | Sicherungen auflisten |
| `POST` | `/api/backups/run` | Sicherung sofort anlegen |
| `GET` | `/api/backups/<name>` | Sicherung herunterladen |
| `POST` | `/api/backups/restore` | Sicherung wiederherstellen |
| `GET` | `/calendar/<token>.ics[?holidays=1]` | iCal-Abo (Token statt Cookie) |

**Sicherheit:** Familienpasswort mit PBKDF2-HMAC-SHA256 (240.000 Runden, Salt),
HTTP-only-Session-Cookie (30 Tage, `SameSite=Lax`, bei HTTPS auch `Secure`),
Login-Bremse gegen Passwort-Raten pro Besucher-IP (auch hinter zrok), serverseitige
Eingabeprüfung, Content-Security-Policy. Schreibende Anfragen müssen als JSON
kommen; das schützt zusätzlich vor Formular-Angriffen fremder Webseiten. Sicherungen
werden nur an angemeldete Geräte ausgeliefert, vor dem Wiederherstellen geprüft und
mit einer automatischen Vorsicherung abgesichert.
Für Betrieb außerhalb des Heim-WLANs immer HTTPS über einen Reverse Proxy/Tunnel
verwenden. Der mitgelieferte zrok-Tunnel setzt das Session-Cookie `Secure`; der
zrok-Token wird nicht im Projekt gespeichert.

**Datenquellen:** Feiertage und Schulferien von [OpenHolidays API](https://openholidaysapi.org)
(ODbL). Produktdaten auf Wunsch (Barcode) von [Open Food Facts](https://world.openfoodfacts.org)
(ODbL), zwischengespeichert für 14 Tage. Erinnerungen gehen – nur wenn ihr ntfy
unter Familie → Erinnerungen einrichtet – an den dort eingetragenen ntfy-Server
(Standard `ntfy.sh` oder selbst gehostet). Kleeblatt speichert die Ergebnisse lokal
und funktioniert mit dem letzten Cache-Stand auch ohne Internet weiter.
