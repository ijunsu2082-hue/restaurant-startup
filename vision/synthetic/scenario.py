"""Plays out visits to tables in a made-up room: people walking, sitting, leaving a mess, staff
clearing and laying. Gives pictures, person boxes as a detector would (roughly) return them, and the truth."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from housecount_vision.config import Camera, Config, TableConfig, View
from housecount_vision.geometry import covered
from housecount_vision.look import Picture, Reference

from .render import H, W, Light, Room, after_meal, jitter, light_trace, shoot

UNIFORM = (150, 70, 30)  # blue apron
CLOTHES = [(60, 60, 170), (70, 120, 70), (190, 190, 195), (60, 60, 62), (110, 150, 190), (120, 80, 120)]


@dataclass
class Actor:
    path: list  # (t, x, y, seated), straight lines in between
    color: tuple

    def at(self, t):
        if not self.path[0][0] <= t <= self.path[-1][0]:
            return None
        for a, b in zip(self.path, self.path[1:]):
            if a[0] <= t <= b[0]:
                k = (t - a[0]) / max(b[0] - a[0], 1e-9)
                if a[3] and b[3]:  # seated: stay put, then shift a little
                    k = 0
                return {"x": a[1] + k * (b[1] - a[1]), "y": a[2] + k * (b[2] - a[2]), "seated": a[3] and b[3], "color": self.color}


class Scenario:
    def __init__(self, seed, pool="dev", n_tables=1, seats=None, staff_uniform=True, noise=2.5, quality=65, shape=None):
        self.room = Room(seed, pool, n_tables, seats, shape)
        self.rng = np.random.default_rng(seed + 5)
        self.noise, self.quality = noise, quality
        self.actors: list[Actor] = []
        self.layouts = {t.name: [(-1e9, t.set_items)] for t in self.room.tables}  # (from when, items)
        self.truth_log = {t.name: [(-1e9, "free")] for t in self.room.tables}
        self.light = lambda t: Light()
        self.shift = lambda t: (0.0, 0.0)
        self.staff_uniform = staff_uniform
        self.miss = 0.03
        self._key = None
        self.door = (3.4, self.room.look_y + 1.5)

    def table(self, name):
        return next(t for t in self.room.tables if t.name == name)

    # ---- Script ----

    def stand_by(self, table, side=1):
        """Where staff stand: beside the table, on the far or near side."""
        t = self.table(table)
        return t.x + side * 0.12, t.y + t.size[1] / 2 + 0.42

    def party(self, table, start, leave, n=2, mess="used", together=True):
        """n guests sit from start until leave. mess: used, none, napkin, glass."""
        t = self.table(table)
        seats = self.rng.permutation(len(t.seats_at()))[:n]
        guests = []
        for k, s in enumerate(seats):
            x, y = self.room.seat_world(t, int(s))
            arrive, go = start + k * 1.0, leave + (k * 1.0 if together else k * 20)
            walk = np.hypot(x - self.door[0], y - self.door[1]) / 1.1
            sway = [(arrive + f * (go - arrive), x + self.rng.normal(0, 0.03), y + self.rng.normal(0, 0.02), True) for f in np.linspace(0, 1, max(3, int((go - arrive) / 12)))]
            guests.append(Actor([(arrive - walk, *self.door, False), (arrive - 0.01, x, y, False), *sway, (go + 0.01, x, y, False), (go + walk, *self.door, False)], CLOTHES[self.rng.integers(len(CLOTHES))]))
        self.actors += guests
        self.truth_log[table].append((start, "seated"))
        if mess == "used":
            covers = min(n, len(seats))
            stay = leave - start
            self.layouts[table] += [(start + 0.3 * stay, after_meal(t, self.rng, 0.4, covers)), (start + 0.7 * stay, after_meal(t, self.rng, 1.0, covers))]
        elif mess in ("napkin", "glass"):
            self.layouts[table].append((start + 0.5 * (leave - start), light_trace(t, self.rng, mess)))
        self.truth_log[table].append((leave + n, "free" if mess == "none" else "dirty"))
        return guests

    def trip(self, guest, out, back):
        """A guest goes to the toilet and comes back to the same seat."""
        i = next(n for n, q in enumerate(guest.path) if q[0] > out)
        j = next(n for n, q in enumerate(guest.path) if q[0] > back)
        seat = guest.path[i - 1]
        walk = np.hypot(seat[1] - self.door[0], seat[2] - self.door[1]) / 1.1
        rest = guest.path[j:]
        guest.path = guest.path[:i] + [(out, *seat[1:]), (out + 0.01, *seat[1:3], False), (out + walk, *self.door, False)]
        self.actors.append(Actor([(back - walk, *self.door, False), (back - 0.01, *seat[1:3], False), (back, *seat[1:])] + rest, guest.color))

    def staff(self, table, start, stay, side=1, busy=False):
        x, y = self.stand_by(table, side)
        walk = np.hypot(x - self.door[0], y - self.door[1]) / 1.2
        steps = [(start + f * stay, x + (self.rng.uniform(-0.45, 0.45) if busy else self.rng.normal(0, 0.03)), y, False) for f in np.linspace(0, 1, max(2, int(stay / 4)))]
        a = Actor([(start - walk, *self.door, False), *steps, (start + stay + walk, *self.door, False)], UNIFORM if self.staff_uniform else CLOTHES[3])
        self.actors.append(a)
        return a

    def clear(self, table, start, stay=25):
        self.staff(table, start, stay, busy=True)
        self.layouts[table].append((start + stay * 0.7, [i for i in self.table(table).set_items if i.kind == "candle"]))

    def relay(self, table, start, stay=30, ready=True):
        """Lay the table by hand: close to the set look, never exactly the same."""
        t = self.table(table)
        self.staff(table, start, stay, busy=True)
        final = jitter(t.set_items, self.rng, 0.010, 0.08)
        self.layouts[table] += [(start + stay * f, final[: int(len(final) * f)]) for f in (0.3, 0.6)] + [(start + stay * 0.9, final)]
        if ready:
            self.truth_log[table].append((start + stay * 0.9, "free"))

    def passer(self, t, y_offset=0.95, speed=1.1, to_left=True):
        x0, x1 = (3.6, -3.6) if to_left else (-3.6, 3.6)
        y = self.room.look_y + y_offset
        self.actors.append(Actor([(t, x0, y, False), (t + 7.2 / speed, x1, y, False)], CLOTHES[self.rng.integers(len(CLOTHES))]))

    # ---- Play ----

    @staticmethod
    def _current(log, t):
        return [v for at, v in sorted(log, key=lambda q: q[0]) if at <= t][-1]

    def truth(self, t):
        return {k: self._current(v, t) for k, v in self.truth_log.items()}

    def frame(self, t, rng=None):
        rng = rng or self.rng
        layouts = {k: self._current(v, t) for k, v in self.layouts.items()}
        people = [p for p in (a.at(t) for a in self.actors) if p]
        light, shift = self.light(t), self.shift(t)
        # While nothing moves, a few pictures that differ only in noise are used in turn.
        key = repr((light, shift, people, {k: hash(tuple(v)) for k, v in layouts.items()}))
        if key != self._key:
            img, boxes = self.room.static(layouts), []
            if people:
                img, boxes = self.room.add_people(img, people)
            self._key, self._scene, self._shots, self._turn = key, (img, boxes), [], 0
        img, boxes = self._scene
        self._turn += 1
        if len(self._shots) < 7:
            self._shots.append(shoot(img, rng, light, self.noise, self.quality, shift))
            return self._shots[-1], self._detect(boxes, rng, shift)
        return self._shots[self._turn % 7], self._detect(boxes, rng, shift)

    def moving(self, t):
        return any(p and not p["seated"] for p in (a.at(t) for a in self.actors))

    def _detect(self, boxes, rng, shift):
        out = []
        for n, b in enumerate(boxes):  # far to near: later ones stand in front
            if any(covered(b, o) > 0.7 for o in boxes[n + 1 :]) or rng.random() < self.miss:
                continue
            w, h = b[2] - b[0], b[3] - b[1]
            q = b + rng.normal(0, 0.02, 4) * [w, h, w, h] + np.tile(shift, 2)
            q = np.clip(q, 0, [W, H, W, H])
            if q[2] - q[0] > 8 and q[3] - q[1] > 8:
                out.append([*q, rng.uniform(0.35, 0.5) if rng.random() < 0.05 else rng.uniform(0.6, 0.95)])
        return np.array(out, np.float32).reshape(-1, 5)

    def config(self, limits=None, camera="main") -> Config:
        cam = Camera(camera, "synthetic", (W, H), [list(UNIFORM)] if self.staff_uniform else [])
        tables = [TableConfig(t.name, t.seats, [View(camera, self.room.top_polygon(t).tolist(), self.room.zone_polygon(t).tolist())]) for t in self.room.tables]
        cfg = Config([cam], tables)
        if limits:
            cfg.limits = limits
        return cfg


class Boxes:
    """Hands the scenario's boxes to the pipeline in place of a model."""

    now = np.zeros((0, 5), np.float32)

    def detect(self, frame, t):
        return self.now


