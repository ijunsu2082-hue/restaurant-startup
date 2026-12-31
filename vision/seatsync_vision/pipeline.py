"""Puts the parts together. A Restaurant is stepped with frames and a time, live or from a file."""

from __future__ import annotations

from collections import deque

import numpy as np

from .alerts import AlertBook
from .align import CameraCheck, Shift
from .config import Camera, Config
from .line import DoorLine, LineParty, Typical, suggest
from .look import LookLimits, TableLook, TablePatch, Verdict
from .people import People, Seating
from .state import Seen, TableMachine, ago
from .store import load_references, load_scene
from .tracker import Tracker


def scaled(polygon, camera: Camera, frame_shape):
    """Polygons follow the picture size, so a camera may later send a smaller stream."""
    if not camera.frame_size:
        return np.float32(polygon)
    return np.float32(polygon) * [frame_shape[1] / camera.frame_size[0], frame_shape[0] / camera.frame_size[1]]


def without_figures(boxes, figures, least=0.6):
    """Drops boxes that sit right on a statue or mannequin. Somebody standing next to one has a different box."""
    if not len(boxes) or not len(figures):
        return boxes
    f, b = np.float32(figures)[None], boxes[:, None]
    side = np.clip(np.minimum(b[..., 2:4], f[..., 2:4]) - np.maximum(b[..., :2], f[..., :2]), 0, None)
    both = side[..., 0] * side[..., 1]
    area = lambda r: (r[..., 2] - r[..., 0]) * (r[..., 3] - r[..., 1])
    return boxes[(both / (area(b) + area(f) - both)).max(1) < least]


class CameraWatcher:
    """Everything known through one camera."""

    LOOK_EVERY = 0.7  # seconds between looks at a table top
    JUDGE_EVERY = 1.4
    CHECK_EVERY = 3.0
    FOLLOW_EVERY = 60.0

    def __init__(self, cfg: Config, camera: Camera, detector, limits: LookLimits = LookLimits()):
        self.cfg, self.camera, self.detector, self.look_limits = cfg, camera, detector, limits
        self.tables = cfg.tables_in(camera.name)
        self.tracker = Tracker()
        self.looks: dict[str, TableLook] = {}
        self.top_px: dict[str, float] = {}
        self.verdicts: dict[str, Verdict] = {}
        self.boxes = np.zeros((0, 5))
        self.tracks = []
        self.shift = Shift("ok")
        self.check: CameraCheck | None = None
        self.shape = None
        self._due = {"look": -1e9, "judge": -1e9, "check": -1e9}
        self._followed: dict[str, float] = {}
        self.line: DoorLine | None = None
        self.line_left: list[LineParty] = []

    def _start(self, frame):
        self.shape = frame.shape
        zones = {}
        for t, v in self.tables:
            top = scaled(v.top, self.camera, frame.shape)
            zones[t.id] = scaled(v.zone, self.camera, frame.shape)
            look = TableLook(TablePatch(top, t.seats, t.area_m2), self.look_limits)
            look.refs = load_references(self.cfg, self.camera.name, t.id, look)
            self.looks[t.id] = look
            self.top_px[t.id] = float(look.patch.mask.sum() / look.patch.scale**2)
        areas = [scaled(a, self.camera, frame.shape) for a in self.camera.lines]
        cam = Camera(self.camera.name, self.camera.source, None, self.camera.staff_colors, [scaled(e, self.camera, frame.shape) for e in self.camera.exits], areas)
        self.seating = Seating(cam, zones, self.cfg.limits)
        if self.camera.lines and self.line is None:
            self.line = DoorLine(areas, self.cfg.limits, f"{self.camera.name}-L" if len(self.cfg.cameras) > 1 else "L")
        self.figures = [scaled([b[:2], b[2:]], self.camera, frame.shape).ravel() for b in self.camera.figures]
        if self.check is None:
            scene = load_scene(self.cfg, self.camera.name, (frame.shape[1], frame.shape[0]))
            self.check = CameraCheck(scene) if scene is not None else None

    def reload_references(self, table):
        if table in self.looks:
            look = self.looks[table]
            look.refs, look.live = load_references(self.cfg, self.camera.name, table, look), None

    def step(self, frame, t, unset=()) -> dict[str, Seen]:
        if self.shape != frame.shape:
            self._start(frame)
        if t - self._due["check"] >= self.CHECK_EVERY and self.check:
            self._due["check"] = t
            before = self.shift
            self.shift = self.check.update(frame)
            if self.shift.kind != before.kind:
                for look in self.looks.values():
                    look.forget_view()
        if self.shift.kind in ("moved", "blank"):
            health = "camera-moved" if self.shift.kind == "moved" else "no-picture"
            return {i.id: Seen(People(), None, health) for i, _ in self.tables}
        M = self.shift.matrix
        self.boxes = without_figures(np.asarray(self.detector.detect(frame, t)).reshape(-1, 5), self.figures)
        self.tracks = self.tracker.update(self.boxes, t)
        lights = [look.light for look in self.looks.values() if look.light is not None]
        light = np.median(lights, axis=0) if lights else None
        people = self.seating.update(frame, self.tracks, {k.id for k in self.tracker.tracks}, t, M, unset, light)
        if self.line:
            busy = {i for i, p in self.seating.people.items() if p.table or self.seating._is_staff(p)}
            self.line_left += self.line.update(self.tracks, busy, t, M)
        fresh = False
        if t - self._due["look"] >= self.LOOK_EVERY:
            self._due["look"] = t
            for look in self.looks.values():
                look.add(frame, self.boxes, M)
        if t - self._due["judge"] >= self.JUDGE_EVERY:
            self._due["judge"], fresh = t, True
            for name, look in self.looks.items():
                # Nothing to decide while guests are sitting there.
                self.verdicts[name] = Verdict("hidden") if people[name].guests else look.judge()
        return {i.id: Seen(people[i.id], self.verdicts.get(i.id) if fresh else None) for i, _ in self.tables}

    def follow(self, table, t):
        v = self.verdicts.get(table)
        if v and t - self._followed.get(table, -1e9) >= self.FOLLOW_EVERY:
            self._followed[table] = t
            self.looks[table].follow(v)


