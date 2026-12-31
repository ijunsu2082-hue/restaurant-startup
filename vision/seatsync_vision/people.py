"""Who is sitting where, in one camera. Works from boxes, dwell time and uniform colour only."""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

from .config import Camera, Limits
from .geometry import apply, covered, inside, iou, stands_in


@dataclass
class People:
    """What one camera, or all of them together, can say about the people at one table."""

    guests: int = 0
    since: float | None = None  # when the first of them arrived
    others: int = 0  # at the table but not seated: staff, or somebody just arriving
    staff: int = 0
    visit: bool = False  # a waiter's visit was just seen
    hidden: bool = False  # somebody stands in front of where a guest was
    gone_by_exit: bool = False  # every guest was seen leaving through an exit
    confidence: float = 0.0


@dataclass(eq=False)
class _Person:
    table: str | None = None
    entered: float = 0.0
    last_in: float = 0.0
    settled: bool = False
    home: str | None = None  # table they were a guest of
    uniform: float = 0.0
    looks: int = 0
    visited: set = field(default_factory=set)
    came_in: bool = False  # seen walking up to the table, rather than first noticed at it
    tall: tuple | None = None  # height and head position on arrival, still on their feet
    box: np.ndarray | None = None


@dataclass(eq=False)
class _Ghost:
    box: np.ndarray
    entered: float
    lost: float


def torso_match(frame, box, colors, light=None) -> float | None:
    """Share of the torso that has a uniform colour. Compares tint first and allows for dimmer light.

    light: how each colour channel has changed since calibration, so evening lamps don't change the uniform.
    """
    x1, y1, x2, y2 = box
    w, h = x2 - x1, y2 - y1
    a, b = max(int(x1 + 0.3 * w), 0), max(int(y1 + 0.25 * h), 0)
    part = frame[b : max(int(y1 + 0.5 * h), b + 1), a : max(int(x1 + 0.7 * w), a + 1)]
    if part.size < 60:
        return None
    px = cv2.resize(part, (12, 12), interpolation=cv2.INTER_AREA).reshape(-1, 3).astype(float)
    if light is not None:
        px = px / np.clip(light, 0.2, 3)
    px += 6
    best = 0.0
    for c in colors:
        c = np.array(c, float) + 6
        tint = np.abs(np.log(px / px.mean(1, keepdims=True)) - np.log(c / c.mean())).max(1)
        light = np.log(px.mean(1) / c.mean())
        best = max(best, float(((tint < 0.22) & (light > -1.1) & (light < 0.45)).mean()))
    return best


