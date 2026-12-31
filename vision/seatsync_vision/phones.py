"""Alerts on staff phones, through the free ntfy app (https://ntfy.sh, open source).

Off until `track.py phones --on`. Only the alert's words leave this computer: "Table 4 has waited 5 min".
No picture, no camera address, no restaurant name. The channel name works like a password: anybody who knows it
can read the alerts, so it is random and kept with the restaurant's other data.
"""

from __future__ import annotations

import json
import os
import queue
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from .config import Config, write_atomic

SERVER = "https://ntfy.sh"
KINDS = {"no-waiter": (5, "red_circle"), "needs-cleaning": (4, "yellow_circle"), "table-ready": (3, "green_circle")}


def _file(cfg: Config) -> Path:
    return cfg.data_dir / "phones.json"


def load(cfg: Config) -> dict | None:
    try:
        got = json.loads(_file(cfg).read_text())
        return got if got.get("topic") else None
    except (OSError, ValueError, AttributeError):
        return None


def turn_on(cfg: Config, server=None, kinds=None) -> dict:
    """Keeps the channel if there is one, so phones don't have to subscribe again."""
    old = load(cfg) or {}
    server = (server or old.get("server") or SERVER).rstrip("/")
    u = urlsplit(server)
    if u.scheme not in ("http", "https") or not u.hostname or "@" in u.netloc:
        raise ValueError("the phone server should look like https://ntfy.example.com. Put an access token in SEATSYNC_NTFY_TOKEN")
    unknown = set(kinds or []) - set(KINDS)
    if unknown:
        raise ValueError(f"unknown alert {', '.join(sorted(unknown))}. Choose from {', '.join(KINDS)}")
    got = {"server": server, "topic": old.get("topic") or f"tables-{secrets.token_hex(8)}", "kinds": list(kinds or old.get("kinds") or KINDS)}
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    write_atomic(_file(cfg), json.dumps(got, indent=2))
    _file(cfg).chmod(0o600)
    return got


def turn_off(cfg: Config) -> bool:
    there = _file(cfg).exists()
    _file(cfg).unlink(missing_ok=True)
    return there


def send(settings: dict, title: str, message: str, priority=3, tag="", timeout=8):
    body = {"topic": settings["topic"], "title": title, "message": message, "priority": priority, "tags": [tag] if tag else []}
    head = {"Content-Type": "application/json", "User-Agent": "python"}
    if os.environ.get("SEATSYNC_NTFY_TOKEN"):
        head["Authorization"] = "Bearer " + os.environ["SEATSYNC_NTFY_TOKEN"]
    with urllib.request.urlopen(urllib.request.Request(settings["server"], json.dumps(body).encode(), head), timeout=timeout) as r:
        r.read()


class PhoneAlerts:
    """Sends in the background: a slow network must never hold up the tracking."""

    STALE_S = 180  # an alert this old would only confuse
    WAIT_S = (2, 5, 15, 30)

    def __init__(self, settings: dict, sender=send, clock=time.monotonic, say=lambda text: print(text, file=sys.stderr)):
        self.settings, self.sender, self.clock, self.say = settings, sender, clock, say
        self.todo: queue.Queue = queue.Queue(maxsize=100)
        self.over: set[str] = set()  # alerts that ended before they were sent
        self.sent = self.dropped = 0
        self.problem: str | None = None
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._work, daemon=True)
        self._thread.start()

    def events(self, events):
        for e in events:
            if e["event"] == "alert-raised" and e["kind"] in self.settings["kinds"]:
                try:
                    self.todo.put_nowait((self.clock(), e))
                except queue.Full:
                    self.dropped += 1
            elif e["event"] == "alert-resolved" and not self.todo.empty():
                self.over.add(e["id"])

    def _work(self):
        while not self._stop.is_set():
            try:
                since, e = self.todo.get(timeout=0.2)
            except queue.Empty:
                self.over.clear()
                continue
            for wait in (*self.WAIT_S, None):
                if self.clock() - since > self.STALE_S or e["id"] in self.over:
                    self.dropped += 1
                    break
                priority, tag = KINDS[e["kind"]]
                try:
                    self.sender(self.settings, e["title"], e["detail"], priority, tag)
                    self.sent += 1
                    self._problem(None)
                    break
                except urllib.error.HTTPError as err:
                    self._problem("the phone service says there were too many alerts today" if err.code == 429 else f"the phone service refused the alert (code {err.code})")
                    if err.code != 429 and err.code < 500:  # asking again won't help
                        wait = None
                except Exception:  # no network, timeout, bad answer
                    self._problem("no connection to the phone service")
                if wait is None or self._stop.wait(wait):
                    self.dropped += 1
                    break

    def _problem(self, text):
        if text and text != self.problem:
            self.say(f"Phone alerts: {text}. The dashboard still shows every alert.")
        self.problem = text

    def close(self, patience=3.0):
        end = time.monotonic() + patience
        while not self.todo.empty() and time.monotonic() < end and not self.problem:
            time.sleep(0.05)
        self._stop.set()
        self._thread.join(timeout=2)
