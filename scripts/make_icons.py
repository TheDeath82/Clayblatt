#!/usr/bin/env python3
"""Erzeugt die Kleeblatt-App-Icons ohne externe Bildbibliotheken."""

import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "static" / "icons"

DEFAULT_THEME = "hellblau"
THEMES = {
    "hellblau": {
        "main": (173, 216, 230),
        "accent": (242, 239, 182),
        "light": (231, 249, 255),
        "dark": (66, 83, 88),
    },
    "salmon": {
        "main": (255, 160, 122),
        "accent": (116, 117, 242),
        "light": (255, 219, 204),
        "dark": (97, 61, 47),
    },
    "rose": {
        "main": (255, 182, 193),
        "accent": (173, 204, 242),
        "light": (255, 227, 231),
        "dark": (97, 70, 74),
    },
}
TRANSPARENT = (0, 0, 0, 0)

LEAF_ANGLES = (45.0, 135.0, 225.0, 315.0)
LEAF_SCALE = 1.08
TRI_HALF = 11.0 * LEAF_SCALE
TRI_LEN = 14.0 * LEAF_SCALE
LOBE_S = 16.2 * LEAF_SCALE
LOBE_T = 5.8 * LEAF_SCALE
LOBE_R = 7.0 * LEAF_SCALE
MAX_S = LOBE_S + LOBE_R
CENTER_Y = -1.0

STEM = [(0.0, 2.0), (0.0, 10.5), (0.8, 17.5), (2.8, 22.6), (7.0, 27.0)]


def _lerp(a, b, t):
    return a + (b - a) * t


def _mix(a, b, t):
    return tuple(int(round(_lerp(a[i], b[i], t))) for i in range(3))


def _dist_segment(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    length2 = vx * vx + vy * vy
    t = 0.0 if length2 == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / length2))
    dx, dy = px - (ax + vx * t), py - (ay + vy * t)
    return math.sqrt(dx * dx + dy * dy)


def _smooth_curve(points, steps=6):
    """Weiche Kurve durch die Stützpunkte (Catmull-Rom, grob angenähert)."""
    pts = [points[0]] + list(points) + [points[-1]]
    result = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        for step in range(steps):
            t = step / float(steps)
            t2, t3 = t * t, t * t * t
            x = 0.5 * (
                2 * p1[0]
                + (-p0[0] + p2[0]) * t
                + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
            )
            y = 0.5 * (
                2 * p1[1]
                + (-p0[1] + p2[1]) * t
                + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
            )
            result.append((x, y))
    result.append(points[-1])
    return result


STEM_CURVE = _smooth_curve(STEM, steps=8)


def _rounded_tile_alpha(x, y, radius):
    """Alpha (0..1) einer abgerundeten Kachel in Einheiten von -32..32."""
    half = 32.0
    qx = abs(x) - (half - radius)
    qy = abs(y) - (half - radius)
    outside = math.sqrt(max(qx, 0.0) ** 2 + max(qy, 0.0) ** 2)
    inside = min(max(qx, qy), 0.0)
    dist = outside + inside - radius
    # 1 Pixel in 64er-Einheiten ist ca. 0.125; direkt harte Kante, Antialiasing
    # kommt aus dem Herunterrechnen.
    return 1.0 if dist <= 0 else 0.0


def _in_leaf(x, y, angle):
    px, py = x, y - CENTER_Y
    rad = math.radians(angle)
    dx, dy = math.sin(rad), -math.cos(rad)
    s = px * dx + py * dy
    if s < 0 or s > MAX_S:
        return False
    t = px * math.cos(rad) + py * math.sin(rad)
    at = abs(t)
    # Herzspitze am Zentrum, breiter werdend bis TRI_LEN.
    if s <= TRI_LEN and at <= TRI_HALF * (s / TRI_LEN):
        return True
    for side in (-LOBE_T, LOBE_T):
        ds = s - LOBE_S
        dt_ = t - side
        if ds * ds + dt_ * dt_ <= LOBE_R * LOBE_R:
            return True
    return False


def _stem_distance(x, y):
    best = 1e9
    for i in range(len(STEM_CURVE) - 1):
        ax, ay = STEM_CURVE[i]
        bx, by = STEM_CURVE[i + 1]
        d = _dist_segment(x, y, ax, ay, bx, by)
        if d < best:
            best = d
    return best


