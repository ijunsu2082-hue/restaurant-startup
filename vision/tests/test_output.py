import json
import re
from pathlib import Path

import pytest

from seatsync_vision.config import Config, Camera, TableConfig, View
from seatsync_vision.look import Verdict
from seatsync_vision.output import EventLog, table_lines
from seatsync_vision.people import People
from seatsync_vision.pipeline import Restaurant
from seatsync_vision.state import Seen

TYPES = Path(__file__).resolve().parents[2] / "src" / "sim" / "types.ts"
BOX = [[0, 0], [100, 0], [100, 100], [0, 100]]


def restaurant():
    r = Restaurant(Config([Camera("main", 0)], [TableConfig(f"T{n}", 2, [View("main", BOX, BOX)]) for n in (1, 2, 3)]))
    for t in range(1, 420):
        r.time = float(t)
        for name, seen in {
            "T1": Seen(People(), Verdict("match", 1, 0, 0, 0.9)),
            "T2": Seen(People(guests=2, since=1.0, confidence=0.9), None),
            "T3": Seen(People(guests=2 * (t < 200), since=1.0, confidence=0.9), Verdict("differ", 1, 90, 2, 0.8)),
        }.items():
            r.machines[name].update(r.time, seen)
            r.book.update(r.time, r.machines[name])
    return r


def fields(interface):
    body = re.search(rf"export interface {interface} {{(.*?)\n}}", TYPES.read_text(), re.S).group(1)
    return set(re.findall(r"^  (?:readonly )?(\w+)\??:", body, re.M))


@pytest.mark.skipif(not TYPES.exists(), reason="website not in this checkout")
def test_same_shape_as_the_website():
    s = json.loads(json.dumps(restaurant().state()))
    assert {t["status"] for t in s["tables"]} == {"free", "waiting", "dirty"}
    assert all(set(t) == fields("TableState") for t in s["tables"])
    assert {a["kind"] for a in s["alerts"]} == {"no-waiter", "needs-cleaning"}
    assert all(set(a) == fields("Alert") for a in s["alerts"])
    assert set(s["stats"]) == fields("SimStats")
    # People stay out on purpose: this program publishes tables, not where guests are.
    assert fields("SimState") - set(s) == {"people"}


def test_values():
    t1, t2, t3 = restaurant().state()["tables"]
    assert t1["timer"] == 0 and t1["freeIn"] == 0 and t1["partyId"] is None
    assert t2["timer"] == 418 and t2["seatedAt"] == 1 and t2["partySize"] == 2 and t2["freeIn"] > 0
    assert t3["dirtySince"] == 199 and t3["timer"] == 220


def test_console_table():
    text = "\n".join(table_lines(restaurant()))
    assert "Seated, no waiter yet" in text and "! Table 2 has waited 5 min. Party of 2, no waiter yet." in text


def test_event_file(tmp_path):
    log = EventLog(tmp_path / "e.jsonl")
    log.write([{"event": "state", "t": 1.0, "table": "T1"}])
    log.close()
    row = json.loads((tmp_path / "e.jsonl").read_text())
    assert row["table"] == "T1" and "at" in row
