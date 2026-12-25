import numpy as np

from housecount_vision.config import Camera, Limits
from housecount_vision.people import Seating, torso_match
from housecount_vision.tracker import Tracker

ZONE = {"T1": [(100, 100), (400, 100), (400, 400), (100, 400)]}
SEAT = (150, 150, 230, 330)
STAND = (150, 100, 230, 390)


class Room:
    def __init__(self, colors=(), exits=()):
        self.s = Seating(Camera("main", 0, None, list(colors), list(exits)), ZONE, Limits())
        self.k, self.t = Tracker(), 0.0
        self.frame = np.full((480, 640, 3), 90, np.uint8)

    def sit(self, seconds):
        """Walk up, sit down, stay."""
        for x in range(-60, 151, 15):
            self.go(0.25, (x, 100, x + 80, 390))
        self.go(1.5, STAND)
        return self.go(seconds, SEAT)

    def go(self, seconds, *boxes):
        visits = 0
        for _ in range(int(seconds * 4)):
            self.t += 0.25
            seen = self.k.update([[*b, 0.9] for b in boxes], self.t)
            out = self.s.update(self.frame, seen, {k.id for k in self.k.tracks}, self.t)["T1"]
            visits += out.visit
        out.visits = visits
        return out


def test_sitting_takes_time():
    r = Room()
    assert r.sit(12).guests == 0
    out = r.go(13, SEAT)
    assert out.guests == 1 and out.since < 4


def test_standing_still_at_a_table_is_not_sitting():
    r = Room()
    for x in range(-60, 151, 15):
        r.go(0.25, (x, 100, x + 80, 390))
    assert r.go(200, STAND).guests == 0
    assert r.go(60, STAND).guests == 1, "after four minutes it is no waiter"


def test_leaning_over_to_wipe_is_not_sitting():
    r = Room()
    for x in range(-60, 151, 15):
        r.go(0.25, (x, 100, x + 80, 390))
    for _ in range(10):
        assert r.go(6, SEAT).guests == 0
        assert r.go(6, STAND).guests == 0


def test_first_noticed_at_the_table_takes_longer():
    r = Room()
    assert r.go(80, SEAT).guests == 0
    assert r.go(20, SEAT).guests == 1


def test_walking_through_is_not_sitting():
    r = Room()
    for x in range(0, 560, 12):  # about 50 pixels a second
        assert r.go(0.25, (x, 120, x + 80, 330)).guests == 0


def test_short_stay_at_a_seated_table_is_a_waiter():
    r = Room()
    r.sit(60)
    r.go(10, SEAT, (290, 110, 370, 340))
    assert r.go(6, SEAT).visits == 1


def test_a_friend_who_joins_is_not_a_waiter():
    r = Room()
    r.sit(60)
    for x in range(560, 290, -15):
        r.go(0.25, SEAT, (x, 100, x + 80, 390))
    assert r.go(200, SEAT, (290, 150, 370, 330)).guests == 2


def test_uniform_counts_at_once_and_never_as_a_guest():
    r = Room(colors=[(150, 70, 30)])
    r.sit(60)
    r.frame[110:340, 290:370] = (150, 70, 30)
    out = r.go(20, SEAT, (290, 110, 370, 340))
    assert out.visits > 0 and out.guests == 1 and out.staff == 1


def test_uniform_in_dim_light():
    f = np.zeros((200, 100, 3), np.uint8)
    f[:] = (70, 34, 17)
    assert torso_match(f, (0, 0, 100, 200), [(150, 70, 30)]) > 0.8
    f[:] = (60, 60, 170)
    assert torso_match(f, (0, 0, 100, 200), [(150, 70, 30)]) < 0.2


def test_lost_behind_a_waiter_is_hidden():
    r = Room()
    r.sit(60)
    out = r.go(20, (140, 90, 250, 345))
    assert out.hidden or out.guests == 1


def test_leaving_by_the_exit_is_noticed():
    r = Room(exits=[[(500, 0), (640, 0), (640, 480), (500, 480)]])
    r.sit(60)
    for x in range(150, 560, 12):
        r.go(0.25, (x, 150, x + 80, 330))
    assert r.go(1).gone_by_exit


def test_ids_survive_a_short_gap_and_weak_boxes():
    k = Tracker()
    first = k.update([[10, 10, 60, 160, 0.9]], 0.0)[0].id
    assert k.update([[12, 10, 62, 160, 0.35]], 0.5)[0].id == first
    k.update([], 1.0)
    assert k.update([[14, 11, 64, 161, 0.9]], 1.5)[0].id == first
    assert k.update([[300, 10, 350, 160, 0.35]], 2.0) == [], "a weak box alone starts nothing"


def test_two_guests_dropped_and_found_again():
    r = Room()
    other = (290, 150, 370, 330)
    r.go(100, SEAT, other)
    r.go(5)  # both lost for longer than the tracker remembers
    assert r.go(2, other, SEAT).guests == 2, "same seats, same guests"