def prepare(restaurant, scenario, camera="main", frames=6):
    """Calibration: the room and each table's set picture, taken before anything happens."""
    from housecount_vision.align import CameraCheck

    w = restaurant.watchers[camera]
    shots = [shoot(scenario.room.static(), scenario.rng, noise=2, quality=75) for _ in range(frames)]
    w.check = CameraCheck(shots[0])
    w._start(shots[0])
    for look in w.looks.values():
        look.refs = [Reference(Picture.average([look.patch.cut(s) for s in shots], [look.patch.mask] * frames))]


def play(scenario, end, dt=0.5, start=0.0, limits=None, lost=lambda t: False, restaurant=None):
    """Runs the whole program over a scenario. Yields (t, restaurant, events)."""
    from housecount_vision.pipeline import Restaurant

    boxes = Boxes()
    r = restaurant or Restaurant(scenario.config(limits), {"main": boxes})
    if restaurant is None:
        prepare(r, scenario)
    boxes = r.watchers["main"].detector
    t = start - dt
    while t < end:
        # One picture a second is plenty while everybody is sitting still.
        t += dt if scenario.moving(t) or scenario.moving(t + 1) or t < start + 5 else 1.0
        if lost(t):
            yield t, r, r.step({"main": None}, t)
            continue
        frame, boxes.now = scenario.frame(t)
        yield t, r, r.step({"main": frame}, t)
