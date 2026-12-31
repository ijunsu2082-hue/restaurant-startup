"""The state machine on its own, stepped with made-up time."""

from seatsync_vision.alerts import AlertBook
from seatsync_vision.config import Limits
from seatsync_vision.look import Verdict
from seatsync_vision.people import People
from seatsync_vision.state import Seen, TableMachine

MATCH, DIFFER = Verdict("match", 1, 0, 0, 0.95, closeness=1.0), Verdict("differ", 1, 200, 3, 0.9)
CLEARED, UNSURE, HIDDEN = Verdict("cleared", 1, 200, 3, 0.9), Verdict("unsure", 1, 12, 1, 0.4), Verdict("hidden", 0.3)


class Bench:
    def __init__(self, **limits):
        self.limits = Limits(**limits)
        self.m, self.book, self.t = TableMachine("T4", self.limits), AlertBook(self.limits), 0.0
        self.alerts, self.states = [], []

    def go(self, seconds, look=MATCH, health="ok", **people):
        end = self.t + seconds
        while self.t < end:
            self.t += 1
            p = People(confidence=0.9, **people)
            if self.m.update(self.t, Seen(p, look, health)):
                self.states.append((self.t, self.m.status))
            self.alerts += [(self.t, what, a.kind) for what, a in self.book.update(self.t, self.m)]
        return self.m


def test_free_table_never_turns_dirty_by_looks_alone():
    b = Bench()
    for look in (DIFFER, CLEARED, UNSURE, HIDDEN, MATCH) * 5:
        b.go(300, look, others=1, staff=1)
        b.go(300, look)
    assert b.states == [] and b.alerts == []


def test_free_table_says_when_it_is_not_set():
    b = Bench()
    assert b.go(20, DIFFER).look == "not-set"
    assert "nobody has sat here" in b.m.reason
    assert b.go(20, MATCH).look == "set"


def test_full_visit():
    b = Bench()
    b.go(30)
    b.go(60, HIDDEN, guests=2)
    assert b.m.status == "waiting" and b.m.party_size == 2
    b.go(1, HIDDEN, guests=2, visit=True)
    assert b.m.status == "served" and b.m.greeted_at == b.t
    b.go(600, HIDDEN, guests=2)
    left = b.t
    b.go(44, DIFFER)
    assert b.m.status == "served", "the grace period is still running"
    b.go(6, DIFFER)
    assert b.m.status == "dirty" and b.m.dirty_since == left
    assert "guests left" in b.m.reason and "3 areas differ" in b.m.reason
    b.go(30, DIFFER)
    assert ("raised", "needs-cleaning") == b.alerts[-1][1:] and b.alerts[-1][0] - left == 60
    b.go(300, CLEARED)
    assert b.m.status == "dirty" and b.m.look == "cleared" and "not set" in b.m.reason
    b.go(5, MATCH)
    assert b.m.status == "dirty", "must hold for a few seconds"
    b.go(5, MATCH)
    assert b.m.status == "free"
    assert [a[1:] for a in b.alerts] == [("raised", "needs-cleaning"), ("resolved", "needs-cleaning"), ("raised", "table-ready")]
    b.go(700, MATCH)
    assert b.alerts[-1][1:] == ("resolved", "table-ready") and len(b.alerts) == 4


def test_untouched_table_goes_back_to_free():
    b = Bench()
    b.go(60, HIDDEN, guests=2)
    b.go(80, MATCH)
    assert [s for _, s in b.states] == ["waiting", "free"]
    assert not any(k == "table-ready" for *_, k in b.alerts)


def test_unclear_table_is_judged_by_length_of_stay():
    for stay, expected in ((90, "free"), (900, "dirty")):
        b = Bench()
        b.go(stay, HIDDEN, guests=2)
        assert b.go(120, UNSURE).status == expected


def test_no_waiter_alert_fires_once_and_resolves():
    b = Bench()
    b.go(299, HIDDEN, guests=3)
    assert b.alerts == []
    b.go(300, HIDDEN, guests=3)
    assert len(b.alerts) == 1 and b.alerts[0][1:] == ("raised", "no-waiter")
    a = b.book.alerts[0]
    assert a.title == "Table 4 has waited 5 min" and a.detail == "Party of 3, no waiter yet"
    b.go(1, HIDDEN, guests=3, visit=True)
    assert b.alerts[-1][1:] == ("resolved", "no-waiter") and a.resolvedAt == b.t


def test_solo_guest_gets_time_for_the_toilet():
    b = Bench()
    b.go(400, HIDDEN, guests=1)
    assert b.go(150, DIFFER).status == "waiting"
    b.go(60, HIDDEN, guests=1)
    assert [s for _, s in b.states] == ["waiting"]


