"""Follows boxes from frame to frame: overlap plus simple motion, two passes so weak detections
can continue a track but never start one."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field

import numpy as np

from .geometry import iou


@dataclass(eq=False)
class Track:
    id: int
    box: np.ndarray
    score: float
    born: float
    seen: float  # last time matched to a detection
    speed: np.ndarray = field(default_factory=lambda: np.zeros(2))
    hits: int = 1
    path: deque = field(default_factory=lambda: deque(maxlen=480))  # (t, centre x, top y, height)

    def guess(self, t):
        dt = min(t - self.seen, 1.0)
        return self.box + np.tile(self.speed * dt, 2)


class Tracker:
    def __init__(self, strong=0.5, weak=0.3, keep_s=3.0):
        self.strong, self.weak, self.keep_s = strong, weak, keep_s
        self.tracks: list[Track] = []
        self._next = 1

    def update(self, detections, t: float) -> list[Track]:
        """Returns tracks seen in this frame."""
        d = np.asarray(detections, float).reshape(-1, 5)
        free = list(self.tracks)
        d, late = d[d[:, 4] >= self.strong], d[(d[:, 4] >= self.weak) & (d[:, 4] < self.strong)]
        new = self._match(free, d, t)
        self._match(free, late, t)
        for row in new:
            if all(iou(row[:4], k.box) < 0.7 for k in self.tracks if k.seen == t):
                self.tracks.append(self._touch(Track(self._next, row[:4], row[4], t, t), row, t))
                self._next += 1
        self.tracks = [k for k in self.tracks if t - k.seen <= self.keep_s]
        return [k for k in self.tracks if k.seen == t]

    def _match(self, free, rows, t):
        pairs = []
        for n, row in enumerate(rows):
            for k in free:
                g = k.guess(t)
                o = iou(g, row[:4])
                if o < 0.15:  # fast walkers at a low frame rate may not overlap at all
                    size = max(row[2] - row[0], 1)
                    far = np.hypot(*((g[:2] + g[2:]) / 2 - (row[:2] + row[2:4]) / 2)) / size
                    ratio = (g[3] - g[1]) / max(row[3] - row[1], 1)
                    if far > 0.9 or not 0.6 < ratio < 1.6:
                        continue
                    o = 0.1 * (1 - far)
                pairs.append((o, n, k))
        used = set()
        for _, n, k in sorted(pairs, key=lambda p: -p[0]):
            if n in used or k not in free:
                continue
            used.add(n)
            free.remove(k)
            self._touch(k, rows[n], t)
        return [r for n, r in enumerate(rows) if n not in used]

    @staticmethod
    def _touch(k: Track, row, t):
        dt = t - k.seen
        if dt > 0:
            moved = ((row[:2] + row[2:4]) - (k.box[:2] + k.box[2:])) / 2
            k.speed = 0.6 * k.speed + 0.4 * moved / dt
            k.hits += 1
        k.box, k.score, k.seen = row[:4].copy(), float(row[4]), t
        k.path.append((t, (row[0] + row[2]) / 2, row[1], row[3] - row[1]))
        return k
