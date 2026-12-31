"""What state a table is in. Pure logic: no pictures, no clock of its own, so it can be stepped in tests.

free -> waiting -> served -> dirty -> free. The names match TableStatus on the website.

The rule that keeps laid tables safe: `dirty` is only reachable from waiting or served. Plates on a
free table, or staff laying one, can change the note beside the state but never the state.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass

from .config import Limits
from .look import Verdict
from .people import People


@dataclass
class Seen:
    """Everything the cameras say about one table at one moment."""

    people: People
    look: Verdict | None = None  # None: not judged this time
    health: str = "ok"  # ok, no-signal, camera-moved, no-picture


HEALTH_TEXT = {
    "no-signal": "no signal from the camera, holding the last state",
    "camera-moved": "camera moved, recalibrate; holding the last state",
    "no-picture": "the camera picture is black or blank, holding the last state",
}


def ago(seconds: float) -> str:
    return f"{seconds:.0f} s" if seconds < 90 else f"{seconds / 60:.0f} min"


class TableMachine:
    def __init__(self, table_id: str, limits: Limits):
        self.id, self.limits = table_id, limits
        self.status = "free"
        self.look = "unknown"  # set, not-set, cleared, needs-clearing, unknown
        self.reason = "no guests seen yet"
        self.confidence = 0.5
        self.health = "ok"
        self.party_id: str | None = None
        self.party_size = 0
        self.seated_at: float | None = None
        self.greeted_at: float | None = None
        self.dirty_since: float | None = None
        self.last_guest: float | None = None
        self.by_staff = False  # the current state was set by hand
        self.ready_since: float | None = None  # became free after a clean, for the table-ready note
        self._absent = 0.0
        self._judging = 0.0
        self._t: float | None = None
        self._looks: deque = deque()
        self._sizes: deque = deque()
        self._parties = 0
        self.last_look: Verdict | None = None

    # ---- Commands from staff ----

    def mark_clean(self, t: float):
        self._to_free(t, "marked clean by staff", 1.0, ready=self.status == "dirty")
        self.by_staff = True

    # ---- One step ----

    def update(self, t: float, seen: Seen) -> bool:
        """Returns True when the state changed."""
        dt = 0.0 if self._t is None else max(t - self._t, 0.0)
        self._t = t
        before = self.status
        self.health = seen.health
        if seen.health != "ok":
            self._looks.clear()
            self.reason = HEALTH_TEXT[seen.health]
            self.confidence = min(self.confidence, 0.4)
            return False
        if seen.look:
            self.last_look = seen.look
            self._looks.append((t, seen.look))
        while self._looks and t - self._looks[0][0] > 30:
            self._looks.popleft()
        p = seen.people
        if p.guests:
            self._occupied(t, p)
        elif self.status in ("waiting", "served"):
            self._emptying(t, dt, p)
        elif self.status == "dirty":
            self._dirty(t, p)
        else:
            self._free(t, p)
        return self.status != before

    def held(self, t, kinds, seconds) -> bool:
        """Was the verdict one of `kinds` for this long? One odd look out of ten is forgiven."""
        if not self._looks or self._looks[-1][0] < t - 3:
            return False
        recent = [v.kind for at, v in self._looks if at > t - seconds - 1e-6]
        spans = self._looks[0][0] <= t - seconds + 1.01
        good = sum(k in kinds for k in recent)
        return spans and len(recent) >= 3 and recent[-1] in kinds and good >= 0.9 * len(recent)

    def _occupied(self, t, p: People):
        self.last_guest = t
        self._absent = self._judging = 0.0
        self.by_staff = False
        if self.status in ("free", "dirty"):
            was_dirty = self.status == "dirty"
            self._found_unset = not was_dirty and self.look in ("not-set", "cleared")
            self._parties += 1
            self.status, self.party_id = "waiting", f"{self.id}-P{self._parties}"
            self.seated_at = min(p.since if p.since is not None else t, t)
            if self.dirty_since is not None:
                self.seated_at = max(self.seated_at, self.dirty_since)
            self.greeted_at = self.dirty_since = self.ready_since = None
            self._sizes.clear()
            self.party_size = 0
            self._note = "guests sat down before it was cleared" if was_dirty else ""
        if p.visit and self.status == "waiting":
            self.status, self.greeted_at = "served", t
        self._sizes.append((t, p.guests))
        while t - self._sizes[0][0] > 120:
            self._sizes.popleft()
        self.party_size = max(n for _, n in self._sizes)
        self.look = "unknown"
        n = f"{p.guests} guest{'' if p.guests == 1 else 's'} seated"
        self.reason = f"{n}, no waiter seen yet" if self.status == "waiting" else f"{n}, a waiter came {ago(t - self.greeted_at)} ago"
        if self._note and self.status == "waiting":
            self.reason += f" ({self._note})"
        self.confidence = min(0.99, 0.35 + 0.65 * p.confidence)

    _note = ""
    _found_unset = False

    def _emptying(self, t, dt, p: People):
        """Nobody is seen any more. Did they leave, and what did they leave behind?"""
        lim = self.limits
        if p.visit and self.status == "waiting":
            self.status, self.greeted_at = "served", t
        cleared = self.held(t, ("cleared",), lim.judge_s)
        if p.hidden and not cleared:
            self.reason, self.confidence = "somebody is standing in front of the guests' seats, waiting for a clear view", 0.6
            return
        # Someone who isn't staff is back at the table: wait to see whether they sit down again.
        if p.others > p.staff and not cleared and self._absent < lim.leave_solo_s:
            self._absent += 0.34 * dt
        else:
            self._absent += dt
        grace = lim.leave_exit_s if p.gone_by_exit else lim.leave_solo_s if self.party_size <= 1 else lim.leave_s
        away = t - self.last_guest if self.last_guest is not None else self._absent
        if self._absent < grace and not (cleared and self._absent > lim.judge_s):
            self.reason = f"nobody seen for {ago(away)}, waiting {grace - self._absent:.0f} s more before calling it left"
            self.confidence = 0.75 - 0.3 * self._absent / grace
            return
        gone = f"guests left {ago(away)} ago"
        look = self.last_look
        stay = (self.last_guest or t) - (self.seated_at or t)
        if self._found_unset and stay < lim.staff_stay_s and not self.held(t, ("match",), lim.judge_s):
            # It wasn't set before they came and they weren't there long: staff laying it, not a party.
            self._to_free(t, "somebody was at the table for a short while, probably staff; it wasn't set before", 0.5, ready=False)
            self.look = "not-set"
        elif look and look.kind == "no-picture":
            self._to_dirty("needs-clearing", f"{gone}, no set picture saved to compare with", 0.4)
        elif self.held(t, ("match",), lim.judge_s):
            self._to_free(t, f"{gone} and it still matches its set picture", look.confidence, ready=False)
        elif cleared:
            self._to_dirty("cleared", f"{gone}, cleared but not set", look.confidence)
        elif self.held(t, ("differ", "cleared"), lim.judge_s):
            self._to_dirty("needs-clearing", f"{gone}, {look.text}", look.confidence)
        elif self.held(t, ("match", "unsure", "differ", "cleared"), lim.judge_s):
            self._judging += dt
            self.reason, self.confidence = f"{gone}, {look.text}, looking again", 0.4
            if self._judging >= lim.unsure_s:
                if stay >= lim.real_stay_s:
                    self._to_dirty("needs-clearing", f"{gone} after {ago(stay)}, {look.text}: please check", 0.5)
                else:
                    self._to_free(t, f"{gone} after a short stay, {look.text}", 0.5, ready=False)
        else:
            view = f"only {look.view:.0%} of the table top is visible" if look and look.kind == "hidden" else "no clear look at the table top yet"
            self.reason, self.confidence = f"{gone}, {view}", 0.4

    def _dirty(self, t, p: People):
        lim, look = self.limits, self.last_look
        gone = f"guests left {ago(t - self.dirty_since)} ago"
        if self.held(t, ("match",), lim.set_s) and p.others == 0:
            self._to_free(t, "cleared and set again, " + look.text, look.confidence, ready=True)
            return
        if self.held(t, ("cleared",), lim.judge_s):
            self.look = "cleared"
        elif self.held(t, ("differ",), lim.judge_s):
            self.look = "needs-clearing"
        if look and look.kind == "hidden":
            self.reason = f"{gone}, {look.text}, holding"
            self.confidence = min(self.confidence, 0.6)
        elif self.look == "cleared":
            self.reason, self.confidence = f"{gone}, cleared but not set yet", look.confidence if look else 0.5
        elif look and look.kind == "match":
            self.reason, self.confidence = f"{gone}, looks set, making sure", 0.6
        elif look:
            self.reason, self.confidence = f"{gone}, {look.text}", look.confidence

    def _free(self, t, p: People):
        """Whatever is on the table here, nobody has sat down, so it is never dirty."""
        look = self.last_look
        if self.held(t, ("match",), 5):
            self.look = "set"
        elif self.look == "set" and p.others:
            pass  # somebody is sitting down or leaning over it: that says nothing about how it was laid
        elif self.held(t, ("cleared",), 5):
            self.look = "cleared"
        elif self.held(t, ("differ",), 5):
            self.look = "not-set"
        if self.look == "set":
            self.by_staff = False
        if self.by_staff:
            self.reason, self.confidence = "marked clean by staff", 1.0
            return
        busy = ", staff at the table" if p.staff else ", somebody is at the table" if p.others else ""
        if self.look == "set":
            shown = look.text if look and look.kind == "match" else "matched its set picture, " + (look.text if look else "")
            self.reason, self.confidence = shown + busy, max(0.7, look.confidence if look and look.kind == "match" else 0.7)
        elif self.look in ("not-set", "cleared"):
            what = "cleared, not set" if self.look == "cleared" else "not set as in its picture"
            self.reason, self.confidence = f"{what}, but nobody has sat here{busy}", 0.7
        else:
            self.reason, self.confidence = (look.text if look else "not judged yet") + busy, 0.5

    def _to_free(self, t, reason, confidence, ready):
        self.status, self.look = "free", "set"
        self.reason, self.confidence = reason, confidence
        self.ready_since = t if ready else None
        self.party_id, self.party_size = None, 0
        self.seated_at = self.greeted_at = self.dirty_since = self.last_guest = None
        self._absent = self._judging = 0.0

    def _to_dirty(self, look, reason, confidence):
        # Counted from when the guests were last seen, not from when we became sure.
        self.dirty_since = self.last_guest if self.last_guest is not None else self._t
        self.status, self.look, self.reason, self.confidence = "dirty", look, reason, confidence
        self.party_id, self.party_size = None, 0
        self.seated_at = self.greeted_at = None
        self._absent = self._judging = 0.0

    # ---- Surviving a restart ----

    KEPT = ("status", "look", "party_id", "party_size", "seated_at", "greeted_at", "dirty_since", "last_guest", "_parties")

    def snapshot(self, now) -> dict:
        out = {k: getattr(self, k) for k in self.KEPT}
        for k in ("seated_at", "greeted_at", "dirty_since", "last_guest"):
            out[k] = None if out[k] is None else now - out[k]  # as ages: the clock restarts
        return out

    def restore(self, data: dict, now, passed=0.0):
        for k in self.KEPT:
            v = data.get(k)
            if k in ("seated_at", "greeted_at", "dirty_since", "last_guest") and v is not None:
                v = now - v - passed
            setattr(self, k, v)
        if self.status in ("waiting", "served"):
            self.last_guest = now
        self.reason = "restored after a restart"
