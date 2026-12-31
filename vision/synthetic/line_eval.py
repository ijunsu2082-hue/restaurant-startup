"""How well the line at the door is counted, over many made-up parties. Boxes only, so it is quick.

    python -m synthetic.line_eval --rooms 40
"""

from __future__ import annotations

import argparse
from collections import Counter

import numpy as np

from seatsync_vision.config import Limits
from seatsync_vision.geometry import iou
from seatsync_vision.line import DoorLine
from seatsync_vision.tracker import Tracker

from .practice import Practice, line_area
from .scenario import UNIFORM


def room(seed, minutes=14, dt=0.5):
    """Returns the script's parties and the counted ones, each as (arrived, left, size)."""
    p = Practice(seed, minutes)
    rng = np.random.default_rng(seed + 77)
    line, k, left = DoorLine([line_area(p.room)], Limits()), Tracker(), []
    y = p.room.look_y + 0.9
    waiting = sorted((round(a.path[1][0]), round(a.path[6][0])) for a in p.actors if len(a.path) > 8 and abs(a.path[1][2] - y) < 0.1 and a.path[1][1] > 1.8)
    truth = []
    for come, go in waiting:
        if truth and come - truth[-1][0] < 8 and abs(go - truth[-1][1]) < 8:
            truth[-1][2] += 1
        else:
            truth.append([come, go, 1])
    for t in np.arange(0, minutes * 60, dt):
        people = sorted((q for q in (a.at(t) for a in p.actors) if q), key=lambda q: -q["y"])
        true = [p.room._visible_box(p.room.person_box(q["x"], q["y"], q["seated"]), q) for q in people]
        seen = k.update(p._detect(true, rng, (0, 0)), t)
        skip = set()
        for s in seen:  # stands in for the uniform and the table zones
            n = max(range(len(true)), key=lambda n: iou(true[n], s.box), default=None)
            if n is not None and (people[n]["color"] == UNIFORM or people[n]["seated"]):
                skip.add(s.id)
        left += line.update(seen, skip, t)
    left += line.parties
    return truth, [(q.arrived, q.left or t, q.sizes.value) for q in left], minutes * 60


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--rooms", type=int, default=40)
    a.add_argument("--first", type=int, default=1000)
    a = a.parse_args()
    n = Counter()
    off = []
    for seed in range(a.first, a.first + a.rooms):
        truth, got, end = room(seed)
        got = list(got)
        for come, go, size in truth:
            if go > end - 40:
                got = [g for g in got if abs(g[0] - come) > 25]
                continue
            n["parties"] += 1
            hit = min((g for g in got if abs(g[0] - come) <= 15 and abs(g[1] - go) <= 15), key=lambda g: abs(g[2] - size), default=None)
            if hit:
                got.remove(hit)
                n["found"] += 1
                n["right size"] += hit[2] == size
                off.append(abs((hit[1] - hit[0]) - (go - come)))
        n["extra"] += len(got)
    print(f"{n['parties']} parties: {n['found']} found with the right start and end, {n['right size']} with the right size, {n['extra']} counted that weren't there")
    print(f"Wait off by {np.median(off):.0f} s in the middle case, {np.percentile(off, 95):.0f} s at worst in 95 of 100")


if __name__ == "__main__":
    main()
