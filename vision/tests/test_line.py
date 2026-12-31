import numpy as np

from seatsync_vision.config import Limits
from seatsync_vision.line import DoorLine, LineParty, Typical, suggest
from seatsync_vision.tracker import Tracker

AREA = [[(0, 300), (600, 300), (600, 420), (0, 420)]]


class Door:
    def __init__(self):
        self.line, self.k, self.t, self.left = DoorLine(AREA, Limits()), Tracker(), 0.0, []

    def go(self, seconds, *xs, y=400, skip=()):
        """People 100 wide and 280 tall with their feet at y."""
        for _ in range(int(seconds * 4)):
            self.t += 0.25
            seen = self.k.update([[x, y - 280, x + 100, y, 0.9] for x in xs], self.t)
            self.left += self.line.update(seen, {k.id for k in seen if any(abs(k.box[0] - s) < 5 for s in skip)}, self.t)
        return [p.size for p in self.line.parties]


def test_two_parties_and_their_waits():
    d = Door()
    assert d.go(8, 50, 170) == [], "they may only be walking through"
    assert d.go(12, 50, 170) == [2]
    d.go(20, 50, 170)
    assert d.go(20, 50, 170, 480) == [2, 1], "came later: another party"
    d.go(30, 480)
    assert [(p.sizes.value, round(p.left - p.arrived)) for p in d.left] == [(2, 60)]
    assert [p.size for p in d.line.parties] == [1]


def test_people_far_apart_are_two_parties():
    assert Door().go(20, 0, 480) == [1, 1]


def test_a_group_in_a_row_is_one_party_whoever_is_counted_first():
    for late in (0, 1, 2):  # the middle one may be counted last, and then joins the two halves
        d, row = Door(), [0, 130, 260]
        d.go(1, *[x for n, x in enumerate(row) if n != late])
        assert d.go(20, *row) == [3], late


def test_walking_through_and_staff_are_not_waiting():
    d = Door()
    for x in range(0, 600, 12):
        d.go(0.25, x)
    assert d.go(30, y=400) == [] and d.left == []
    assert Door().go(40, 50, skip=(50,)) == []
    assert Door().go(40, 50, y=250) == [], "feet outside the area"


def test_hidden_for_a_moment_keeps_the_wait():
    d = Door()
    d.go(30, 50)
    d.go(8)  # somebody stands in front for longer than the tracker remembers
    assert d.go(15, 52) == [1]
    assert d.left == [] and d.line.parties[0].arrived < 1


def test_somebody_walking_past_does_not_take_the_place():
    d = Door()
    d.go(30, 50)
    walker = d.k.tracks[0]
    for x in range(50, 700, 60):  # the tracker follows the walker with the number of the person standing there
        d.k.tracks = [k for k in d.k.tracks if k is walker]
        d.go(0.25, x)
    assert d.go(20, 50) == [1]
    assert d.left == [] and d.line.parties[0].arrived < 1


def party(name, arrived, size):
    p = LineParty(name, arrived)
    p.sizes.add(size, 0)
    return p


def test_first_table_to_free_up():
    tables = [{"id": "T1", "seats": 2, "freeIn": 0}, {"id": "T2", "seats": 4, "freeIn": 300}, {"id": "T3", "seats": 4, "freeIn": 90}]
    a, b, c, d = party("a", 1, 4), party("b", 2, 2), party("c", 3, 3), party("d", 4, 8)
    assert suggest([d, c, b, a], tables) == {"a": ("T3", 90), "b": ("T1", 0), "c": ("T2", 300), "d": (None, 0.0)}
    tables[1]["freeIn"], tables[2]["freeIn"] = 80, 100  # hardly different: they keep the table they were told
    assert suggest([a], tables)["a"] == ("T3", 100)
    tables[2]["freeIn"] = 900
    assert suggest([a], tables)["a"] == ("T2", 80)


def test_a_small_party_leaves_the_big_table():
    tables = [{"id": "T9", "seats": 6, "freeIn": 0}, {"id": "T1", "seats": 2, "freeIn": 0}]
    assert suggest([party("a", 1, 2)], tables)["a"][0] == "T1"


def test_one_odd_frame_does_not_change_the_size():
    s = Typical()
    for t in np.arange(0, 60, 0.5):
        s.add(5 if t == 30 else 2, t)
    assert s.value == 2 and Typical().value == 0
