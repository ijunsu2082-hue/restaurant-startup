"""A busy little restaurant to try the whole program on: a drawn room with a line at the door, and a made-up past week.

Only the pictures and the person boxes are made up. Tables, timers, alerts and the line are worked out by the real program.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

from seatsync_vision.config import Limits

from .render import W
from .scenario import CLOTHES, Actor, Scenario

# Alerts after minutes would make a slow demonstration. Everything else keeps its real limits.
LIMITS = dict(waiter_alert_s=60, dirty_alert_s=30, typical_stay_s=150, typical_clean_s=60)


def spots(room, n=3):
    """Places in the line, to the right of the tables."""
    return [(2.0 + 0.8 * k, room.look_y + 0.9) for k in range(n)]


def line_area(room) -> list:
    p = spots(room)
    x0, x1, y = p[0][0] - 0.4, p[-1][0] + 1.3, p[0][1]
    q = room.project([(x0, y - 0.4, -0.75), (x1, y - 0.4, -0.75), (x1, y + 0.45, -0.75), (x0, y + 0.45, -0.75)])
    return [[float(np.clip(x, 0, W - 1)), float(v)] for x, v in q]


class Practice(Scenario):
    def __init__(self, seed=433, minutes=60):
        super().__init__(seed, "dev", 5, noise=2.0, quality=75)
        for gone in self.room.tables[3:]:  # their place is where the line stands
            del self.layouts[gone.name], self.truth_log[gone.name]
        del self.room.tables[3:]
        self.room._bg = self.room._background(np.random.default_rng(seed))
        self.door = (6.4, self.room.look_y + 2.6)  # people pass behind the line, not through it
        g = np.random.default_rng(seed)
        place = spots(self.room)
        standing_until = [0.0] * len(place)
        for k, t in enumerate(self.room.tables):
            at = 14.0 + 38 * k
            while at < minutes * 60:
                n = int(g.integers(max(1, t.seats // 2), t.seats + 1))
                guests = self.party(t.name, at, at + (stay := g.uniform(110, 170)), n)
                self._line_up(guests, at, place, standing_until, g)
                slow = g.random() < 0.4
                self.staff(t.name, at + (g.uniform(80, 95) if slow else g.uniform(35, 50)), 8)
                left = at + stay + n + (190 if n == 1 else 55)
                clear = left + (g.uniform(45, 60) if g.random() < 0.5 else g.uniform(5, 20))
                self.clear(t.name, clear, 18)
                self.relay(t.name, clear + 34, 26)
                at = clear + 34 + 26 + g.uniform(35, 60)

    def _line_up(self, guests, at, place, busy, g):
        """The party stands in the line first, if there is room for all of them."""
        free = [i for i, until in enumerate(busy) if until < at - 150][: len(guests)]
        if len(free) < len(guests) or at < 150 or max(free) - min(free) != len(free) - 1:
            return
        wait = g.uniform(80, 130)
        for a, i in zip(guests, free):
            (x, y), first = place[i], a.path[1]
            walk = np.hypot(first[1] - x, first[2] - y) / 1.1
            go = first[0] - walk
            come = go - wait
            still = [(come + f * wait, x + g.normal(0, 0.02), y + g.normal(0, 0.02), False) for f in np.linspace(0, 1, 6)]
            enter = come - (self.door[0] - x) / 1.1
            a.path[0:1] = [(enter, *self.door, False), *still]
            busy[i] = go

    def config(self, limits=None, camera="main"):
        cfg = super().config(limits or Limits(**LIMITS), camera)
        cfg.cameras[0].lines = [line_area(self.room)]
        return cfg


SHAPE = {11: 0.3, 12: 0.75, 13: 0.7, 14: 0.35, 15: 0.2, 16: 0.25, 17: 0.55, 18: 0.95, 19: 1.0, 20: 0.85, 21: 0.5}
BUSY = [0.55, 0.65, 0.8, 0.9, 1.25, 1.4, 1.0]


def made_up_week(folder, today=None, weeks=4, seed=7, tables=12):
    """Event files like the ones a real week would leave, ending yesterday. For practice and tests only."""
    g = np.random.default_rng(seed)
    today = today or datetime.now()
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for back in range(7 * weeks, 0, -1):
        day = (today - timedelta(days=back)).replace(hour=0, minute=0, second=0, microsecond=0)
        rows = [(day.replace(hour=h, minute=m), {"event": "watching", "tables": {}}) for h in range(11, 23) for m in range(0, 60, 10)]
        for h, share in SHAPE.items():
            rush = share * BUSY[day.weekday()]
            for _ in range(g.poisson(7 * rush)):
                seated = day + timedelta(hours=h, minutes=float(g.uniform(0, 60)))
                stayed, waited = float(np.clip(g.normal(48, 10), 20, 80) * 60), float(g.gamma(4, 28) * (0.7 + 0.8 * rush))
                size, table = int(g.choice([1, 2, 2, 2, 3, 4, 4, 5])), f"T{g.integers(1, tables + 1)}"
                gone = seated + timedelta(seconds=stayed + 45)
                rows.append((gone, {"event": "party", "table": table, "size": size, "stayed": round(stayed, 1), "seatedAgo": round(stayed + 45, 1), "waited": round(waited, 1)}))
                if waited > 300:
                    rows.append((seated + timedelta(seconds=300), {"event": "alert-raised", "kind": "no-waiter", "tableId": table}))
                took = float(g.gamma(4, 45) * (0.6 + 0.6 * rush))
                rows.append((gone + timedelta(seconds=took), {"event": "clean", "table": table, "took": round(took, 1)}))
                if rush > 0.7 and g.random() < 0.5:
                    rows.append((seated, {"event": "line", "size": size, "waited": round(float(g.gamma(3, 160)), 1), "table": table if g.random() < 0.9 else None}))
        rows.sort(key=lambda r: r[0])
        with (folder / f"{day:%Y-%m-%d}.jsonl").open("w", encoding="utf-8") as f:
            f.writelines(json.dumps({"at": at.astimezone().isoformat(timespec="seconds"), **row}) + "\n" for at, row in rows)