def _sample(x, y, rounded, full_bleed=False, theme=None):
    """Farbe (r,g,b,a) an der Stelle x,y in 64er-Einheiten."""
    palette = THEMES[theme or DEFAULT_THEME]
    if full_bleed:
        alpha_bg = 1.0
    elif rounded:
        alpha_bg = _rounded_tile_alpha(x, y, 14.5)
    else:
        alpha_bg = 1.0
    if alpha_bg <= 0.0:
        return TRANSPARENT

    # Dezenter Lichtverlauf in der Kachel.
    light = math.exp(-(((x + 13.0) / 27.0) ** 2 + ((y + 18.0) / 25.0) ** 2))
    dark = palette["dark"]
    lit = _mix(dark, palette["main"], 0.28)
    bg = tuple(
        int(round(_lerp(dark[i], lit[i], 0.75 * light))) for i in range(3)
    )

    # Stängel (liegt unter den Blättern).
    if _stem_distance(x, y) <= 2.05:
        return palette["accent"] + (255,)

    # Kleeblatt in der Hauptfarbe, oben links heller.
    leaf = _mix(palette["main"], palette["light"], 0.75 * light)
    for angle in LEAF_ANGLES:
        if _in_leaf(x, y, angle):
            return leaf + (255,)

    # Punkt in der Mitte.
    if (x * x + (y - CENTER_Y) ** 2) <= 4.3 * 4.3:
        return palette["accent"] + (255,)

    return bg + (255,)


def _quantize_channel(value):
    """Rundet auf 5 Bit je Farbkanal (Abweichung höchstens 4 von 255)."""
    return min(255, ((value + 4) // 8) * 8)


def _render(size, rounded=True, full_bleed=False, scale=1.0, ss=3, theme=DEFAULT_THEME):
    """Rendert ein RGBA-Bild mit Supersampling und skaliertem Motiv."""
    big = size * ss
    pixels = bytearray(big * big * 4)
    unit = 64.0 / float(big)
    for iy in range(big):
        y = (iy + 0.5) * unit - 32.0
        row = iy * big * 4
        for ix in range(big):
            x = (ix + 0.5) * unit - 32.0
            r, g, b, a = _sample(x / scale, y / scale, rounded, full_bleed, theme)
            idx = row + ix * 4
            pixels[idx] = r
            pixels[idx + 1] = g
            pixels[idx + 2] = b
            pixels[idx + 3] = a

    # Box-Filter zum Herunterrechnen.
    out = bytearray(size * size * 4)
    area = float(ss * ss)
    for y in range(size):
        for x in range(size):
            sr = sg = sb = sa = 0
            for dy in range(ss):
                base = ((y * ss + dy) * big + x * ss) * 4
                for dx in range(ss):
                    p = base + dx * 4
                    alpha = pixels[p + 3]
                    sr += pixels[p] * alpha
                    sg += pixels[p + 1] * alpha
                    sb += pixels[p + 2] * alpha
                    sa += alpha
            idx = (y * size + x) * 4
            if sa == 0:
                out[idx : idx + 4] = b"\x00\x00\x00\x00"
            else:
                out[idx] = _quantize_channel(int(round(sr / sa)))
                out[idx + 1] = _quantize_channel(int(round(sg / sa)))
                out[idx + 2] = _quantize_channel(int(round(sb / sa)))
                out[idx + 3] = int(round(sa / area))
    return out


def _write_png(path, size, rgba):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    raw = bytearray()
    for y in range(size):
        raw.append(0)
        raw.extend(rgba[y * size * 4 : (y + 1) * size * 4])
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def main():
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    # Standard-Icon (Hellblau): abgerundete Kachel, transparente Ecken.
    _write_png(ICON_DIR / "icon-512.png", 512, _render(512, rounded=True, ss=2))
    _write_png(ICON_DIR / "icon-192.png", 192, _render(192, rounded=True, ss=3))
    # Maskable: vollflächig, Motiv etwas kleiner (Safe Zone).
    _write_png(
        ICON_DIR / "icon-maskable-512.png",
        512,
        _render(512, rounded=False, full_bleed=True, scale=0.78, ss=2),
    )
    # Apple: vollflächig, iOS rundet selbst.
    _write_png(
        ICON_DIR / "apple-touch-icon.png",
        180,
        _render(180, rounded=False, full_bleed=True, scale=0.88, ss=4),
    )
    # Farbvarianten für die Auswahl in den Einstellungen.
    for name in ("salmon", "rose"):
        _write_png(
            ICON_DIR / "icon-192-{}.png".format(name),
            192,
            _render(192, rounded=True, ss=3, theme=name),
        )
    print("Icons geschrieben nach", ICON_DIR)


if __name__ == "__main__":
    main()
