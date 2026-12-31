"""The weekly report, worked out from the event files the tracker writes while it runs."""

from __future__ import annotations

import json
import math
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

from .config import Limits

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
HEARTBEAT_S = 600  # the tracker notes this often that it is watching


def read_events(folder) -> list[dict]:
    """Every readable line of every event file, oldest first. A line cut off by a power cut is skipped."""
    rows = []
    for f in sorted(Path(folder).glob("*.jsonl")):
        with f.open(encoding="utf-8", errors="replace") as lines:
            for line in lines:
                try:
                    row = json.loads(line)
                    row["when"] = datetime.fromisoformat(row["at"])
                    row["event"]
                except (ValueError, KeyError, TypeError):
                    continue
                rows.append(row)
    return sorted(rows, key=lambda r: r["when"])


def _hours(start: datetime, end: datetime):
    """The clock hours a visit touches, as (date, hour)."""
    h = start.replace(minute=0, second=0, microsecond=0)
    while h <= end:
        yield h.date(), h.hour
        h += timedelta(hours=1)


def _mean(values):
    values = [v for v in values if v is not None]
    return round(sum(values) / len(values), 1) if values else None


@dataclass
class _Day:
    guests: dict = field(default_factory=lambda: defaultdict(int))  # hour -> guests in the room at some time in it
    watched: set = field(default_factory=set)


def weekly(rows: list[dict], limits: Limits, until: date | None = None, weeks: int = 1) -> dict:
    """The last `weeks` times seven days up to and including `until`. With several weeks each hour is an average.

    Hours the tracker wasn't running are None, not zero: an empty room and a switched-off tracker are different things.
    """
    until = until or date.today()
    since = until - timedelta(days=7 * weeks - 1)
    days: dict[date, _Day] = defaultdict(_Day)
    waits, stays, cleans, line, alerts = defaultdict(list), [], [], [], defaultdict(int)
    parties = guests = unmet = 0
    for r in rows:
        when, kind = r["when"], r["event"]
        if not since <= when.date() <= until:
            continue
        days[when.date()].watched.add(when.hour)
        if kind == "party":
            seated = when - timedelta(seconds=r["seatedAgo"])
            left = seated + timedelta(seconds=r["stayed"])
            for d, h in _hours(seated, left):
                days[d].guests[h] += r["size"]
                days[d].watched.add(h)
            parties, guests = parties + 1, guests + r["size"]
            stays.append(r["stayed"])
            waits[seated.weekday()].append(r["waited"])
            unmet += r["waited"] is None
        elif kind == "clean":
            cleans.append(r["took"])
        elif kind == "line":
            line.append(r)
        elif kind == "alert-raised":
            alerts[r["kind"]] += 1
    days = {d: v for d, v in days.items() if since <= d <= until}
    hours = sorted({h for v in days.values() for h in v.watched})
    if hours:
        hours = list(range(hours[0], hours[-1] + 1))
    grid, staff = [], []
    for n in range(7):
        same = [v for d, v in days.items() if d.weekday() == n]
        row = []
        for h in hours:
            seen = [v.guests.get(h, 0) for v in same if h in v.watched]
            row.append(round(sum(seen) / len(seen)) if seen else None)
        grid.append(row)
        staff.append([None if g is None else max(int(limits.min_waiters), math.ceil(g / limits.guests_per_waiter)) for g in row])
    every = [w for v in waits.values() for w in v]
    busy = sorted(((g, n, i) for n, row in enumerate(grid) for i, g in enumerate(row) if g), reverse=True)[:3]
    seated = [r for r in line if r["table"]]
    return {
        "from": since.isoformat(), "to": until.isoformat(), "weeks": weeks,
        "days": DAYS, "hours": hours, "guests": grid, "staff": staff,
        "avgGreetByDay": [_mean(waits[n]) for n in range(7)],
        "peaks": [{"day": DAYS[n], "hour": hours[i], "guests": g, "staff": staff[n][i]} for g, n, i in busy],
        "totals": {"parties": parties, "guests": guests, "avgGreet": _mean(every), "noWaiterSeen": unmet, "avgStay": _mean(stays), "avgClean": _mean(cleans),
                   "alerts": dict(alerts), "lineParties": len(line), "avgLineWait": _mean([r["waited"] for r in line]), "lineNotSeated": len(line) - len(seated)},
        "daysWatched": sum(bool(v.watched) for v in days.values()),
        "guestsPerWaiter": limits.guests_per_waiter,
    }


def minutes(s) -> str:
    return "-" if s is None else f"{s:.0f} s" if s < 90 else f"{s / 60:.0f} min"


def text(rep: dict) -> str:
    if not rep["hours"]:
        return f"Nothing was recorded from {rep['from']} to {rep['to']}. The report fills up while `track.py run` is running."
    t, out = rep["totals"], [f"{rep['from']} to {rep['to']}: watched on {rep['daysWatched']} days", ""]
    out.append("Guests in each hour (. = not watched)" + (f", average of {rep['weeks']} weeks" if rep["weeks"] > 1 else ""))
    cell = lambda v: f"{'.' if v is None else v:>5}"
    head = "     " + "".join(f"{h:>4}h" for h in rep["hours"])
    out += [head] + [f"{d:5}" + "".join(cell(v) for v in row) for d, row in zip(rep["days"], rep["guests"])]
    out += ["", f"Waiters needed, at {rep['guestsPerWaiter']:g} guests each", head] + [f"{d:5}" + "".join(cell(v) for v in row) for d, row in zip(rep["days"], rep["staff"])]
    if rep["peaks"]:
        out += ["", "Busiest: " + ", ".join(f"{p['day']} {p['hour']}:00 ({p['guests']} guests)" for p in rep["peaks"])]
    out += ["", f"Parties {t['parties']}, guests {t['guests']}, usual stay {minutes(t['avgStay'])}",
            f"First waiter after {minutes(t['avgGreet'])} on average. No waiter seen at {t['noWaiterSeen']} parties",
            f"Table cleared and set again after {minutes(t['avgClean'])} on average",
            f"At the door: {t['lineParties']} parties, waited {minutes(t['avgLineWait'])} on average, {t['lineNotSeated']} not seen at a table afterwards"]
    return "\n".join(out)
