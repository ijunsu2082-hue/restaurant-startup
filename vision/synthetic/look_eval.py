"""Judges single table tops: does each kind of table get the right verdict?

    python -m synthetic.look_eval --pool dev --rooms 20
"""

from __future__ import annotations

import argparse
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np

from housecount_vision.look import Picture, Reference, TableLook, TablePatch

from .render import Light, Room, after_meal, jitter, light_trace, shoot

SEED0 = {"dev": 0, "held_out": 10_000}
KINDS = ["laid, untouched", "laid, nudged", "laid again by hand", "used", "one used cover", "cleared", "one crumpled napkin", "one used glass"]


def layout(table, kind, rng):
    if kind == "laid, untouched":
        return table.set_items
    if kind == "laid, nudged":
        return jitter(table.set_items, rng, 0.006, 0.06)
    if kind == "laid again by hand":
        return jitter(table.set_items, rng, 0.012, 0.09)
    if kind == "used":
        return after_meal(table, rng)
    if kind == "one used cover":
        return after_meal(table, rng, covers=1)
    if kind == "cleared":
        return [i for i in table.set_items if i.kind == "candle"]
    return light_trace(table, rng, "napkin" if "napkin" in kind else "glass")


def random_light(rng):
    pick = rng.integers(4)
    if pick == 0:
        return Light(rng.uniform(0.85, 1.1))
    if pick == 1:  # evening
        return Light(rng.uniform(0.35, 0.7), rng.uniform(0.3, 1), tuple(rng.uniform(-0.12, 0.12, 2)))
    if pick == 2:
        return Light(rng.uniform(0.7, 1.1), rng.uniform(0, 0.4), tuple(rng.uniform(-0.25, 0.25, 2)))
    return Light(rng.uniform(0.6, 0.85), 0.1, (0.0, 0.0), (rng.uniform(0.1, 0.8), rng.uniform(0.2, 0.6), 0.25, 0.3, rng.uniform(0.2, 0.5)))


def one_room(job):
    seed, pool, kinds, limits, bare = job
    cv2.setNumThreads(1)
    rng = np.random.default_rng(seed + 77)
    room = Room(seed, pool)
    if bare:  # restaurants that set nothing on the table before guests arrive
        for t in room.tables:
            t.set_items = [i for i in t.set_items if i.kind == "candle"]
    rows = []
    base = room.static()
    calib = [shoot(base, rng, noise=2, quality=75) for _ in range(5)]
    looks = []
    for t in room.tables:
        patch = TablePatch(room.top_polygon(t), t.seats, None)
        look = TableLook(patch, **({"limits": limits} if limits else {}))
        look.refs.append(Reference(Picture.average([patch.cut(f) for f in calib], [patch.mask] * len(calib))))
        looks.append(look)
    full = room.tables
    for kind in kinds:
        if bare:
            src = Room(seed, pool).tables
            layouts = {t.name: (t.set_items if kind.startswith("laid") else [i for i in layout(s, kind, rng) if kind == "used" or i not in s.set_items or i.kind == "candle"]) for t, s in zip(full, src)}
        else:
            layouts = {t.name: layout(t, kind, rng) for t in full}
        light = random_light(rng)
        img = room.static(layouts)
        noise, q = rng.uniform(1.5, 4), rng.uniform(40, 85)
        shots = [shoot(img, rng, light, noise, q, blur=rng.uniform(0, 0.6)) for _ in range(5)]
        for t, look in zip(full, looks):
            look.forget_view()
            for s in shots:
                look.add(s, [])
            start = time.perf_counter()
            v = look.judge()
            rows.append((kind, v.kind, v.largest_cm2, seed, t.name, (time.perf_counter() - start) * 1000))
    return rows


def run(pool, rooms, kinds=KINDS, limits=None, workers=2, bare=False, first=0):
    jobs = [(SEED0[pool] + first + k, pool, kinds, limits, bare) for k in range(rooms)]
    with ProcessPoolExecutor(workers) as ex:
        return [r for rows in ex.map(one_room, jobs) for r in rows]


def report(rows):
    table = defaultdict(Counter)
    sizes = defaultdict(list)
    for kind, got, cm2, *_ in rows:
        table[kind][got] += 1
        sizes[kind].append(cm2)
    cols = ["match", "unsure", "differ", "cleared", "hidden"]
    print(f"{'table is':22}" + "".join(f"{c:>9}" for c in cols) + "   largest difference cm2: 10% / 50% / 90%")
    for kind in table:
        q = np.percentile(sizes[kind], [10, 50, 90])
        print(f"{kind:22}" + "".join(f"{table[kind][c]:>9}" for c in cols) + "   " + " / ".join(f"{v:.0f}" for v in q))
    print(f"judging one table takes {np.median([r[5] for r in rows]):.0f} ms (median)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--pool", choices=list(SEED0), default="held_out")
    ap.add_argument("--rooms", type=int, default=20)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--bare", action="store_true", help="the set look is a bare table")
    ap.add_argument("--first", type=int, default=0, help="skip this many rooms of the pool")
    a = ap.parse_args()
    report(run(a.pool, a.rooms, workers=a.workers, bare=a.bare, first=a.first))
