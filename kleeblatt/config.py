"""Gemeinsame Konstanten für Kleeblatt."""

APP_NAME = "Kleeblatt"
VERSION = "1.1.0"

STATES = {
    "BW": "Baden-Württemberg",
    "BY": "Bayern",
    "BE": "Berlin",
    "BB": "Brandenburg",
    "HB": "Bremen",
    "HH": "Hamburg",
    "HE": "Hessen",
    "MV": "Mecklenburg-Vorpommern",
    "NI": "Niedersachsen",
    "NW": "Nordrhein-Westfalen",
    "RP": "Rheinland-Pfalz",
    "SL": "Saarland",
    "SN": "Sachsen",
    "ST": "Sachsen-Anhalt",
    "SH": "Schleswig-Holstein",
    "TH": "Thüringen",
}

# Farbnamen entsprechen den CSS-Klassen im Frontend (c-<name>).
MEMBER_COLORS = ["coral", "sage", "honey", "sky", "plum", "rose", "teal", "slate"]

COLOR_LABELS = {
    "coral": "Koralle",
    "sage": "Salbei",
    "honey": "Honig",
    "sky": "Himmelblau",
    "plum": "Pflaume",
    "rose": "Rosé",
    "teal": "Petrol",
    "slate": "Schiefer",
}

MAX_MEMBERS = 16
MIN_PASSWORD_LENGTH = 6
