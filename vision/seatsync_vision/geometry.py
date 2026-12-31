from __future__ import annotations

import cv2
import numpy as np


def apply(M, points):
    """Apply a 2x3 matrix to points."""
    p = np.asarray(points, float)
    return p @ np.asarray(M)[:, :2].T + np.asarray(M)[:, 2]


def inside(polygon, x, y) -> bool:
    return cv2.pointPolygonTest(np.asarray(polygon, np.float32), (float(x), float(y)), False) >= 0


def stands_in(areas, box) -> bool:
    """Is a person in one of these floor areas? The feet decide. Slightly higher also counts, for feet hidden by others."""
    x, h = (box[0] + box[2]) / 2, box[3] - box[1]
    return any(inside(a, x, box[3] - f * h) for a in areas for f in (0.03, 0.2))


def iou(a, b) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    both = w * h
    return both / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both)


def covered(a, by) -> float:
    """Share of box a that lies behind box `by`."""
    w = min(a[2], by[2]) - max(a[0], by[0])
    h = min(a[3], by[3]) - max(a[1], by[1])
    return max(w, 0) * max(h, 0) / max((a[2] - a[0]) * (a[3] - a[1]), 1e-6)
