"""The no-waiter alert is for guests who are still there."""

from types import SimpleNamespace

from housecount_vision.alerts import AlertBook
from housecount_vision.config import Limits


def table(last_guest):
    return SimpleNamespace(id="T1", status="waiting", seated_at=0.0, last_guest=last_guest, party_size=1, health="ok", dirty_since=None, ready_since=None, look="unknown")


def raised(book, t, last_guest):
    return [(what, a.kind) for what, a in book.update(t, table(last_guest))]


def test_no_alert_for_guests_who_have_probably_left():
    book = AlertBook(Limits())
    assert raised(book, 310, last_guest=180) == []
    assert raised(book, 330, last_guest=330) == [("raised", "no-waiter")], "they were only out of sight"


def test_a_short_gap_neither_delays_nor_ends_it():
    book = AlertBook(Limits())
    assert raised(book, 300, last_guest=290) == [("raised", "no-waiter")]
    assert raised(book, 340, last_guest=290) == []
