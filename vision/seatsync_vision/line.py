"""The line at the door, in one camera, and which table each party should get.

Works from boxes only: who stands in the marked area, since when, and next to whom.
"""

from __future__ import annotations

from collections import Counter, deque
from dataclasses import dataclass, field

import numpy as np

from .config import Limits
from .geometry import apply, iou, stands_in


class Typical:
    """The number that held for the longest time, so one odd frame doesn't change a party's size."""

    def __init__(self):
        self.held, self._last = Counter(), None

    def add(self, n: int, t: float):
        if n > 0:
            self.held[n] += 1e-6 if self._last is None else min(max(t - self._last, 1e-6), 5.0)
        self._last = t

    @property
    def value(self) -> int:
        return max(self.held, key=lambda n: (self.held[n], n), default=0)


class _Standing:
    """One person in the area: since when, and the place where they last stood still."""

    def __init__(self, box, t, appeared=False):
        self.entered, self.first = t, t
        self.appeared = appeared  # first noticed inside the area, rather than seen walking into it
        self.still = t  # when they were last at their place
        self.start, self.since = None, t  # since when they are roughly where they are now
        self.lately: deque = deque()  # (t, x, y) of the feet over the last few seconds
        self.home = None  # the place where they last stood still
        self.see(box, t)

    def see(self, box, t):
        self.box, self.last = box, t
        self.tall = max(box[3] - box[1], 1.0)
        self.at = np.array([(box[0] + box[2]) / 2, box[3]])
        if self.start is None or np.hypot(*(self.at - self.start)) > 0.4 * self.tall:
            self.start, self.since = self.at, t
        self.lately.append((t, *self.at))
        while t - self.lately[0][0] > 4:
            self.lately.popleft()
        if t - self.lately[0][0] >= 3:
            p = np.array(self.lately)[:, 1:]
            if np.hypot(*(np.percentile(p, 90, axis=0) - np.percentile(p, 10, axis=0))) < 0.2 * self.tall:
                self.home = np.median(p, axis=0)
        if self.home is None or np.hypot(*(self.at - self.home)) < 0.3 * self.tall:
            self.still = t

    @property
    def wandered(self) -> bool:
        return self.home is not None and np.hypot(*(self.at - self.home)) > 0.6 * self.tall

    def gap(self, other) -> float:
        """How far apart two people stand, in body heights."""
        a, b = (p.at if p.home is None else p.home for p in (self, other))
        return float(np.hypot(*(a - b))) / max(self.tall, other.tall)


@dataclass(eq=False)
class LineParty:
    id: str
    arrived: float
    members: dict[int, _Standing] = field(default_factory=dict)
    sizes: Typical = field(default_factory=Typical)
    left: float = 0.0  # when the last of them was seen in the line
    table: str | None = None  # the table suggested for them

    @property
    def size(self) -> int:
        return max(len(self.members), self.sizes.value)  # they walk off one by one, but it stays one party

    def in_sight(self, t) -> bool:
        return any(t - m.last <= 8 for m in self.members.values())


class DoorLine:
    TOGETHER_S = 20  # a party walks in within this time
    NEXT_TO = 0.6  # and stands this close, in body heights

    def __init__(self, areas, limits: Limits, prefix="L"):
        self.areas, self.limits, self.prefix = areas, limits, prefix
        self.parties: list[LineParty] = []
        self.coming: dict[int, _Standing] = {}  # in the area, but perhaps only walking through
        self._next = 1

    def update(self, tracks, skip, t, shift=None) -> list[LineParty]:
        """tracks: people seen in this frame. skip: ids of staff and of people at tables. Returns parties that left."""
        areas = [np.float32(a if shift is None else apply(shift, a)) for a in self.areas]
        for k in tracks:
            if k.id in skip or not stands_in(areas, k.box):
                continue
            home = next((p for p in self.parties if k.id in p.members), None) or self._taken_over(k, t)
            if home:
                home.members[k.id].see(k.box, t)
                continue
            if k.id in self.coming:
                self.coming[k.id].see(k.box, t)
            else:
                self.coming[k.id] = _Standing(k.box, t, t - k.born < 0.8)
        gone = self.limits.line_gone_s
        self.coming = {i: c for i, c in self.coming.items() if t - c.last <= 3 and i not in skip}
        ready = [i for i, c in self.coming.items() if t - c.since >= self.limits.line_settle_s]
        for i in sorted(ready, key=lambda i: self.coming[i].entered):
            self._join(i, self.coming.pop(i), t)
        closed = []
        for p in self.parties:
            # A number that now belongs to a waiter was probably mixed up in passing: only time drops a person.
            for i in [i for i, m in p.members.items() if t - m.last > gone]:
                p.left = max(p.left, p.members.pop(i).last)
            if p.members:
                p.sizes.add(len(p.members), t)
            else:
                closed.append(p)
        self.parties = [p for p in self.parties if p.members]
        return closed

    def _taken_over(self, k, t) -> LineParty | None:
        """Somebody the tracker lost for a moment and now knows by a new number."""
        for p in self.parties:
            for i, m in p.members.items():
                # Lost before this one appeared. Otherwise it is the person standing next to them.
                if m.last < k.born and iou(m.box, k.box) > 0.5:
                    p.members[k.id] = p.members.pop(i)
                    self.coming.pop(k.id, None)
                    return p
        return None

    def _join(self, i, person: _Standing, t):
        # Somebody walked past, and the tracker followed them, or it mixed up neighbours: whoever turns up beside a
        # party at the moment it loses sight of one of its own is that person, not a newcomer. Newcomers are seen walking in.
        lost = [(m.gap(person), n, p) for p in self.parties for n, m in p.members.items()
                if (t - m.last > 3 or m.wandered) and (person.appeared or person.first - m.still < 4)]
        gap, n, p = min(lost, key=lambda q: q[0], default=(9.0, None, None))
        if gap <= self.NEXT_TO:
            person.entered = p.members.pop(n).entered
            p.members[i] = person
            return
        near = {p.id for p in self.parties for m in p.members.values() if abs(m.entered - person.entered) <= self.TOGETHER_S and m.gap(person) <= self.NEXT_TO}
        mine = [p for p in self.parties if p.id in near]
        if not mine:
            mine = [LineParty(f"{self.prefix}{self._next}", person.entered)]
            self._next += 1
            self.parties += mine
        party = mine[0]
        party.members[i] = person
        for other in mine[1:]:  # this person stands between two halves of one group
            party.members |= other.members
            party.arrived = min(party.arrived, other.arrived)
            self.parties.remove(other)
        party.arrived = min(party.arrived, person.entered)


def suggest(parties: list[LineParty], tables: list[dict]) -> dict[str, tuple[str | None, float]]:
    """First come, first served: each party gets the soonest table that fits, and no table goes to two parties.

    tables: id, seats, freeIn. A table that is free now but not set for guests should be left out by the caller.
    Returns party id -> (table, seconds until it is free).
    """
    taken, out = set(), {}
    for p in sorted(parties, key=lambda p: p.arrived):
        fits = [d for d in tables if d["seats"] >= p.size and d["id"] not in taken]
        best = min(fits, key=lambda d: (d["freeIn"], d["seats"], d["id"]), default=None)
        kept = next((d for d in fits if d["id"] == p.table), None)
        # Don't flip between two tables that are about equally soon.
        if best and kept and best["freeIn"] > 0 and kept["freeIn"] < best["freeIn"] + 60:
            best = kept
        p.table = best["id"] if best else None
        out[p.id] = (p.table, best["freeIn"] if best else 0.0)
        if best:
            taken.add(best["id"])
    return out
