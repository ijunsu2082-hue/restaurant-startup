"""Whole-program test: random services in made-up rooms, scored against the script.

    python -m synthetic.evaluate --pool held_out --services 8

The thresholds were chosen on the dev pool. Held-out rooms use other seeds, cloths, plates and napkins.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np

from .look_eval import SEED0
from .render import Light
from .scenario import Scenario, play

FULL = {"waiting": "seated", "served": "seated", "free": "free", "dirty": "dirty"}


def script(seed, pool, uniform):
    """A random service of about 13 minutes on three tables, with short meals so more visits fit."""
    s = Scenario(seed, pool, 3, staff_uniform=uniform, noise=0, quality=60)
    g = np.random.default_rng(seed + 9)
    s.noise, s.quality = g.uniform(1.8, 4), g.uniform(45, 85)
    visits = []
    for t in s.room.tables:
        kind = g.choice(["used", "none", "napkin", "glass", "unused"], p=[0.45, 0.2, 0.1, 0.1, 0.15])
        if kind == "unused":
            for at in g.uniform(60, 700, 3):  # staff straighten things on a table nobody uses
                s.staff(t.name, at, g.uniform(5, 40), busy=True)
            visits.append((t.name, str(kind), None, None, None, 0))
            continue
        n = int(g.integers(1, t.seats + 1)) if t.seats < 6 else int(g.integers(2, 6))
        start = g.uniform(40, 140)
        stay = g.uniform(60, 130) if kind == "none" else g.uniform(200, 330)
        leave = start + stay
        party = s.party(t.name, start, leave, n, kind)
        if kind != "none":
            s.staff(t.name, start + g.uniform(45, 90), g.uniform(6, 20))
            if g.random() < 0.6:
                out = start + g.uniform(110, 130)
                s.trip(party[0], out, out + g.uniform(35, 60))
        clear = leave + n + (220 if n == 1 else 0) + g.uniform(80, 130)
        ready = None
        if kind != "none":
            s.clear(t.name, clear, g.uniform(15, 30))
            relay = clear + g.uniform(50, 90)
            hold = g.uniform(25, 40)
            s.relay(t.name, relay, hold)
            ready = relay + hold
        visits.append((t.name, str(kind), start, leave + n, ready, n))
    for at in np.arange(10, 780, g.uniform(45, 80)):
        s.passer(at + g.uniform(0, 20), g.uniform(0.75, 1.25), to_left=bool(g.random() < 0.5))
    dim, warm, tilt = g.uniform(0.4, 1.0), g.uniform(0, 1), g.uniform(-0.15, 0.15)
    sun = (float(g.uniform(0.1, 0.7)), float(g.uniform(0.25, 0.55)), 0.25, 0.3, float(g.uniform(0.2, 0.4))) if g.random() < 0.35 else None

    def light(t):
        k = round(min(max((t - 100) / 500, 0), 1), 2)
        return Light(1 - k * (1 - dim), k * warm, (k * tilt, 0.0), sun if sun and 250 < t < 500 else None)

    s.light = light
    if g.random() < 0.4:
        at, dx, dy = g.uniform(100, 600), g.uniform(-7, 7), g.uniform(-5, 5)
        s.shift = lambda t: (dx, dy) if t > at else (0.0, 0.0)
    return s, visits


def one_service(job):
    seed, pool, uniform = job
    cv2.setNumThreads(1)
    s, visits = script(seed, pool, uniform)
    end = max([v[4] or 700 for v in visits] + [700]) + 40
    log = defaultdict(list)
    confusion = Counter()
    before = 0.0
    for t, r, _ in play(s, end):
        step, before = t - before, t
        truth = s.truth(t)
        for name, m in r.machines.items():
            log[name].append((t, m.status, m.party_size, m.reason))
            confusion[truth[name], FULL[m.status]] += step
            if truth[name] == "free" and len(set(v for _, v in s.truth_log[name][: 1 + sum(at <= t for at, _ in s.truth_log[name][1:])])) == 1:
                confusion["unused", FULL[m.status]] += step
    rows = []
    for name, kind, start, left, ready, n in visits:
        got = log[name]
        during = lambda a, b: [x for x in got if a <= x[0] < b]
        row = {"seed": seed, "table": name, "kind": kind, "guests": n}
        if kind == "unused":
            row["wrong_dirty"] = any(x[1] == "dirty" for x in got)
            row["wrong_seated"] = any(x[1] in ("waiting", "served") for x in got)
        else:
            row["wrong_dirty"] = any(x[1] == "dirty" for x in (got if kind == "none" else during(0, left)))
            row["seen_seated"] = any(x[1] in ("waiting", "served") for x in during(start, left))
            row["dropped"] = any(a[1] in ("waiting", "served") and b[1] in ("free", "dirty") for a, b in zip(during(start, left), during(start, left)[1:]))
            row["served"] = any(x[1] == "served" for x in got)
            after = during(left, ready or 1e9)
            row["dirty_at"] = next((x[0] - left for x in after if x[1] == "dirty"), None)
            row["ended_free"] = got[-1][1] == "free"
            if ready:
                row["free_early"] = row["dirty_at"] is not None and any(x[1] == "free" for x in during(left + row["dirty_at"], ready - 12))
                row["free_at"] = next((x[0] - ready for x in got if x[0] >= ready - 12 and x[1] == "free"), None)
        rows.append(row)
    return confusion, rows


def run(pool, services, workers=2, uniform=True, first=0):
    jobs = [(SEED0[pool] + 500 + first + k, pool, uniform) for k in range(services)]
    confusion, rows = Counter(), []
    with ProcessPoolExecutor(workers) as ex:
        for c, r in ex.map(one_service, jobs):
            confusion += c
            rows += r
    return confusion, rows


def share(rows, key):
    return f"{sum(bool(r[key]) for r in rows)} of {len(rows)}"


def report(confusion, rows):
    names = ["free", "seated", "dirty"]
    print("Table minutes, truth down, program across (includes the seconds it waits on purpose before deciding)")
    print(f"{'':10}" + "".join(f"{n:>9}" for n in names))
    for a in names:
        print(f"{a:10}" + "".join(f"{confusion[a, b] / 60:>9.1f}" for b in names))
    of = lambda *k: [r for r in rows if r["kind"] in k]
    laid = sum(confusion["unused", b] for b in names) / 3600
    print(f"\nLaid tables wrongly called dirty:                      {share(rows, 'wrong_dirty')} tables; {confusion['unused', 'dirty']:.0f} s in {laid:.1f} hours of laid tables nobody had used")
    print(f"(Truth free, program dirty, above: the {confusion['free', 'dirty']:.0f} s it takes to be sure after staff lay a table again.)")
    print(f"Unused tables called seated (staff at work):          {share(of('unused'), 'wrong_seated')}" if of("unused") else "")
    sat = of("used", "none", "napkin", "glass")
    print(f"Parties noticed:                                      {share(sat, 'seen_seated')}")
    print(f"Parties dropped while still there:                    {share(sat, 'dropped')}")
    fed = of("used", "napkin", "glass")
    print(f"Waiter's visit noticed:                               {share(fed, 'served')}")
    for kind, text in (("used", "Used tables called dirty"), ("napkin", "Only a crumpled napkin left, called dirty"), ("glass", "Only a used glass left, called dirty")):
        got = [r for r in of(kind)]
        if got:
            delays = [r["dirty_at"] for r in got if r["dirty_at"] is not None]
            print(f"{text + ':':54}{sum(r['dirty_at'] is not None for r in got)} of {len(got)}" + (f", after {np.median(delays):.0f} s (median)" if delays else ""))
    print(f"Sat briefly, touched nothing, back to free:           {share(of('none'), 'ended_free')}" if of("none") else "")
    dirty = [r for r in fed if r["dirty_at"] is not None]
    print(f"Called ready before it was laid again:                {share(dirty, 'free_early')}")
    back = [r["free_at"] for r in dirty if r.get("free_at") is not None]
    print(f"Called ready after clearing and laying:               {len(back)} of {len(dirty)}" + (f", {np.median(back):.0f} s after staff finished (median)" if back else ""))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--pool", choices=list(SEED0), default="held_out")
    ap.add_argument("--services", type=int, default=8)
    ap.add_argument("--first", type=int, default=0)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--no-uniform", action="store_true", help="staff wear ordinary clothes")
    ap.add_argument("--list", action="store_true", help="print every table that went wrong")
    a = ap.parse_args()
    confusion, rows = run(a.pool, a.services, a.workers, not a.no_uniform, a.first)
    report(confusion, rows)
    if a.list:
        for r in rows:
            bad = r["wrong_dirty"] or r.get("wrong_seated") or r.get("dropped") or r.get("free_early") or not r.get("seen_seated", True) or not r.get("ended_free", True) or (r["kind"] not in ("none", "unused") and (not r["served"] or r["dirty_at"] is None))
            if bad:
                print(r)
