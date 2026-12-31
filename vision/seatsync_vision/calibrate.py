"""Drawing table tops and seating zones on a picture. The window is a thin layer over `Sketch`."""

from __future__ import annotations

import cv2
import numpy as np

from .config import Camera, Config, TableConfig, View

ENTER, BACK, ESC = (10, 13), (8, 127), 27


def suggest_zone(top, frame_size) -> list:
    """The table top plus room for chairs and guests on every side."""
    p = np.float32(top)
    centre = p.mean(0)
    reach = 0.62 * np.sqrt(cv2.contourArea(p))
    away = p - centre
    out = p + away / np.maximum(np.linalg.norm(away, axis=1, keepdims=True), 1) * reach * [1.15, 0.9]
    out = np.r_[out, out - [0, reach * 0.35]]  # seated guests rise above the table in the picture
    hull = cv2.convexHull(np.float32(out))[:, 0]
    return [[int(np.clip(x, 0, frame_size[0] - 1)), int(np.clip(y, 0, frame_size[1] - 1))] for x, y in hull]


class Sketch:
    """What the user has clicked so far."""

    def __init__(self, frame):
        self.frame = frame
        self.size = (frame.shape[1], frame.shape[0])
        self.points: list = []
        self.stage = "top"  # top, zone, uniform, exit, line
        self.top: list | None = None
        self.zone: list | None = None
        self.tables: list[tuple[str, list, list]] = []
        self.colors: list = []
        self.exits: list = []
        self.lines: list = []

    PROMPTS = {
        "top": "Click around the table TOP, then Enter.  U: uniform  E: exit door  L: line at the door  S: save and finish  Esc: give up",
        "zone": "Enter: keep this seating zone, or click your own around the chairs and then Enter",
        "uniform": "Click on a uniform (shirt or apron) of someone at work.  Enter: back",
        "exit": "Click around the door guests leave through, then Enter",
        "line": "Click around the FLOOR where people wait for a table, then Enter. Leave out the host's own place",
    }

    def click(self, x, y):
        if self.stage == "uniform":
            part = self.frame[max(y - 4, 0) : y + 5, max(x - 4, 0) : x + 5].reshape(-1, 3)
            self.colors.append([int(v) for v in np.median(part, axis=0)])
        else:
            self.points.append([int(x), int(y)])

    def key(self, k) -> str | None:
        """Returns "name" when a table is drawn and needs a name, "save" or "quit" at the end."""
        if k in BACK and self.points:
            self.points.pop()
        elif k in ENTER:
            return self._finish()
        elif self.stage == "top" and not self.points and k in (ord("u"), ord("e"), ord("l")):
            self.stage = {ord("u"): "uniform", ord("e"): "exit", ord("l"): "line"}[k]
        elif self.stage == "top" and k == ord("s"):
            return "save"
        elif k == ESC:
            return "quit"
        return None

    def _finish(self):
        if self.stage == "uniform":
            self.stage = "top"
        elif self.stage == "top" and len(self.points) >= 3:
            self.top, self.points = self.points, []
            self.zone, self.stage = suggest_zone(self.top, self.size), "zone"
        elif self.stage == "zone":
            if len(self.points) >= 3:
                self.zone = self.points
            self.points, self.stage = [], "top"
            return "name"
        elif self.stage in ("exit", "line"):
            if len(self.points) >= 3:
                (self.exits if self.stage == "exit" else self.lines).append(self.points)
            self.points, self.stage = [], "top"
        return None

    def named(self, name, seats):
        self.tables.append((name, seats, self.top, self.zone))
        self.top = self.zone = None

    def draw(self):
        out = self.frame.copy()
        for name, _, top, zone in self.tables:
            cv2.polylines(out, [np.int32(zone)], True, (170, 170, 170), 1, cv2.LINE_AA)
            cv2.polylines(out, [np.int32(top)], True, (80, 170, 60), 2, cv2.LINE_AA)
            cv2.putText(out, name, tuple(np.int32(np.mean(top, 0))), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
        if self.stage == "zone" and not self.points:
            cv2.polylines(out, [np.int32(self.zone)], True, (30, 160, 240), 2, cv2.LINE_AA)
        if self.top:
            cv2.polylines(out, [np.int32(self.top)], True, (80, 170, 60), 2, cv2.LINE_AA)
        for e in self.exits:
            cv2.polylines(out, [np.int32(e)], True, (220, 120, 40), 2, cv2.LINE_AA)
        for e in self.lines:
            cv2.polylines(out, [np.int32(e)], True, (166, 71, 31), 2, cv2.LINE_AA)
        for p in self.points:
            cv2.circle(out, tuple(p), 4, (50, 50, 220), -1, cv2.LINE_AA)
        if len(self.points) > 1:
            cv2.polylines(out, [np.int32(self.points)], False, (50, 50, 220), 2, cv2.LINE_AA)
        cv2.rectangle(out, (0, 0), (out.shape[1], 26), (30, 30, 30), -1)
        cv2.putText(out, self.PROMPTS[self.stage], (8, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)
        return out

    def apply(self, cfg: Config, camera: Camera):
        """Add what was drawn to a config. A table already known gets this camera as a further view."""
        camera.frame_size = list(self.size)
        camera.staff_colors += self.colors
        camera.exits += self.exits
        camera.lines += self.lines
        if camera not in cfg.cameras:
            cfg.cameras.append(camera)
        for name, seats, top, zone in self.tables:
            view = View(camera.name, top, zone)
            old = next((t for t in cfg.tables if t.id == name), None)
            if old:
                old.seats = seats
                old.views = [v for v in old.views if v.camera != camera.name] + [view]
            else:
                cfg.tables.append(TableConfig(name, seats, [view]))


def ask_table(existing) -> tuple[str, int]:
    default = f"T{len(existing) + 1}"
    name = input(f"Table name [{default}]: ").strip() or default
    while True:
        seats = input("Seats [4]: ").strip() or "4"
        if seats.isdigit() and int(seats) > 0:
            return name, int(seats)
        print("Please type a whole number, like 4")


def run_window(frame, cfg_tables, ask=ask_table) -> Sketch | None:
    sketch, title = Sketch(frame), "SeatSync calibration"
    cv2.namedWindow(title, cv2.WINDOW_NORMAL)
    cv2.setMouseCallback(title, lambda e, x, y, *_: sketch.click(x, y) if e == cv2.EVENT_LBUTTONDOWN else None)
    try:
        while True:
            cv2.imshow(title, sketch.draw())
            k = cv2.waitKey(30) & 0xFF
            did = sketch.key(k) if k != 255 else None
            if did == "name":
                sketch.named(*ask([*cfg_tables, *sketch.tables]))
            elif did == "save":
                return sketch
            elif did == "quit":
                return None
    finally:
        cv2.destroyAllWindows()
        cv2.waitKey(1)
