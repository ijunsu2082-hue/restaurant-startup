import json
from datetime import datetime, timedelta

from seatsync_vision.fieldtest import TruthLog, report, score

START = datetime(2027, 1, 29, 18).astimezone()


def rows(*items):
    return [{"when": START + timedelta(seconds=s), **r} for s, r in items]


def state(s, status, table="T1"):
    return s, {"event": "state", "table": table, "status": status}


def tap(s, status, table="T1"):
    return s, {"event": "truth", "table": table, "status": status}


BEGIN = (0, {"event": "start", "tables": {"T1": "free", "T2": "free"}})
TAPS = rows(tap(0, "free"), tap(100, "seated"), tap(300, "served"), tap(1000, "dirty"), tap(1200, "free"))


def test_a_good_evening():
    got = score(rows(BEGIN, state(120, "waiting"), state(310, "served"), state(1045, "dirty"), state(1206, "free"), (1300, {"event": "stop"})), TAPS)
    t = got["total"]
    assert (t["changes"], t["noticed"], t["extra"], t["falseDirty"], t["visits"], t["visitsNoticed"]) == (3, 3, 0, 0, 1, 1)
    assert got["delay"] == {"seated": 20, "dirty": 45, "free": 6, "served": 10}
    assert t["seconds"] == 1300 and t["same"] == 1300 - 20 - 45 - 6


def test_a_bad_evening():
    """Never saw the party, and called a laid table dirty."""
    got = score(rows(BEGIN, state(600, "dirty", "T2"), (1300, {"event": "stop"})), TAPS + rows(tap(0, "free", "T2")))
    t = got["total"]
    assert (t["changes"], t["noticed"], t["extra"], t["falseDirty"], t["visitsNoticed"]) == (3, 0, 1, 1, 0)
    assert [w for _, w in got["tables"]["T1"]["missed"]] == ["seated", "dirty", "free"]
    assert got["tables"]["T2"]["same"] == 600


def test_much_too_late_is_a_miss():
    got = score(rows(BEGIN, state(900, "waiting"), (950, {"event": "stop"})), rows(tap(0, "free"), tap(100, "seated")))
    assert got["total"]["noticed"] == 0 and got["total"]["extra"] == 1


def test_from_files(tmp_path):
    assert report(tmp_path)[0] is None
    TruthLog(tmp_path / "truth").write("T1", "free")
    (tmp_path / "a.jsonl").write_text(json.dumps({"at": START.isoformat(), "event": "start", "tables": {"T1": "free"}}) + "\n")
    got, words = report(tmp_path)
    assert got["total"]["changes"] == 0 and "small sample" in words