class Seating:
    def __init__(self, camera: Camera, zones: dict[str, list], limits: Limits):
        self.camera, self.zones, self.limits = camera, zones, limits
        self.people: dict[int, _Person] = {}
        self.ghosts: dict[str, list[_Ghost]] = {t: [] for t in zones}
        self.party: dict[str, dict[int, bool]] = {t: {} for t in zones}  # guest track -> left by an exit
        self.first_guest: dict[str, float | None] = {t: None for t in zones}

    def update(self, frame, tracks, live_ids, t, shift=None, unset=(), light=None) -> dict[str, People]:
        """tracks: seen in this frame. live_ids: every track still remembered. unset: tables not ready."""
        move = (lambda p: p) if shift is None else (lambda p: apply(shift, p))
        zones = {k: np.float32(move(z)) for k, z in self.zones.items()}
        exits = [np.float32(move(e)) for e in self.camera.exits]
        lines = [np.float32(move(a)) for a in self.camera.lines]
        visits = set()
        for k in tracks:
            p = self.people.setdefault(k.id, _Person())
            p.box = k.box
            if self.camera.staff_colors and frame is not None:
                m = torso_match(frame, k.box, self.camera.staff_colors, light)
                if m is not None:
                    p.looks += 1
                    p.uniform += (m - p.uniform) / min(p.looks, 15)
            # Somebody waiting in the line may stand right behind a table. They are not its guest.
            table = None if lines and not p.settled and stands_in(lines, k.box) else self._table(k.box, zones, p.table)
            if table != p.table and (table or t - p.last_in > 2.0):
                self._leave(p, visits)
                if table:
                    p.table, p.entered, p.settled = table, t, False
                    p.came_in, p.tall = t - k.born > 0.4, None
                    self._return(p, k, t)
            if table:
                p.last_in = t
                self._settle(p, k, t, table in unset)
            if p.home and any(inside(e, (k.box[0] + k.box[2]) / 2, k.box[3] - 0.1 * (k.box[3] - k.box[1])) for e in exits):
                self.party[p.home][k.id] = True
        by_id = {k.id: k for k in tracks}
        for i in [i for i in self.people if i not in live_ids]:
            self._lost(i, t, visits)
        out = {}
        for name in self.zones:
            here = [(i, p) for i, p in self.people.items() if p.table == name]
            guests = [(i, p) for i, p in here if p.settled]
            staff = [p for _, p in here if not p.settled and self._is_staff(p)]
            if guests and self.first_guest[name] is None:
                self.first_guest[name] = min(p.entered for _, p in guests)
            for i, p in here:  # somebody in uniform counts while still at the table
                if self.camera.staff_colors and not p.settled and self._is_staff(p) and p.last_in - p.entered >= self.limits.staff_s and self._after_guests(name, p):
                    visits.add(name)
            ghosts = self.ghosts[name] = [g for g in self.ghosts[name] if t - g.lost < 900]
            blockers = [k.box for k in tracks if not (self.people[k.id].settled and self.people[k.id].table == name)]
            party = self.party[name]
            out[name] = People(
                guests=len(guests),
                since=min((p.entered for _, p in guests), default=None),
                others=len(here) - len(guests),
                staff=len(staff),
                visit=name in visits,
                hidden=not guests and any(covered(g.box, b) > 0.4 for g in ghosts for b in blockers),
                gone_by_exit=not guests and bool(party) and all(party.values()),
                confidence=float(np.mean([by_id[i].score if i in by_id else 0.4 for i, _ in guests])) if guests else 0.0,
            )
        return out

    def party_left(self, name):
        """The state machine closed this party: forget it."""
        self.ghosts[name].clear()
        self.party[name].clear()
        self.first_guest[name] = None
        for p in self.people.values():
            if p.home == name and p.table != name:
                p.home = None

    # ---- One person ----

    @staticmethod
    def _table(box, zones, current):
        x = np.linspace(box[0], box[2], 5)[1:4]
        y = box[1] + (box[3] - box[1]) * np.array([0.45, 0.68, 0.9])
        share = {n: sum(inside(z, a, b) for a in x for b in y) for n, z in zones.items()}
        if share.get(current, 0) >= 4:
            share[current] += 1.5
        best = max(share, key=share.get, default=None)
        return best if best is not None and share[best] >= 5 else None

    def _is_staff(self, p):
        return (p.looks >= 4 and p.uniform > 0.5) or len(p.visited) >= 3

    def _settle(self, p, k, t, unset):
        stay = t - p.entered
        # A guest may wear the uniform's colour: nobody serving stands still for minutes on end.
        lim = self.limits
        need = 1.5 * lim.visit_max_s if self._is_staff(p) else lim.settle_unset_s if unset else lim.settle_s
        if stay > 1.5 and p.tall is None:
            p.tall = self._on_arrival(k, p.entered)
        if p.settled or stay < need:
            return
        if not self.camera.staff_colors and not self._sat_down(p, k, t):
            # No uniform to go by and no sign of sitting down: this may be staff laying the table.
            if stay < (lim.settle_standing_s if p.came_in else lim.settle_unsure_s):
                return
        recent = np.array([q[1:] for q in k.path if t - q[0] <= max(12, need * 0.6)])
        height = np.median(recent[:, 2])
        if len(recent) >= 4 and recent[:, 0].std() < 0.13 * height and recent[:, 1].std() < 0.13 * height:
            p.settled, p.home = True, p.table
            self.party[p.table][k.id] = False

    @staticmethod
    def _on_arrival(k, entered):
        first = np.array([q[1:] for q in k.path if entered - 0.6 <= q[0] <= entered + 1.5])
        return (float(np.percentile(first[:, 1], 25)), float(np.percentile(first[:, 2], 75))) if len(first) else None

    @staticmethod
    def _sat_down(p, k, t) -> bool:
        """Sitting down lowers the head and shortens the box, and it stays that way. Leaning over to wipe doesn't last."""
        if not p.came_in or p.tall is None:
            return False
        recent = np.array([q[1:] for q in k.path if t - q[0] <= 12])
        top, height = p.tall
        dropped = (recent[:, 1] - top) / height
        return float(np.percentile(dropped, 20)) > 0.10 and float(np.percentile(recent[:, 2], 80)) < 0.88 * height

    def _return(self, p, k, t):
        """The same seat is taken again soon after a guest was lost there: the tracker dropped them, not the chair."""
        for g in self.ghosts[p.table]:
            o = iou(g.box, k.box)
            if o > 0.55 or (o > 0.3 and t - g.lost < 20):
                if self._is_staff(p):
                    return
                p.entered, p.settled, p.home = g.entered, True, p.table
                self.ghosts[p.table].remove(g)
                self.party[p.table][k.id] = False
                return

    def _after_guests(self, table, p):
        first = self.first_guest.get(table)
        return first is not None and p.entered > first + 15

    def _leave(self, p, visits):
        if p.table is None:
            return
        stay = p.last_in - p.entered
        if self._after_guests(p.table, p) and self.limits.visit_s <= stay <= self.limits.visit_max_s:
            p.visited.add(p.table)
            # Without a uniform to go by, somebody who comes to a seated table for a short while is a waiter.
            if not self.camera.staff_colors or self._is_staff(p):
                visits.add(p.table)
        p.table, p.settled = None, False

    def _lost(self, i, t, visits):
        p = self.people.pop(i)
        guest = p.settled and not self.party.get(p.table, {}).get(i)
        brief = p.last_in - p.entered <= self.limits.visit_max_s and self._after_guests(p.table, p)
        if guest and not brief:
            self.ghosts[p.table].append(_Ghost(p.box, p.entered, p.last_in))
        else:
            self._leave(p, visits)
