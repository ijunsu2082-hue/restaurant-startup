import json
from datetime import date, datetime, timedelta

from seatsync_vision.config import Limits
from seatsync_vision.report import read_events, text, weekly
from synthetic.practice import made_up_week

SUNDAY = date(2027, 1, 31)


def at(day, hour, minute=0):
    return datetime(2027, 1, day, hour, minute).astimezone().isoformat()


def write(folder, rows, name="a.jsonl"):
    (folder / name).write_text("".join(json.dumps(r) + "\n" for r in rows))
    return read_events(folder)


def visit(day, hour, minute, size, stayed_min, waited):
    """Written when the table empties, 45 s after the guests were last seen."""
    end = datetime(2027, 1, day, hour, minute) + timedelta(minutes=stayed_min, seconds=45)
    return {"at": end.astimezone().isoformat(), "event": "party", "table": "T1", "size": size, "stayed": stayed_min * 60, "seatedAgo": stayed_min * 60 + 45, "waited": waited}


def test_hours_waiters_and_averages(tmp_path):
    rows = [{"at": at(29, h), "event": "watching"} for h in range(17, 22)]  # a Friday
    rows += [visit(29, 18, 30, 4, 60, 100), visit(29, 19, 10, 26, 20, 300), visit(29, 19, 0, 2, 5, None)]
    rows += [{"at": at(29, 19), "event": "clean", "table": "T1", "took": 120}]
    rows += [{"at": at(29, 19), "event": "line", "size": 2, "waited": 240, "table": "T1"}, {"at": at(29, 20), "event": "line", "size": 3, "waited": 480, "table": None}]
    rep = weekly(write(tmp_path, rows), Limits(), SUNDAY)
    assert rep["hours"] == [17, 18, 19, 20, 21]
    assert rep["guests"][4] == [0, 4, 32, 0, 0], "a stay from 18:30 to 19:30 counts in both hours"
    assert rep["staff"][4] == [2, 2, 3, 2, 2]
    assert rep["guests"][3] == [None] * 5, "a day nobody watched is not an empty day"
    assert rep["avgGreetByDay"][4] == 200 and rep["avgGreetByDay"][0] is None
    t = rep["totals"]
    assert (t["parties"], t["guests"], t["noWaiterSeen"], t["avgClean"], t["avgLineWait"], t["lineNotSeated"]) == (3, 32, 1, 120, 360, 1)
    assert rep["peaks"][0] == {"day": "Fri", "hour": 19, "guests": 32, "staff": 3}
    assert "Fri 19:00 (32 guests)" in text(rep)


def test_several_weeks_are_averaged_over_the_days_watched(tmp_path):
    rows = [visit(29, 18, 10, 4, 20, 60), visit(22, 18, 10, 8, 20, 60)]
    assert weekly(write(tmp_path, rows), Limits(), SUNDAY, 4)["guests"][4] == [6]
    assert weekly(read_events(tmp_path), Limits(), SUNDAY, 1)["guests"][4] == [4]


def test_empty_and_damaged_files(tmp_path):
    assert "Nothing was recorded" in text(weekly(read_events(tmp_path / "none"), Limits(), SUNDAY))
    (tmp_path / "a.jsonl").write_text('{"at": "2027-01-29T18:00:00", "ev\n[1]\n{"event":"party"}\n\n')
    assert read_events(tmp_path) == []


def test_made_up_week_is_busiest_at_the_weekend(tmp_path):
    made_up_week(tmp_path, datetime(2027, 1, 31, 12))
    rep = weekly(read_events(tmp_path), Limits(), date(2027, 1, 30), 4)
    assert rep["peaks"][0]["day"] in ("Fri", "Sat") and rep["daysWatched"] == 28
    assert all(v is not None for row in rep["guests"] for v in row[:11])
