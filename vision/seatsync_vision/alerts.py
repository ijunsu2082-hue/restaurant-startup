"""Alerts in the website's shape: raised once, resolved when the cause ends."""

from __future__ import annotations

from dataclasses import dataclass

from .config import Limits
from .state import TableMachine, ago

MAX_ALERTS = 40
SEEN_LATELY_S = 20


@dataclass
class Alert:
    id: str
    kind: str  # no-waiter, needs-cleaning, table-ready
    tableId: str
    raisedAt: float
    resolvedAt: float | None
    title: str
    detail: str


def table_name(table_id: str) -> str:
    return f"Table {table_id[1:]}" if table_id[:1] == "T" and table_id[1:].isdigit() else f"Table {table_id}"


class AlertBook:
    def __init__(self, limits: Limits):
        self.limits = limits
        self.alerts: list[Alert] = []  # newest first
        self._next = 1
        self._ready_done: dict[str, float] = {}

    def active(self, table_id, kind) -> Alert | None:
        return next((a for a in self.alerts if a.tableId == table_id and a.kind == kind and a.resolvedAt is None), None)

    def update(self, t: float, m: TableMachine) -> list[tuple[str, Alert]]:
        """Returns ("raised" or "resolved", alert) pairs."""
        lim, events, name = self.limits, [], table_name(m.id)
        wanted = {}
        if m.status == "waiting" and t - m.seated_at >= lim.waiter_alert_s:
            size = f"Party of {m.party_size}" if m.party_size else "Guests seated"
            wanted["no-waiter"] = (f"{name} has waited {ago(lim.waiter_alert_s)}", f"{size}, no waiter yet")
        if m.status == "dirty" and t - m.dirty_since >= lim.dirty_alert_s:
            wanted["needs-cleaning"] = (f"{name} needs clearing", f"Guests left {ago(t - m.dirty_since)} ago") if m.look != "cleared" else (f"{name} needs setting", "Cleared, not set yet")
        if m.status == "free" and m.ready_since is not None and t - m.ready_since < lim.ready_alert_s:
            wanted["table-ready"] = (f"{name} is ready", "Clean and set")
        for kind in ("no-waiter", "needs-cleaning", "table-ready"):
            now = self.active(m.id, kind)
            if kind in wanted and now is None:
                # While the camera is out, somebody may have come already: raise nothing new.
                if m.health != "ok" or (kind == "table-ready" and self._ready_done.get(m.id) == m.ready_since):
                    continue
                # They may have left already. If they are only hidden, the alert comes when they are seen again.
                if kind == "no-waiter" and m.last_guest is not None and t - m.last_guest > SEEN_LATELY_S:
                    continue
                if kind == "table-ready":
                    self._ready_done[m.id] = m.ready_since
                a = Alert(f"a{self._next}", kind, m.id, t, None, *wanted[kind])
                self._next += 1
                self.alerts.insert(0, a)
                events.append(("raised", a))
            elif kind not in wanted and now is not None:
                now.resolvedAt = t
                events.append(("resolved", now))
        while len(self.alerts) > MAX_ALERTS:
            old = next((a for a in reversed(self.alerts) if a.resolvedAt is not None), None)
            if old is None:
                break
            self.alerts.remove(old)
        return events