def test_blocked_view_is_not_leaving():
    b = Bench()
    b.go(100, HIDDEN, guests=2)
    assert b.go(400, HIDDEN, hidden=True, others=1).status == "waiting"
    assert "standing in front" in b.m.reason


def test_seen_leaving_through_the_exit_is_quicker():
    b = Bench()
    b.go(400, HIDDEN, guests=1)
    assert b.go(15, DIFFER, gone_by_exit=True).status == "dirty"


def test_lost_feed_holds_state_and_raises_nothing():
    b = Bench()
    b.go(200, HIDDEN, guests=2)
    b.go(400, None, health="no-signal")
    assert b.m.status == "waiting" and "no signal" in b.m.reason and b.alerts == []
    b.go(40, DIFFER)
    assert b.m.status == "waiting", "the time without a picture must not count as absence"
    b.go(20, DIFFER)
    assert b.m.status == "dirty"


def test_hidden_table_top_waits_instead_of_guessing():
    b = Bench()
    b.go(400, HIDDEN, guests=2)
    b.go(300, HIDDEN)
    assert b.m.status == "waiting" and "30%" in b.m.reason
    assert b.go(10, DIFFER).status == "dirty"


def test_no_set_picture_is_said_out_loud():
    b = Bench()
    b.go(400, Verdict("no-picture"), guests=2)
    b.go(60, Verdict("no-picture"))
    assert b.m.status == "dirty" and "no set picture" in b.m.reason and b.m.confidence < 0.5
    b.m.mark_clean(b.t)
    assert b.go(100, Verdict("no-picture")).status == "free"


def test_mark_clean_sticks_even_if_it_looks_different():
    b = Bench()
    b.go(400, HIDDEN, guests=2)
    b.go(60, DIFFER)
    b.m.mark_clean(b.t)
    b.go(600, DIFFER)
    assert b.m.status == "free" and b.m.reason == "marked clean by staff"


def test_one_odd_look_does_not_flicker():
    b = Bench()
    b.go(400, HIDDEN, guests=2)
    b.go(60, DIFFER)
    for _ in range(30):
        b.go(4, MATCH)
        b.go(1, DIFFER)
    assert [s for _, s in b.states] == ["waiting", "dirty"]


def test_guests_at_a_dirty_table():
    b = Bench()
    b.go(400, HIDDEN, guests=2)
    b.go(100, DIFFER)
    b.go(30, HIDDEN, guests=2, since=b.t)
    assert b.m.status == "waiting" and "before it was cleared" in b.m.reason
    assert b.alerts[-1][1:] == ("resolved", "needs-cleaning")


def test_survives_a_restart():
    b = Bench()
    b.go(200, HIDDEN, guests=2)
    data = b.m.snapshot(b.t)
    m = TableMachine("T4", b.limits)
    m.restore(data, now=0.0, passed=30)
    assert m.status == "waiting" and m.seated_at == b.m.seated_at - b.t - 30


def test_staff_laying_a_table_taken_for_a_party():
    """Even when somebody is wrongly counted as seated, a table that was being laid never turns dirty."""
    b = Bench()
    b.go(30, CLEARED)
    b.go(60, HIDDEN, guests=1)
    b.go(300, DIFFER)
    assert [s for _, s in b.states] == ["waiting", "free"] and b.m.look == "not-set"
    b = Bench()
    b.go(30, MATCH)
    b.go(60, HIDDEN, guests=1)
    b.go(300, MATCH)
    assert [s for _, s in b.states] == ["waiting", "free"]


def test_an_arm_over_a_set_table_does_not_make_the_guests_staff():
    m, t = TableMachine("T1", Limits()), 0.0

    def go(seconds, people, look):
        nonlocal t
        for _ in range(seconds):
            t += 1
            m.update(t, Seen(people, Verdict(look, 1, 0, 2, 0.9)))

    go(10, People(), "match")
    go(20, People(others=1), "differ")
    assert m.look == "set"
    go(60, People(guests=2, since=11.0, confidence=0.9), "hidden")
    go(60, People(), "differ")
    assert m.status == "dirty", m.reason
    go(5, People(), "differ")


def test_a_table_left_half_laid_is_still_noticed():
    m = TableMachine("T1", Limits())
    for t in range(1, 11):
        m.update(t, Seen(People(), Verdict("match", 1, 0, 0, 0.9)))
    for t in range(11, 20):
        m.update(t, Seen(People(), Verdict("differ", 1, 90, 2, 0.9)))
    assert m.status == "free" and m.look == "not-set"
