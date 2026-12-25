"""Has the camera been knocked? Compares the room now with the room at calibration.

The picture is cut into tiles and each tile finds its own shift. People only spoil the tiles they
stand in; the rest must agree on one small move of the whole picture.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

WIDTH = 480
TILE = 80


@dataclass(frozen=True)
class Shift:
    kind: str  # ok, moved, unclear, blank
    matrix: np.ndarray | None = None  # calibration pixels to pixels now
    pixels: float = 0.0  # largest move in the picture


def _prepare(frame):
    grey = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
    small = cv2.resize(grey, (WIDTH, round(WIDTH * frame.shape[0] / frame.shape[1])), interpolation=cv2.INTER_AREA).astype(np.float32)
    # Log and high-pass: keeps edges, drops light level and shadows.
    log = np.log(small + 12)
    return cv2.GaussianBlur(log, (0, 0), 1.0) - cv2.GaussianBlur(log, (0, 0), 9), float(small.std())


class CameraCheck:
    def __init__(self, scene, max_shift=0.03, history=3):
        """scene: a picture of the room at calibration. max_shift: share of the picture width."""
        self.scene, _ = _prepare(scene)
        self.ratio = scene.shape[1] / WIDTH
        self.width = scene.shape[1]
        self.max_shift = max_shift
        h, w = self.scene.shape
        ys = np.linspace(0, h - TILE, max(3, round(h / TILE * 1.4))).astype(int)
        xs = np.linspace(0, w - TILE, max(4, round(w / TILE * 1.4))).astype(int)
        texture = [(self.scene[y : y + TILE, x : x + TILE].std(), x, y) for y in ys for x in xs]
        floor = max(0.012, 0.25 * np.median([q[0] for q in texture]))
        self.tiles = [(x, y) for s, x, y in texture if s > floor]
        self.window = cv2.createHanningWindow((TILE, TILE), cv2.CV_32F)
        self._recent: list[Shift] = []
        self.history = history

    def measure(self, frame) -> Shift:
        now, spread = _prepare(frame)
        if spread < 2.0:
            return Shift("blank")
        if len(self.tiles) < 4:
            return Shift("ok", None)
        a, b = [], []
        for x, y in self.tiles:
            (dx, dy), sure = cv2.phaseCorrelate(self.scene[y : y + TILE, x : x + TILE], now[y : y + TILE, x : x + TILE], self.window)
            if sure > 0.12:
                a.append((x + TILE / 2, y + TILE / 2))
                b.append((x + TILE / 2 + dx, y + TILE / 2 + dy))
        need = max(4, 0.25 * len(self.tiles))
        if len(a) >= need:
            M, good = cv2.estimateAffinePartial2D(np.float32(a), np.float32(b), method=cv2.RANSAC, ransacReprojThreshold=1.2)
            if M is not None and good.sum() >= max(need, 0.5 * len(a)):
                M = M.astype(float)
                M[:, 2] *= self.ratio
                h, w = self.scene.shape
                corners = np.array([(0, 0), (w, 0), (w, h), (0, h)], float) * self.ratio
                move = float(np.abs(corners @ M[:, :2].T + M[:, 2] - corners).max())
                if move > self.max_shift * self.width:
                    return Shift("moved", None, move)
                # Below a third of a pixel the estimate is noise, not a nudge.
                return Shift("ok", M if move > 0.35 * self.ratio else None, move)
        # Tiles disagree. A large move shows up as one clear shift of the whole picture.
        win = cv2.createHanningWindow(now.shape[::-1], cv2.CV_32F)
        (dx, dy), sure = cv2.phaseCorrelate(self.scene, now, win)
        far = float(np.hypot(dx, dy) * self.ratio)
        if sure > 0.15 and far > self.max_shift * self.width:
            return Shift("moved", None, far)
        return Shift("unclear")

    def update(self, frame) -> Shift:
        """Smoothed over a few checks, so one crowded picture changes nothing."""
        s = self.measure(frame)
        self._recent = (self._recent + [s])[-4 * self.history :]
        last = self._recent[-self.history :]
        if len(last) == self.history and all(q.kind == last[0].kind for q in last):
            if last[0].kind != "unclear":
                return s
            if len(self._recent) == 4 * self.history and all(q.kind == "unclear" for q in self._recent):
                return Shift("moved")  # nothing lines up any more for a long time
        steady = next((q for q in reversed(self._recent) if q.kind == "ok"), None)
        return steady or s
