"""Console, event file, drawn-on picture and the read-only state address."""

from __future__ import annotations

import json
import sys
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np

from .geometry import apply
from .pipeline import Restaurant, scaled

ANSI = {"free": "\033[32m", "waiting": "\033[31m", "served": "\033[31m", "dirty": "\033[33m"}
BGR = {"free": (80, 170, 60), "waiting": (50, 50, 220), "served": (50, 50, 220), "dirty": (30, 160, 240)}
WORDS = {"free": "Free", "waiting": "Seated, no waiter yet", "served": "Seated, served", "dirty": "Needs clearing"}


def clock_text(seconds) -> str:
    s = int(seconds)
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def state_word(m) -> str:
    return "Cleared, not set" if m.status == "dirty" and m.look == "cleared" else WORDS[m.status]


def table_lines(r: Restaurant, color=False) -> list[str]:
    lines = [f"{'Table':8}{'State':24}{'Timer':>8}  {'Sure':>5}  Why"]
    for m in r.machines.values():
        s = r.table_state(m)
        word = f"{state_word(m):24}"
        if color:
            word = ANSI[m.status] + word + "\033[0m"
        lines.append(f"{m.id:8}{word}{clock_text(s['timer']) if s['timer'] else '-':>8}  {m.confidence:>4.0%}   {m.reason}")
    for a in r.book.alerts:
        if a.resolvedAt is None:
            lines.append(f"  ! {a.title}. {a.detail}.")
    return lines


def event_line(e: dict) -> str:
    at = clock_text(e["t"])
    if e["event"] == "state":
        return f"[{at}] {e['table']}: {e['from']} -> {e['status']} ({e['confidence']:.0%}) {e['reason']}"
    if e["event"] == "health":
        return f"[{at}] {e['table']}: {e['reason'] if e['health'] != 'ok' else 'camera is back'}"
    return f"[{at}] {'ALERT' if e['event'] == 'alert-raised' else 'alert over'}: {e['title']}"


class Console:
    def __init__(self, stream=sys.stdout, every=1.0):
        self.stream, self.every = stream, every
        self.live = stream.isatty()
        self._next = 0.0
        self._recent: list[str] = []

    def events(self, events):
        for e in events:
            line = event_line(e)
            self._recent = (self._recent + [line])[-6:]
            if not self.live:
                print(line, file=self.stream, flush=True)

    def show(self, r: Restaurant):
        now = time.monotonic()
        if not self.live or now < self._next:
            return
        self._next = now + self.every
        text = "\n".join(table_lines(r, color=True) + ["", *self._recent, "", "Ctrl+C to stop"])
        self.stream.write("\033[H\033[J" + text + "\n")
        self.stream.flush()


class EventLog:
    """One JSON object per line: state changes and alerts. No pictures, no people."""

    def __init__(self, path, wall_clock=True):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.file = open(path, "a", encoding="utf-8")
        self.wall_clock = wall_clock

    def write(self, events):
        for e in events:
            if self.wall_clock:
                e = {"at": datetime.now().astimezone().isoformat(timespec="seconds"), **e}
            self.file.write(json.dumps(e) + "\n")
        self.file.flush()

    def close(self):
        self.file.close()


def _label(img, text, x, y, color):
    (w, h), base = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
    x, y = int(np.clip(x, 0, max(img.shape[1] - w - 8, 0))), int(max(y, h + 8))
    cv2.rectangle(img, (x, y - h - 6), (x + w + 8, y + base), color, -1)
    cv2.putText(img, text, (x + 4, y - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)


def annotate(frame, r: Restaurant, camera: str):
    out = frame.copy()
    w = r.watchers[camera]
    M = w.shift.matrix
    for k in w.tracks:
        x1, y1, x2, y2 = (int(v) for v in k.box)
        p = w.seating.people.get(k.id)
        word = "guest" if p and p.settled else "staff" if p and w.seating._is_staff(p) else "person"
        cv2.rectangle(out, (x1, y1), (x2, y2), (200, 200, 200), 1)
        cv2.putText(out, word, (x1 + 3, y1 + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (240, 240, 240), 1, cv2.LINE_AA)
    for t, v in w.tables:
        m = r.machines[t.id]
        top = scaled(v.top, w.camera, frame.shape)
        if M is not None:
            top = apply(M, top)
        color = BGR[m.status] if m.health == "ok" else (130, 130, 130)
        cv2.polylines(out, [np.int32(top)], True, color, 2, cv2.LINE_AA)
        timer = r.table_state(m)["timer"]
        text = f"{m.id} {state_word(m)}" + (f" {clock_text(timer)}" if timer else "") if m.health == "ok" else f"{m.id} {m.health}"
        _label(out, text, top[:, 0].min(), top[:, 1].min() - 4, color)
    if w.shift.kind != "ok":
        _label(out, {"moved": "Camera moved, recalibrate", "blank": "No picture"}.get(w.shift.kind, ""), 8, 24, (60, 60, 60)) if w.shift.kind in ("moved", "blank") else None
    return out


class StateServer:
    """GET /state on 127.0.0.1 only. Nothing can be changed through it."""

    LOCAL = ("127.0.0.1", "localhost", "[::1]")

    def __init__(self, port: int):
        self._body = b"{}"
        outer = self

        class Handler(BaseHTTPRequestHandler):
            server_version = "housecount"
            sys_version = ""

            def do_GET(self):
                host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
                if host not in outer.LOCAL:  # a web page must not reach this through a made-up domain
                    return self._send(403, b'{"error":"local use only"}')
                if self.path.split("?")[0] != "/state":
                    return self._send(404, b'{"error":"try /state"}')
                self._send(200, outer._body)

            def _refuse(self):
                self._send(405, b'{"error":"read only"}')

            do_POST = do_PUT = do_DELETE = do_PATCH = _refuse

            def _send(self, code, body):
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                origin = self.headers.get("Origin") or ""
                if origin.split("://")[-1].rsplit(":", 1)[0] in outer.LOCAL:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.http = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.http.daemon_threads = True
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def publish(self, state: dict):
        self._body = json.dumps(state).encode()

    def close(self):
        self.http.shutdown()
        self.http.server_close()