def merge(seen: list[tuple[float, Seen]]) -> Seen:
    """Several cameras on one table. Anybody any camera sees counts; the clearest look at the top wins."""
    good = [(s, o) for s, o in seen if o.health == "ok"]
    if not good:
        return max(seen, key=lambda p: p[0])[1]
    if len(good) == 1:
        return good[0][1]
    ppl = [o.people for _, o in good]
    most = max(ppl, key=lambda p: p.guests)
    since = [p.since for p in ppl if p.since is not None]
    people = People(
        guests=most.guests,
        since=min(since, default=None),
        others=max(p.others for p in ppl),
        staff=max(p.staff for p in ppl),
        visit=any(p.visit for p in ppl),
        hidden=all(p.hidden for p in ppl),
        gone_by_exit=any(p.gone_by_exit for p in ppl),
        confidence=most.confidence,
    )
    looks = [(o.look.view * size, o.look) for size, o in good if o.look and o.look.kind != "no-picture"]
    fallback = next((o.look for _, o in good if o.look), None)
    # A camera that can't see the table top never outvotes one that can.
    return Seen(people, max(looks, key=lambda p: (p[1].kind != "hidden", p[0]))[1] if looks else fallback)


class Restaurant:
    def __init__(self, cfg: Config, detectors: dict | None = None, limits: LookLimits = LookLimits()):
        """detectors: camera name to PersonDetector."""
        self.cfg = cfg
        self.watchers = {c.name: CameraWatcher(cfg, c, (detectors or {}).get(c.name), limits) for c in cfg.cameras if cfg.tables_in(c.name) or c.lines}
        self.machines = {t.id: TableMachine(t.id, cfg.limits) for t in cfg.tables}
        self.book = AlertBook(cfg.limits)
        self.time = 0.0
        self.stays: deque = deque(maxlen=50)
        self.greets: deque = deque(maxlen=50)
        self.cleans: deque = deque(maxlen=50)
        self.parties = 0
        self.sizes = {t.id: Typical() for t in cfg.tables}
        self.queue: list[dict] = []
        self.line_left: list[LineParty] = []  # left the line, not yet seen at a table
        self.taken: list[tuple[float, str]] = []  # tables taken lately: (since when, table)

    def step(self, frames: dict, t: float) -> list[dict]:
        """frames: camera name to picture, or None when that camera sends nothing. Returns events."""
        self.time = t
        unset = {k for k, m in self.machines.items() if m.status == "dirty" or (m.status == "free" and m.look in ("not-set", "cleared"))}
        views: dict[str, list] = {k: [] for k in self.machines}
        for name, w in self.watchers.items():
            frame = frames.get(name)
            if frame is None:
                w.verdicts.clear()
                for look in w.looks.values():
                    look.forget_view()
                got = {i.id: Seen(People(), None, "no-signal") for i, _ in w.tables}
            else:
                got = w.step(frame, t, unset)
            for table, s in got.items():
                views[table].append((w.top_px.get(table, 1.0), s))
        events = []
        for table, seen in views.items():
            m = self.machines[table]
            old, health = self._short(m), m.health
            now = merge(seen)
            changed = m.update(t, now)
            if now.people.guests:
                self.sizes[table].add(now.people.guests, t)
            if changed:
                events += self._learn(old, m, t)
                if m.status in ("free", "dirty"):
                    self._each_seating(table)
                events.append({"event": "state", "t": round(t, 2), "table": table, "from": old["status"], **self.describe(m)})
            elif m.health != health:
                events.append({"event": "health", "t": round(t, 2), "table": table, "health": m.health, "reason": m.reason})
            events += [{"event": f"alert-{what}", "t": round(t, 2), **vars(a)} for what, a in self.book.update(t, m)]
            if m.status == "free" and m.look == "set" and not merge(seen).people.others:
                for w in self.watchers.values():
                    if table in w.looks:
                        w.follow(table, t)
        events += self._door(t)
        for e in events:
            if e["event"] == "alert-raised" and e["kind"] == "table-ready":
                self._name_party(e)
        return events

    # ---- The line at the door ----

    ARRIVE_S = 180  # from leaving the line to being seen sitting down

    def _door(self, t) -> list[dict]:
        """Updates the line and says where each party that left it went."""
        standing = []
        for w in self.watchers.values():
            if w.line:
                standing += [p for p in w.line.parties if p.in_sight(t)]
                self.line_left += w.line_left
                w.line_left = []
        tables = []
        seats = {c.id: c.seats for c in self.cfg.tables}
        for m in self.machines.values():
            if m.status == "free" and m.look in ("not-set", "cleared"):
                continue  # free, but nobody can sit there yet
            tables.append({"id": m.id, "seats": seats[m.id], "freeIn": self.table_state(m)["freeIn"]})
        found = suggest(standing, tables)
        r = lambda v: round(v, 1)
        self.queue = [{"id": p.id, "size": p.size, "arrivedAt": r(p.arrived), "waited": r(t - p.arrived), "suggestedTableId": found[p.id][0], "suggestedIn": r(found[p.id][1])}
                      for p in sorted(standing, key=lambda p: p.arrived)]
        return self._where_they_went(t, seats)

    def _where_they_went(self, t, seats) -> list[dict]:
        """A table taken just after a party left the line was probably taken by them."""
        self.taken = [q for q in self.taken if t - q[0] <= 2 * self.ARRIVE_S]
        events = []
        for p in sorted(self.line_left, key=lambda p: p.left):
            fits = [q for q in self.taken if -5 <= q[0] - p.left <= self.ARRIVE_S and seats[q[1]] >= p.sizes.value]
            if fits:
                best = min(fits, key=lambda q: (q[1] != p.table, q[0]))
                self.taken.remove(best)
            elif t - p.left <= self.ARRIVE_S + self.cfg.limits.settle_s:
                continue
            self.line_left.remove(p)
            events.append(self._line_event(p, best[1] if fits else None, t))
        return events

    @staticmethod
    def _line_event(p: LineParty, table, t):
        return {"event": "line", "t": round(t, 2), "id": p.id, "size": p.sizes.value or 1, "waited": round(p.left - p.arrived, 1), "leftAgo": round(t - p.left, 1), "table": table}

    def _name_party(self, event):
        q = next((q for q in self.queue if q["suggestedTableId"] == event["tableId"]), None)
        if q:
            detail = f"Clean and set. For the party of {q['size']} waiting {ago(q['waited'])} at the door"
            event["detail"] = detail
            for a in self.book.alerts:
                if a.id == event["id"]:
                    a.detail = detail

    def mark_clean(self, table: str) -> list[dict]:
        m = self.machines[table]
        old = self._short(m)
        m.mark_clean(self.time)
        self._each_seating(table)
        if old["status"] == "free":
            return []
        return self._learn(old, m, self.time) + [{"event": "state", "t": round(self.time, 2), "table": table, "from": old["status"], **self.describe(m)}]

    def _each_seating(self, table):
        for w in self.watchers.values():
            if table in w.looks:
                w.seating.party_left(table)

    @staticmethod
    def _short(m):
        return {"status": m.status, "seated_at": m.seated_at, "greeted_at": m.greeted_at, "dirty_since": m.dirty_since, "last": m.last_guest}

    def _learn(self, old, m, t) -> list[dict]:
        """Keeps the averages, and returns what the weekly report needs: finished visits and clearings."""
        facts, was_seated = [], old["status"] in ("waiting", "served")
        if was_seated and m.status in ("free", "dirty"):
            # "not-set" straight after a stay means it was staff laying the table, not a party.
            if not (m.status == "free" and m.look == "not-set"):
                last = old["last"] if old["last"] is not None else t
                waited = None if old["greeted_at"] is None else round(old["greeted_at"] - old["seated_at"], 1)
                facts.append({"event": "party", "t": round(t, 2), "table": m.id, "size": self.sizes[m.id].value or 1, "stayed": round(last - old["seated_at"], 1),
                              "seatedAgo": round(t - old["seated_at"], 1), "waited": waited})
            self.sizes[m.id] = Typical()
        if old["status"] == "dirty" and m.status == "free" and not m.by_staff:
            facts.append({"event": "clean", "t": round(t, 2), "table": m.id, "took": round(t - old["dirty_since"], 1)})
        if m.status == "waiting":
            self.parties += 1
            self.taken.append((m.seated_at, m.id))
        if m.status == "served":
            self.greets.append(m.greeted_at - m.seated_at)
        if old["status"] in ("waiting", "served") and m.status == "dirty" and old["last"]:
            self.stays.append(old["last"] - old["seated_at"])
        if old["status"] == "dirty" and m.status == "free" and not m.by_staff:
            self.cleans.append(t - old["dirty_since"])
        return facts

    @staticmethod
    def describe(m: TableMachine) -> dict:
        return {"status": m.status, "look": m.look, "confidence": round(m.confidence, 2), "reason": m.reason}

    # ---- The website's shape ----

    def table_state(self, m: TableMachine) -> dict:
        t, lim = self.time, self.cfg.limits
        mean = lambda q, d: float(np.mean(q)) if len(q) >= 3 else d
        stay, clean = mean(self.stays, lim.typical_stay_s), mean(self.cleans, lim.typical_clean_s)
        start = m.seated_at if m.status in ("waiting", "served") else m.dirty_since
        timer = max(t - start, 0.0) if start is not None else 0.0
        free_in = 0.0 if m.status == "free" else max(clean - timer, 15.0) if m.status == "dirty" else max(stay - timer, 60.0) + clean
        r = lambda v: None if v is None else round(v, 1)
        return {"id": m.id, "status": m.status, "partyId": m.party_id, "partySize": m.party_size, "seatedAt": r(m.seated_at), "greetedAt": r(m.greeted_at),
                "dirtySince": r(m.dirty_since), "timer": r(timer), "freeIn": r(free_in)}

    def state(self, clock: float = 0.0) -> dict:
        ms = list(self.machines.values())
        seats = {c.id: c.seats for c in self.cfg.tables}
        count = lambda *s: sum(m.status in s for m in ms)
        avg = lambda q: round(float(np.mean(q)), 1) if q else 0
        return {
            "time": round(self.time, 1),
            "clock": round(clock, 1),
            "running": True,
            "speed": 1,
            "tables": [self.table_state(m) for m in ms],
            "queue": self.queue,
            "alerts": [dict(vars(a)) for a in self.book.alerts],
            "stats": {"free": count("free"), "seated": count("waiting", "served"), "dirty": count("dirty"), "guests": sum(m.party_size for m in ms),
                      "avgGreetSeconds": avg(self.greets), "avgTurnoverSeconds": avg(self.cleans), "partiesSeated": self.parties},
            # Not in the website's types: the table's seats, why it is in its state, and how sure that is.
            "details": {m.id: {"seats": seats[m.id], "look": m.look, "health": m.health, "confidence": round(m.confidence, 2), "reason": m.reason} for m in ms},
        }
