"""Scoring a real service: what the tracker said against what a person in the room tapped."""

from __future__ import annotations

import json
import threading
from datetime import datetime
from pathlib import Path

from .report import minutes, read_events

TRUTH = ("free", "seated", "served", "dirty")
WORD = {"waiting": "seated", "served": "seated", "seated": "seated", "free": "free", "dirty": "dirty"}


class TruthLog:
    """What the person watching tapped, one line each. Kept apart from the tracker's own events."""

    def __init__(self, folder):
        self.folder, self._lock = Path(folder), threading.Lock()

    def write(self, table: str, status: str):
        row = {"at": datetime.now().astimezone().isoformat(timespec="milliseconds"), "event": "truth", "table": table, "status": status}
        with self._lock:
            self.folder.mkdir(parents=True, exist_ok=True)
            with (self.folder / f"{datetime.now():%Y-%m-%d}.jsonl").open("a", encoding="utf-8") as f:
                f.write(json.dumps(row) + "\n")


def _runs(changes):
    """[(when, word)] with repeats taken out."""
    out = []
    for at, word in changes:
        if not out or out[-1][1] != word:
            out.append((at, word))
    return out


def _at(runs, when):
    return next((w for at, w in reversed(runs) if at <= when), None)


def _near(when, options, before, after):
    """The closest of `options` from `before` seconds earlier to `after` seconds later, or None."""
    fits = [o for o in options if -before <= (o - when).total_seconds() <= after]
    return min(fits, key=lambda o: abs((o - when).total_seconds()), default=None)


def score(events: list[dict], truth: list[dict], early=60, late=300) -> dict:
    """Compares table by table, from the first tap on a table to the last sign of the tracker or a tap.

    A change counts as noticed when the tracker made it at most `early` seconds before and `late` seconds after the tap.
    """
    tables, delays = {}, {"seated": [], "dirty": [], "free": [], "served": []}
    total = {"seconds": 0.0, "same": 0.0, "changes": 0, "noticed": 0, "extra": 0, "falseDirty": 0, "visits": 0, "visitsNoticed": 0}
    alive = [e["when"] for e in events if e["event"] in ("start", "watching", "stop") or "status" in e]
    for name in sorted({r["table"] for r in truth}):
        taps = [r for r in truth if r["table"] == name]
        said = []
        for e in events:
            if e["event"] in ("start", "watching") and name in e.get("tables", {}):
                said.append((e["when"], e["tables"][name]))
            elif e["event"] == "state" and e["table"] == name:
                said.append((e["when"], e["status"]))
        begin = taps[0]["when"]
        end = max([r["when"] for r in truth] + [a for a in alive if a >= begin], default=begin)
        real, guess = _runs([(r["when"], WORD[r["status"]]) for r in taps]), _runs([(w, WORD[s]) for w, s in said])
        marks = sorted({begin, end, *(a for a, _ in real + guess if begin < a < end)})
        same = sum((b - a).total_seconds() for a, b in zip(marks, marks[1:]) if _at(real, a) == _at(guess, a))
        seconds = (end - begin).total_seconds()
        row = {"seconds": seconds, "same": same, "changes": 0, "noticed": 0, "missed": [], "extra": []}
        used = set()
        for at, word in real[1:]:
            row["changes"] += 1
            hit = _near(at, [a for a, w in guess if w == word and a not in used], early, late)
            if hit:
                used.add(hit)
                row["noticed"] += 1
                delays[word].append((hit - at).total_seconds())
            else:
                row["missed"].append([at.isoformat(timespec="seconds"), word])
        for at, word in guess:
            # Its first answer isn't a change, and one just before the end may still be tapped later.
            if at > begin and at not in used and at != guess[0][0]:
                row["extra"].append([at.isoformat(timespec="seconds"), word])
        greeted, came = [a for a, s in said if s == "served"], [r["when"] for r in taps if r["status"] == "served"]
        for at in came:
            total["visits"] += 1
            hit = _near(at, greeted, early, late)
            if hit:
                total["visitsNoticed"] += 1
                delays["served"].append((hit - at).total_seconds())
        tables[name] = row
        total["falseDirty"] += sum(w == "dirty" for _, w in row["extra"])
        for k in ("seconds", "same", "changes", "noticed"):
            total[k] += row[k]
        total["extra"] += len(row["extra"])
    mid = lambda v: sorted(v)[len(v) // 2] if v else None
    return {"tables": tables, "total": total, "delay": {k: mid(v) for k, v in delays.items()}}


def report(folder) -> tuple[dict | None, str]:
    folder = Path(folder)
    truth = read_events(folder / "truth")
    if not truth:
        return None, "Nobody has tapped anything yet. Open the dashboard's Field test page while the tracker runs, and tap each table's real state."
    s = score(read_events(folder), truth)
    t = s["total"]
    share = lambda a, b: f"{a} of {b}" + (f" ({a / b:.0%})" if b else "")
    lines = [f"{'Table':8}{'Watched':>9}{'Same state':>12}{'Noticed':>11}  Differences"]
    for name, r in s["tables"].items():
        off = [f"missed {w} {a[11:16]}" for a, w in r["missed"]] + [f"wrong {w} {a[11:16]}" for a, w in r["extra"]]
        noticed = f"{r['noticed']}/{r['changes']}"
        lines.append(f"{name:8}{minutes(r['seconds']):>9}{r['same'] / r['seconds'] if r['seconds'] else 0:>12.0%}{noticed:>11}  {', '.join(off) or 'none'}")
    lines += ["", f"State right {t['same'] / t['seconds'] if t['seconds'] else 0:.0%} of the time, over {minutes(t['seconds'])} of table time",
              f"Changes noticed: {share(t['noticed'], t['changes'])}. Changes that didn't happen: {t['extra']}, of which wrongly dirty: {t['falseDirty']}",
              f"Waiter visits noticed: {share(t['visitsNoticed'], t['visits'])}"]
    slow = [f"{k} after {minutes(max(v, 0))}" for k, v in s["delay"].items() if v is not None]
    if slow:
        lines.append("Middle delay after your tap: " + ", ".join(slow))
    if t["changes"] < 100:
        lines.append(f"{t['changes']} changes is a small sample. Collect at least 100 before you quote a percentage.")
    return s, "\n".join(lines)
