"""The founder's cases, through the whole program: pictures and boxes in, states and alerts out."""

import numpy as np
import pytest

from housecount_vision.output import event_line
from synthetic.render import Light
from synthetic.scenario import Scenario, play

SEEDS = [421, 422]


def run(s, end, **kw):
    log, events, r = [], [], None
    for t, r, new in play(s, end, **kw):
        log.append((t, r.machines["T1"].status, r.machines["T1"].look, r.machines["T1"].reason))
        events += new
    return log, events, r


def changes(events, table="T1"):
    return [e["status"] for e in events if e["event"] == "state" and e["table"] == table]


def alerts(events, kind):
    return [(e["t"], e["event"]) for e in events if e.get("kind") == kind]


@pytest.mark.parametrize("uniform", [True, False])
@pytest.mark.parametrize("seed", SEEDS)
def test_laid_table_nobody_uses_stays_free(seed, uniform):
    s = Scenario(seed, "dev", 1, staff_uniform=uniform, noise=3.5, quality=50)
    # Staff finish laying it first, then twenty minutes of dimming light, passers-by and tidying.
    s.layouts["T1"].insert(0, (-1e8, [i for i in s.table("T1").set_items if i.kind == "candle"]))
    s.relay("T1", 20, 40, ready=False)
    for at in range(90, 1200, 45):
        s.passer(at, 0.8 + 0.3 * (at % 2), to_left=at % 4 == 0)
    s.staff("T1", 500, 25, busy=True)
    s.light = lambda t: Light(1 - 0.6 * round(min(t / 900, 1), 2), round(min(t / 900, 1), 2))
    log, events, _ = run(s, 1200)
    assert changes(events) == [], [event_line(e) for e in events]
    assert not any("alert" in e["event"] for e in events)
    assert log[-1][2] == "set"


@pytest.mark.parametrize("seed", SEEDS)
def test_mess_then_cleared_then_laid(seed):
    s = Scenario(seed, "dev", 1)
    s.party("T1", 30, 330, 2)
    s.staff("T1", 90, 10)
    s.clear("T1", 430, 25)
    s.relay("T1", 520, 30)
    log, events, _ = run(s, 600)
    assert changes(events) == ["waiting", "served", "dirty", "free"], [event_line(e) for e in events]
    raised = [t for t, e in alerts(events, "needs-cleaning") if e == "alert-raised"]
    assert len(raised) == 1 and 388 <= raised[0] <= 400  # the last guest gets up at 331
    assert all(st == "dirty" for t, st, *_ in log if 400 < t < 545), "cleared is not yet ready"
    assert any(look == "cleared" and "not set" in why for t, _, look, why in log if 460 < t < 520)
    assert len([1 for _, e in alerts(events, "table-ready") if e == "alert-raised"]) == 1


@pytest.mark.parametrize("seed", SEEDS)
def test_brief_sit_untouched(seed):
    s = Scenario(seed, "dev", 1)
    s.party("T1", 30, 110, 2, "none")
    _, events, _ = run(s, 260)
    assert changes(events) == ["waiting", "free"]
    assert alerts(events, "needs-cleaning") == []


@pytest.mark.parametrize("seed", SEEDS)
def test_toilet_and_a_waiter_in_the_way(seed):
    s = Scenario(seed, "dev", 1)
    a, b = s.party("T1", 30, 500, 2)
    s.trip(a, 100, 200)
    s.trip(b, 220, 300)
    s.staff("T1", 320, 70, side=-1)  # stands there for more than a minute
    _, events, _ = run(s, 480)
    assert set(changes(events)) <= {"waiting", "served"}, [event_line(e) for e in events]


def test_solo_guest_at_the_toilet():
    s = Scenario(423, "dev", 1)
    (a,) = s.party("T1", 30, 500, 1)
    s.trip(a, 120, 240)
    _, events, _ = run(s, 480)
    assert changes(events) == ["waiting"]


@pytest.mark.parametrize("uniform", [True, False])
def test_no_waiter_for_five_minutes(uniform):
    s = Scenario(424, "dev", 1, staff_uniform=uniform)
    s.party("T1", 20, 600, 2)
    s.staff("T1", 420, 12)
    _, events, r = run(s, 500)
    got = alerts(events, "no-waiter")
    assert [e for _, e in got] == ["alert-raised", "alert-resolved"]
    assert 318 <= got[0][0] <= 325  # five minutes after they sat down, not after we became sure
    assert next(a.title for a in r.book.alerts if a.kind == "no-waiter") == "Table 1 has waited 5 min"
    assert 420 <= got[1][0] <= 440


def test_small_nudge_changes_nothing():
    s = Scenario(425, "dev", 1)
    s.shift = lambda t: (7.0, -5.0) if t > 60 else (0.0, 0.0)
    s.party("T1", 100, 180, 2, "none")
    log, events, _ = run(s, 320)
    assert changes(events) == ["waiting", "free"]
    assert log[-1][2] == "set"


def test_large_move_asks_for_calibration():
    s = Scenario(425, "dev", 1)
    s.party("T1", 20, 600, 2)
    s.shift = lambda t: (110.0, 30.0) if t > 100 else (0.0, 0.0)
    _, events, r = run(s, 200)
    assert changes(events) == ["waiting"]
    assert r.machines["T1"].health == "camera-moved" and "recalibrate" in r.machines["T1"].reason


def test_feed_lost_and_back():
    s = Scenario(426, "dev", 1)
    s.party("T1", 20, 400, 2)
    log, events, _ = run(s, 480, lost=lambda t: 100 < t < 250)
    assert [e["health"] for e in events if e["event"] == "health"] == ["no-signal", "ok"]
    assert changes(events) == ["waiting", "dirty"]
    assert all("no signal" in why for t, *_, why in log if 105 < t < 245)


def test_two_cameras_the_clear_view_wins():
    """Camera two is always covered; camera one sees the mess."""
    from housecount_vision.look import Verdict
    from housecount_vision.people import People
    from housecount_vision.pipeline import merge
    from housecount_vision.state import Seen

    a = Seen(People(guests=0), Verdict("differ", 0.95, 100, 3, 0.9))
    b = Seen(People(guests=2, since=5.0, confidence=0.8), Verdict("hidden", 0.2))
    m = merge([(1000, a), (5000, b)])
    assert m.people.guests == 2 and m.look.kind == "differ"
    lost = Seen(People(), None, "no-signal")
    assert merge([(1000, a), (5000, lost)]).look.kind == "differ"
    assert merge([(1, lost), (2, lost)]).health == "no-signal"
