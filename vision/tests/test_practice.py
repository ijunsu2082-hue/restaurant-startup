"""The door, the tables and the dashboard's data together, on the drawn restaurant."""

import json
import re
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

import track
from seatsync_vision.config import line_over_tables
from seatsync_vision.pipeline import Restaurant
from synthetic.practice import Practice
from synthetic.scenario import Boxes, prepare

ROOT = Path(__file__).resolve().parent.parent


def play(seed, start, seconds):
    p, boxes = Practice(seed, 12), Boxes()
    r = Restaurant(p.config(), {"main": boxes})
    prepare(r, p)
    assert line_over_tables(r.cfg) == []
    t, events = start, []
    while t < start + seconds:
        frame, boxes.now = p.frame(t)
        new = r.step({"main": frame}, t)
        events += new
        yield t, r, events
        t += 0.5


@pytest.mark.parametrize("seed, start", [(433, 210), (447, 248), (461, 575)])
def test_a_party_of_three_from_the_door_to_a_table(seed, start):
    told = set()
    for _, r, events in play(seed, start, 170):
        told |= {(q["size"], q["suggestedTableId"]) for q in r.state()["queue"] if q["waited"] > 60}
    line = [e for e in events if e["event"] == "line"]
    assert len(line) == 1 and line[0]["size"] == 3 and 85 <= line[0]["waited"] <= 115, line
    assert line[0]["table"] == "T1"
    assert told and all(size == 3 for size, _ in told)
    assert all(t is None or next(c.seats for c in r.cfg.tables if c.id == t) >= 3 for _, t in told)


@pytest.mark.parametrize("seed", [433, 447])
def test_the_first_visit_is_recorded_for_the_report(seed):
    for _, r, events in play(seed, 0, 235):
        pass
    visit = next(e for e in events if e["event"] == "party" and e["table"] == "T1")
    assert visit["size"] >= 2 and 100 <= visit["stayed"] <= 175 and visit["waited"] is not None
    assert [e["status"] for e in events if e["event"] == "state" and e["table"] == "T1"][:3] == ["waiting", "served", "dirty"]


def test_practice_command_serves_the_dashboard():
    p = subprocess.Popen([sys.executable, "-u", "track.py", "practice", "--port", "18791", "--speed", "6"], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    get = lambda path: urllib.request.urlopen(f"http://127.0.0.1:18791{path}", timeout=5).read()
    try:
        state, end = {}, time.monotonic() + 40
        while time.monotonic() < end and state.get("time", 0) < 5:
            time.sleep(0.5)
            try:
                state = json.loads(get("/state"))
            except OSError:
                pass
        assert state["app"]["practice"] and state["app"]["door"] and len(state["tables"]) == 3
        assert b"<title>SeatSync</title>" in get("/")
        assert json.loads(get("/report?weeks=4"))["totals"]["parties"] > 500
        p.send_signal(signal.SIGINT)
        out, _ = p.communicate(timeout=20)
    finally:
        if p.poll() is None:
            p.kill()
    assert p.returncode == 0 and "Stopped." in out and "Traceback" not in out, out


def test_every_command_in_the_guide_exists():
    """The guide must not promise commands that are not there."""
    text = "".join((ROOT / f).read_text() for f in ("README.md", "FIELD_TEST.md"))
    used = {m for m in re.findall(r"track\.py ([a-z][a-z-]+)", text)}
    for name in used:
        with pytest.raises(SystemExit) as e:
            track.main([name, "--help"])
        assert e.value.code == 0, name
