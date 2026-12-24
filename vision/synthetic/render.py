"""Draws made-up restaurant tables through a pinhole camera, for tests and evaluation only.

Units are metres on the table plane, z up from the table top. Everything is seeded.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from functools import lru_cache

import cv2
import numpy as np

W, H = 960, 540
PPM = 420  # canvas pixels per metre of table top

# Two separate pools: thresholds may be tuned on DEV only, results are reported on HELD_OUT.
STYLES = {
    "dev": {
        "cloth": [("plain", (236, 240, 242)), ("plain", (92, 60, 40)), ("wood", (70, 110, 165)), ("check", (70, 70, 190)), ("wood", (40, 62, 95))],
        "plate": [(246, 247, 248), (225, 232, 236), (120, 105, 80)],
        "napkin": [(240, 240, 240), (60, 50, 140), (150, 120, 60)],
    },
    "held_out": {
        "cloth": [("plain", (214, 226, 236)), ("plain", (60, 74, 58)), ("wood", (96, 142, 190)), ("stripe", (165, 120, 80)), ("marble", (205, 208, 210)), ("wood", (34, 44, 66))],
        "plate": [(238, 240, 246), (200, 206, 206), (70, 66, 64), (190, 170, 140)],
        "napkin": [(228, 232, 240), (70, 120, 60), (90, 90, 95), (90, 150, 215)],
    },
}
SIZES = {2: (0.70, 0.70), 4: (0.90, 0.90), 6: (1.70, 0.85)}


@dataclass(frozen=True)
class Item:
    kind: str
    x: float
    y: float
    rot: float = 0.0
    size: float = 0.13
    color: tuple = (240, 240, 240)
    seed: int = 0
    level: float = 0.0  # drink left in a glass, food left on a plate


@dataclass
class Table:
    name: str
    seats: int
    shape: str  # round, square, long
    x: float
    y: float
    rot: float
    cloth: tuple
    plate: tuple
    napkin: tuple
    seed: int
    set_items: list[Item] = field(default_factory=list)

    @property
    def size(self):
        return SIZES[self.seats]

    def seats_at(self):
        """Seat positions on the table plane, with the way each guest faces."""
        w, d = self.size
        if self.seats == 2:
            local = [(-w / 2, 0), (w / 2, 0)]
        elif self.seats == 4:
            local = [(-w / 2, 0), (w / 2, 0), (0, -d / 2), (0, d / 2)]
        else:
            local = [(sx * w / 3, sy * d / 2) for sy in (-1, 1) for sx in (-1, 0, 1)]
        return [np.array(p, float) for p in local]

    def to_world(self, pts):
        c, s = np.cos(self.rot), np.sin(self.rot)
        return np.asarray(pts, float) @ np.array([[c, s], [-s, c]]) + [self.x, self.y]

    def outline(self):
        w, d = self.size
        if self.shape == "round":
            a = np.linspace(0, 2 * np.pi, 40, endpoint=False)
            return np.stack([np.cos(a) * w / 2, np.sin(a) * d / 2], 1)
        return np.array([(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)])


# ---- Layouts ----

def lay(table: Table, rng, wine=True) -> list[Item]:
    """The table fully laid for service."""
    items = []
    for k, seat in enumerate(table.seats_at()):
        inward = -seat / max(np.linalg.norm(seat), 1e-6)
        if table.seats == 6:
            inward = np.array([0.0, -np.sign(seat[1])])
        side = np.array([-inward[1], inward[0]])
        rot = float(np.arctan2(inward[1], inward[0]))
        centre = seat + inward * 0.17
        s = table.seed * 97 + k
        items += [
            Item("plate", *centre, rot, 0.125, table.plate, s),
            Item("napkin_fold", *centre, rot, 0.075, table.napkin, s),
            Item("fork", *(centre + side * 0.165), rot, 0.19, (178, 180, 182), s),
            Item("knife", *(centre - side * 0.165), rot, 0.21, (178, 180, 182), s),
        ]
        if table.seats != 4 or k % 2 == 0 or table.size[0] > 0.8:
            items.append(Item("glass", *(centre + inward * 0.17 - side * 0.11), 0, 0.035, (225, 225, 220), s))
    items.append(Item("candle", 0.0, 0.0, 0, 0.035, (120, 190, 235), table.seed))
    return items


def _inside(table, x, y):
    w, d = table.size
    if table.shape == "round":
        k = np.hypot(x / (w / 2 - 0.05), y / (d / 2 - 0.05))
        return (x / k, y / k) if k > 1 else (x, y)
    return float(np.clip(x, -w / 2 + 0.05, w / 2 - 0.05)), float(np.clip(y, -d / 2 + 0.05, d / 2 - 0.05))


def jitter(items, rng, metres, radians):
    """Move things a little, as a person re-laying or brushing past would."""
    return [replace(i, x=i.x + float(np.clip(rng.normal(0, metres), -2 * metres, 2 * metres)),
                    y=i.y + float(np.clip(rng.normal(0, metres), -2 * metres, 2 * metres)),
                    rot=i.rot + float(np.clip(rng.normal(0, radians), -2 * radians, 2 * radians))) for i in items]


def after_meal(table: Table, rng, mess=1.0, covers=None) -> list[Item]:
    """What a party leaves: food remains, moved or stacked plates, empty glasses, crumpled napkins, stains."""
    out = []
    seats = max(1, len([i for i in table.set_items if i.kind == "plate"]))
    used = set(rng.permutation(seats)[: covers or seats].tolist())
    seat_of = {"plate": 0, "napkin_fold": 0, "fork": 0, "knife": 0, "glass": 0}
    stack = None
    for i in table.set_items:
        if i.kind == "candle":
            out.append(i)
            continue
        k = seat_of.get(i.kind, 0)
        seat_of[i.kind] = k + 1
        if k not in used:
            out.append(i)
            continue
        x, y = _inside(table, i.x + rng.normal(0, 0.05), i.y + rng.normal(0, 0.05))
        moved = replace(i, x=x, y=y, rot=i.rot + rng.normal(0, 0.7))
        if i.kind == "plate":
            if stack is not None and rng.random() < 0.35:
                moved = replace(moved, x=stack.x + 0.008, y=stack.y - 0.01)
            stack = stack or moved
            out.append(replace(moved, kind="used_plate", level=float(rng.uniform(0.25, 1) * mess)))
        elif i.kind == "napkin_fold":
            nx, ny = _inside(table, i.x + rng.normal(0, 0.12), i.y + rng.normal(0, 0.12))
            out.append(Item("napkin_crumpled", nx, ny, rng.uniform(0, 6), rng.uniform(0.06, 0.09), i.color, int(rng.integers(1e6))))
        elif i.kind == "glass":
            out.append(replace(moved, kind="used_glass", level=float(rng.uniform(0, 0.4))))
        else:
            out.append(moved)
    w, d = table.size
    for _ in range(int(rng.integers(1, 4) * mess + 0.5)):
        x, y = _inside(table, rng.uniform(-w / 2, w / 2), rng.uniform(-d / 2, d / 2))
        out.insert(0, Item("stain", x, y, rng.uniform(0, 3), rng.uniform(0.02, 0.06), ((40, 50, 110), (50, 90, 130), (60, 40, 90))[rng.integers(3)], int(rng.integers(1e6))))
    out.append(Item("crumbs", 0, 0, 0, min(w, d) * 0.4, (90, 140, 180), int(rng.integers(1e6))))
    return out


def light_trace(table: Table, rng, kind: str) -> list[Item]:
    """The set table with one thing used: 'napkin' (crumpled) or 'glass' (used, moved)."""
    items = list(table.set_items)
    if kind == "napkin":
        k = rng.choice([n for n, i in enumerate(items) if i.kind == "napkin_fold"] or [-1])
        base = items.pop(int(k)) if k >= 0 else None
        x, y = _inside(table, *((base.x, base.y) + rng.normal(0, 0.08, 2)) if base else rng.normal(0, 0.15, 2))
        return items + [Item("napkin_crumpled", x, y, rng.uniform(0, 6), rng.uniform(0.06, 0.09), table.napkin, int(rng.integers(1e6)))]
    glasses = [n for n, i in enumerate(items) if i.kind == "glass"]
    base = items.pop(int(rng.choice(glasses))) if glasses else None
    ang = rng.uniform(0, 6.28)
    x, y = _inside(table, *(np.array([base.x, base.y] if base else [0, 0]) + 0.09 * np.array([np.cos(ang), np.sin(ang)])))
    return items + [Item("used_glass", x, y, 0, 0.035, (225, 225, 220), int(rng.integers(1e6)), float(rng.uniform(0.1, 0.4)))]


# ---- Drawing on the flat table canvas ----

def _surface(cloth, shape, seed):
    kind, color = cloth
    h, w = shape
    rng = np.random.default_rng(seed)
    base = np.ones((h, w, 3), np.float32) * np.array(color, np.float32)
    low = cv2.resize(rng.normal(0, 1, (6, 6)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    if kind == "wood":
        grain = cv2.resize(rng.normal(0, 1, (h // 3, 5)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
        fine = cv2.resize(rng.normal(0, 1, (h, 12)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
        shade = 1 + 0.07 * grain + 0.04 * fine
        for x in range(0, h, 60):
            shade[x : x + 2] *= 0.7
    elif kind == "check":
        yy, xx = np.mgrid[:h, :w]
        a, b = (xx // 21) % 2, (yy // 21) % 2
        base = np.where((a + b)[..., None] == 0, np.float32([238, 240, 242]), np.where((a * b)[..., None] == 1, base, (base + 240) / 2)).astype(np.float32)
        shade = 1 + 0.015 * low
    elif kind == "stripe":
        xx = np.mgrid[:h, :w][1]
        base = np.where(((xx // 26) % 4 == 0)[..., None], base, np.float32([225, 230, 232])).astype(np.float32)
        shade = 1 + 0.015 * low
    elif kind == "marble":
        vein = cv2.resize(rng.normal(0, 1, (14, 14)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
        shade = 1 - 0.16 * np.exp(-((vein * 5) ** 2)) + 0.02 * low
    else:  # cloth with faint folds
        yy, xx = np.mgrid[:h, :w]
        fold = np.exp(-(((xx - w * 0.5) / 5.0) ** 2)) + np.exp(-(((yy - h * 0.5) / 5.0) ** 2))
        shade = 1 + 0.02 * low - 0.035 * fold
    return base * shade[..., None]


def _blob(centre, radius, seed, bumps=9, rough=0.35):
    rng = np.random.default_rng(seed)
    a = np.linspace(0, 2 * np.pi, bumps, endpoint=False)
    r = radius * (1 + rng.uniform(-rough, rough, bumps))
    pts = np.stack([np.cos(a) * r, np.sin(a) * r], 1) + centre
    return pts


class _Canvas:
    def __init__(self, img):
        self.img = img

    def shadow(self, mask_fn, strength=0.35, blur=5, shift=(4, 3)):
        m = np.zeros(self.img.shape[:2], np.float32)
        mask_fn(m, 1.0, np.array(shift, float))
        self.img *= (1 - strength * cv2.GaussianBlur(m, (0, 0), blur))[..., None]

    def poly(self, pts, color, alpha=1.0):
        c = pts.mean(0)
        self._mix(lambda m, v, o: cv2.fillPoly(m, [np.int32((pts + o) * 8)], v, cv2.LINE_AA, 3), color, alpha, c, np.abs(pts - c).max())

    def disc(self, c, r, color, alpha=1.0):
        self._mix(lambda m, v, o: cv2.circle(m, tuple(int(q) for q in (np.array(c) + o) * 8), int(r * 8), v, -1, cv2.LINE_AA, 3), color, alpha, c, r)

    def _mix(self, fn, color, alpha, around, reach):
        h, w = self.img.shape[:2]
        x0, y0 = (int(max(0, q - reach - 3)) for q in around)
        x1, y1 = int(min(w, around[0] + reach + 3)), int(min(h, around[1] + reach + 3))
        if x1 <= x0 or y1 <= y0:
            return
        m = np.zeros((y1 - y0, x1 - x0), np.uint8)
        fn(m, 255, np.array([-x0, -y0]))
        a = (m.astype(np.float32) * (alpha / 255.0))[..., None]
        part = self.img[y0:y1, x0:x1]
        part[:] = part * (1 - a) + np.array(color, np.float32) * a


def _rect(c, u, v, a, b):
    return np.array([c - u * a - v * b, c + u * a - v * b, c + u * a + v * b, c - u * a + v * b])


def _draw_flat(cv: _Canvas, i: Item, to_px):
    c = to_px((i.x, i.y))
    u = np.array([np.cos(i.rot), np.sin(i.rot)])
    v = np.array([-u[1], u[0]])
    s = i.size * PPM
    col = np.array(i.color, float)
    if i.kind in ("plate", "used_plate"):
        cv.shadow(lambda m, val, o: cv2.circle(m, tuple(np.int32(c + o)), int(s), val, -1))
        cv.disc(c, s, col * 0.93)
        cv.disc(c, s * 0.95, col)
        cv.disc(c, s * 0.68, col * 0.90)
        cv.disc(c, s * 0.65, col * 0.97)
        if i.kind == "used_plate":
            rng = np.random.default_rng(i.seed + 5)
            for _ in range(int(3 + 7 * i.level)):
                p = c + rng.normal(0, s * 0.28, 2)
                food = ((40, 70, 120), (60, 130, 90), (50, 90, 190), (70, 130, 200), (40, 50, 80))[rng.integers(5)]
                cv.poly(_blob(p, s * rng.uniform(0.08, 0.28) * (0.5 + i.level), int(rng.integers(1e6))), food, rng.uniform(0.5, 1))
    elif i.kind == "napkin_fold":
        cv.shadow(lambda m, val, o: cv2.fillPoly(m, [np.int32(_rect(c + o, u, v, s, s * 0.45))], val), 0.2, 3, (2, 2))
        cv.poly(_rect(c, u, v, s, s * 0.45), col)
        cv.poly(_rect(c - v * s * 0.2, u, v, s, s * 0.03), col * 0.82)
    elif i.kind == "napkin_crumpled":
        pts = _blob(c, s, i.seed, 11, 0.4)
        cv.shadow(lambda m, val, o: cv2.fillPoly(m, [np.int32(pts + o)], val), 0.35, 4)
        cv.poly(pts, col * 0.95)
        rng = np.random.default_rng(i.seed + 1)
        for _ in range(9):
            q = c + rng.normal(0, s * 0.35, 2)
            cv.poly(np.array([q, q + rng.normal(0, s * 0.45, 2), q + rng.normal(0, s * 0.45, 2)]), col * rng.uniform(0.68, 1.03), 0.75)
    elif i.kind in ("fork", "knife"):
        cv.shadow(lambda m, val, o: cv2.fillPoly(m, [np.int32(_rect(c + o, u, v, s / 2, 3))], val), 0.25, 2, (2, 2))
        cv.poly(_rect(c, u, v, s / 2, 2.4), col)
        head = c + u * s * 0.38
        cv.poly(_rect(head, u, v, s * 0.13, 5.0 if i.kind == "fork" else 3.6), col * 1.12)
        cv.poly(_rect(c - u * s * 0.3, u, v, s * 0.16, 1.2), col * 0.6)
    elif i.kind == "stain":
        cv.poly(_blob(c, s, i.seed, 12, 0.3), col, 0.55)
    elif i.kind == "crumbs":
        rng = np.random.default_rng(i.seed)
        for p in rng.normal(0, s * 0.6, (22, 2)):
            cv.disc(c + p, rng.uniform(1, 2.6), col, 0.8)
    elif i.kind in ("glass", "used_glass", "candle"):
        cv.shadow(lambda m, val, o: cv2.circle(m, tuple(np.int32(c + o)), int(s), val, -1), 0.3, 4)


# ---- Room ----

class Room:
    """A fixed camera over some tables. `static(layouts)` is cached, `shoot` adds light, noise and compression."""

    def __init__(self, seed: int, pool: str = "dev", n_tables: int = 3, seats=None, shape=None):
        rng = np.random.default_rng(seed)
        self.seed = seed
        style = STYLES[pool]
        self.f = rng.uniform(620, 860)
        self.cam_h = rng.uniform(1.9, 2.5)  # above the table tops
        self.pitch = np.deg2rad(rng.uniform(33, 52))
        self.look_y = self.cam_h / np.tan(self.pitch)
        cloth = style["cloth"][rng.integers(len(style["cloth"]))]
        plate = style["plate"][rng.integers(len(style["plate"]))]
        napkin = style["napkin"][rng.integers(len(style["napkin"]))]
        self.tables: list[Table] = []
        spread = 1.95
        for k in range(n_tables):
            n = int(seats or rng.choice([2, 2, 4, 4, 6] if n_tables < 3 else [2, 4, 4]))
            shp = shape or ("long" if n == 6 else str(rng.choice(["round", "square"])))
            x = (k - (n_tables - 1) / 2) * spread + rng.normal(0, 0.06)
            y = self.look_y + rng.uniform(-0.15, 0.35)
            t = Table(f"T{k + 1}", n, shp, x, y, rng.uniform(-0.25, 0.25), cloth, plate, napkin, seed * 10 + k)
            t.set_items = lay(t, rng)
            self.tables.append(t)
        # Zoom out until every table is in the picture.
        while any((self.top_polygon(t)[:, 0] < 30).any() or (self.top_polygon(t)[:, 0] > W - 30).any() for t in self.tables):
            self.f *= 0.95
        self._bg = self._background(rng)
        self._cache: dict = {}

    def project(self, pts3):
        p = np.atleast_2d(np.asarray(pts3, float))
        x, y, z = p[:, 0], p[:, 1], p[:, 2] - self.cam_h
        s, c = np.sin(self.pitch), np.cos(self.pitch)
        depth = y * c - z * s
        up = y * s + z * c
        return np.stack([W / 2 + self.f * x / depth, H / 2 - self.f * up / depth], 1)

    def _homography(self, quad_world, quad_px):
        img = self.project(np.c_[quad_world, np.zeros(4)])
        return cv2.getPerspectiveTransform(np.float32(quad_px), np.float32(img))

    def _background(self, rng):
        size = 1100
        floor = _surface(("wood", tuple(int(v) for v in rng.integers(70, 150) + rng.integers(-18, 18, 3))), (size, size), self.seed + 3)
        world = np.array([(-4, 0.3), (4, 0.3), (4, 9), (-4, 9)], float)
        img = self.project(np.c_[world, np.full(4, -0.75)])
        M = cv2.getPerspectiveTransform(np.float32([(0, size), (size, size), (size, 0), (0, 0)]), np.float32(img))
        bg = np.full((H, W, 3), 120, np.float32)
        cv2.warpPerspective(floor, M, (W, H), bg, cv2.INTER_AREA, cv2.BORDER_TRANSPARENT)
        for _ in range(9):  # wall fittings and furniture that give the camera something to lock on to
            x, y = rng.uniform(0, W), rng.choice([rng.uniform(0, 110), rng.uniform(440, H)])
            w, h = rng.uniform(25, 120), rng.uniform(20, 70)
            cv2.rectangle(bg, (int(x), int(y)), (int(x + w), int(y + h)), tuple(float(v) for v in rng.uniform(30, 220, 3)), -1)
        for t in self.tables:  # chairs
            for s in t.seats_at():
                p = t.to_world([s * 1.45])[0]
                box = _rect(p, np.array([1.0, 0]), np.array([0, 1.0]), 0.19, 0.19)
                cv2.fillPoly(bg, [np.int32(self.project(np.c_[box, np.full(4, -0.3)]))], (48, 58, 78), cv2.LINE_AA)
        return bg

    def top_polygon(self, table):
        """The table top as a person would click it."""
        return self.project(np.c_[table.to_world(table.outline()), np.zeros(len(table.outline()))])

    def zone_polygon(self, table):
        """Seating zone: chairs and guests around the table, as clicked on the picture."""
        w, d = table.size
        r = np.array([(-w / 2 - 0.5, -d / 2 - 0.5), (w / 2 + 0.5, -d / 2 - 0.5), (w / 2 + 0.5, d / 2 + 0.5), (-w / 2 - 0.5, d / 2 + 0.5)])
        g = table.to_world(r)
        pts = np.r_[self.project(np.c_[g, np.full(4, -0.55)]), self.project(np.c_[g, np.full(4, 0.25)])]
        return cv2.convexHull(np.float32(pts))[:, 0]

    def _table_layer(self, table, items):
        key = (table.name, tuple(items))
        if key in self._cache:
            return self._cache[key]
        w, d = table.size
        m = 0.06
        cw, ch = int((w + 2 * m) * PPM), int((d + 2 * m) * PPM)
        to_px = lambda p: np.array([(p[0] + w / 2 + m) * PPM, (p[1] + d / 2 + m) * PPM])
        canvas = _Canvas(_surface(table.cloth, (ch, cw), table.seed))
        for i in items:
            _draw_flat(canvas, i, to_px)
        mask = np.zeros((ch, cw), np.uint8)
        cv2.fillPoly(mask, [np.int32([to_px(p) for p in table.outline()])], 255, cv2.LINE_AA)
        corners = np.array([(-w / 2 - m, -d / 2 - m), (w / 2 + m, -d / 2 - m), (w / 2 + m, d / 2 + m), (-w / 2 - m, d / 2 + m)])
        M = self._homography(table.to_world(corners), [(0, 0), (cw, 0), (cw, ch), (0, ch)])
        soft = cv2.GaussianBlur(canvas.img, (0, 0), 0.9)
        poly = self.top_polygon(table)
        x0, y0 = np.maximum(np.floor(poly.min(0)).astype(int) - 3, 0)
        x1, y1 = np.minimum(np.ceil(poly.max(0)).astype(int) + 3, [W, H])
        M = np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]], float) @ M
        layer = cv2.warpPerspective(soft, M, (int(x1 - x0), int(y1 - y0)), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        alpha = cv2.warpPerspective(mask, M, (int(x1 - x0), int(y1 - y0)), flags=cv2.INTER_LINEAR).astype(np.float32)[..., None] / 255
        tall = sorted((i for i in items if i.kind in ("glass", "used_glass", "candle")), key=lambda i: -table.to_world([(i.x, i.y)])[0][1])
        self._cache[key] = ((x0, y0, layer, alpha), tall)
        if len(self._cache) > 60:
            self._cache.pop(next(iter(self._cache)))
        return self._cache[key]

    def _draw_tall(self, img, table, i):
        x, y = table.to_world([(i.x, i.y)])[0]
        height = 0.10 if i.kind == "candle" else 0.15
        a = np.linspace(0, 2 * np.pi, 20, endpoint=False)
        ring = lambda z, r: self.project(np.c_[x + np.cos(a) * r, y + np.sin(a) * r, np.full(20, z)])
        body = cv2.convexHull(np.float32(np.r_[ring(0, i.size * 0.8), ring(height, i.size)]))[:, 0]

        def mix(pts, color, alpha):
            x0, y0 = np.maximum(np.floor(pts.min(0)).astype(int) - 2, 0)
            x1, y1 = np.ceil(pts.max(0)).astype(int) + 2
            part = img[y0:y1, x0:x1]
            m = np.zeros(part.shape[:2], np.uint8)
            cv2.fillPoly(m, [np.int32((pts - [x0, y0]) * 8)], 255, cv2.LINE_AA, 3)
            al = (m.astype(np.float32) * (alpha / 255))[..., None]
            part[:] = part * (1 - al) + np.array(color, np.float32) * al

        if i.kind == "candle":
            mix(body, i.color, 0.95)
            mix(ring(height, i.size), (170, 225, 250), 1)
            return
        mix(body, i.color, 0.22)
        if i.level > 0:
            fill = cv2.convexHull(np.float32(np.r_[ring(0.01, i.size * 0.8), ring(height * i.level, i.size * 0.9)]))[:, 0]
            mix(fill, (40, 30, 110), 0.75)
        cv2.polylines(img, [np.int32(ring(height, i.size) * 8)], True, (238, 238, 238), 1, cv2.LINE_AA, 3)
        cv2.line(img, *(tuple(np.int32(p)) for p in (body[0], body[len(body) // 2])), (235, 235, 235), 1, cv2.LINE_AA)

    def static(self, layouts=None):
        """The room with nobody in it. layouts: table name to item list (default: set for service)."""
        layouts = layouts or {}
        key = ("static", tuple((t.name, tuple(layouts.get(t.name, t.set_items))) for t in self.tables))
        if key in self._cache:
            return self._cache[key]
        img = self._bg.copy()
        for t in self.tables:
            (x, y, layer, alpha), tall = self._table_layer(t, layouts.get(t.name, t.set_items))
            part = img[y : y + alpha.shape[0], x : x + alpha.shape[1]]
            part[:] = part * (1 - alpha) + layer * alpha
            for i in tall:
                self._draw_tall(img, t, i)
        self._cache[key] = img
        return img

    # ---- People ----

    def person_box(self, x, y, seated):
        z0, z1 = (-0.35, 0.58) if seated else (-0.75, 0.98)
        left = self.project([(x - 0.24, y, z0), (x - 0.24, y, z1)])
        right = self.project([(x + 0.24, y, z0), (x + 0.24, y, z1)])
        xs, ys = np.r_[left, right].T
        return np.array([xs.min(), ys.min(), xs.max(), ys.max()])

    def _visible_box(self, b, p):
        """A detector boxes what it sees: whoever stands or sits behind a table is cut off at its far edge."""
        b = b.copy()
        for t in self.tables:
            if p["y"] > t.y + 0.05:
                x0, y0, _, alpha = self._table_layer(t, t.set_items)[0]
                c = int((b[0] + b[2]) / 2) - x0
                if 0 <= c < alpha.shape[1]:
                    rows = np.nonzero(alpha[:, c, 0] > 0.5)[0]
                    if len(rows) and b[1] < y0 + rows[0] < b[3]:
                        b[3] = max(y0 + rows[0], b[1] + 8)
        return b

    def seat_world(self, table, k):
        return table.to_world([table.seats_at()[k] * (1.55 if table.seats != 6 else np.array([1.0, 1.75]))])[0]

    def add_people(self, img, people):
        """people: dicts with x, y, seated, color. Returns the picture and true boxes."""
        out = img.copy()
        boxes = []
        for p in sorted(people, key=lambda q: -q["y"]):
            b = self.person_box(p["x"], p["y"], p.get("seated", False))
            boxes.append(self._visible_box(b, p))
            w, h = b[2] - b[0], b[3] - b[1]
            head = 0.26 if p.get("seated") else 0.15
            cx = (b[0] + b[2]) / 2
            before = out.copy()
            color = np.array(p.get("color", (90, 80, 70)), float)
            cv2.ellipse(out, (int(cx), int(b[1] + h * (head + 0.37))), (max(1, int(w * 0.48)), max(1, int(h * 0.38))), 0, 0, 360, color.tolist(), -1, cv2.LINE_AA)
            if not p.get("seated"):
                cv2.rectangle(out, (int(cx - w * 0.3), int(b[1] + h * 0.55)), (int(cx + w * 0.3), int(b[3])), (color * 0.5).tolist(), -1)
            cv2.circle(out, (int(cx), int(b[1] + h * head * 0.55)), max(1, int(h * head * 0.5)), (120, 155, 205), -1, cv2.LINE_AA)
            for t in self.tables:  # a table in front of the person hides their lap
                if p["y"] > t.y + 0.05:
                    x0, y0, _, alpha = self._table_layer(t, t.set_items)[0]
                    area = np.s_[y0 : y0 + alpha.shape[0], x0 : x0 + alpha.shape[1]]
                    out[area] = out[area] * (1 - alpha) + before[area] * alpha
        return out, boxes


@dataclass(frozen=True)
class Light:
    gain: float = 1.0
    warm: float = 0.0  # 0..1, towards candle light
    tilt: tuple = (0.0, 0.0)  # brighter to one side
    sun: tuple | None = None  # x, y, w, h, strength of a sun patch in picture units 0..1


_NOISE = np.random.default_rng(0).standard_normal((H + 256, W + 256, 3), dtype=np.float32)  # a fresh corner each time


def shoot(img, rng, light=Light(), noise=2.0, quality=70, shift=(0.0, 0.0), turn=0.0, blur=0.0):
    """Turn a clean drawing into what a security camera sends."""
    out = img
    h, w = img.shape[:2]
    if shift != (0.0, 0.0) or turn:
        M = cv2.getRotationMatrix2D((w / 2, h / 2), turn, 1.0)
        M[:, 2] += shift
        out = cv2.warpAffine(out.astype(np.float32), M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    out = cv2.multiply(np.float32(out), _light_field(light, h, w))
    if blur:
        out = cv2.GaussianBlur(out, (0, 0), blur)
    a, b = rng.integers(0, 256, 2)
    sigma = cv2.sqrt(cv2.max(out, 0) * (noise**2 / 160) + noise**2 * 0.35)
    out = cv2.add(out, cv2.multiply(_NOISE[a : a + h, b : b + w], sigma))
    ok, enc = cv2.imencode(".jpg", cv2.convertScaleAbs(cv2.max(out, 0)), [cv2.IMWRITE_JPEG_QUALITY, int(quality)])
    return cv2.imdecode(enc, cv2.IMREAD_COLOR)


@lru_cache(maxsize=4)
def _light_field(light: Light, h, w):
    gain = np.float32([1 - 0.35 * light.warm, 1 - 0.12 * light.warm, 1 + 0.05 * light.warm]) * light.gain
    f = np.ones((h, w), np.float32)
    f += np.float32(light.tilt[0]) * np.linspace(-1, 1, w, dtype=np.float32)[None] + np.float32(light.tilt[1]) * np.linspace(-1, 1, h, dtype=np.float32)[:, None]
    if light.sun:
        x, y, sw, sh, k = light.sun
        patch = np.zeros((h, w), np.float32)
        quad = np.array([x * w, y * h]) + np.array([(0, 0), (sw * w, 0.03 * h), (sw * w * 0.8, sh * h), (-0.2 * sw * w, sh * h)])
        cv2.fillPoly(patch, [np.int32(quad)], 1.0)
        f *= 1 + np.float32(k) * cv2.GaussianBlur(patch, (0, 0), 3)
    return np.float32(f[..., None] * gain)
