"""Does a table top look like its own set picture?

Plates and glasses are never searched for. The table top is only compared with saved pictures of
the same table set for service, so a fully laid table and a bare table are treated the same way.

Sizes are in centimetres of real table, worked out from the seat count (or a measured size), so
one set of limits fits near and far tables.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass

import cv2
import numpy as np

from .geometry import apply

PX_PER_CM = 1.5
AREA_BY_SEATS = {1: 0.36, 2: 0.49, 3: 0.64, 4: 0.81, 5: 1.1, 6: 1.44, 8: 1.9}  # square metres


@dataclass(frozen=True)
class LookLimits:
    slack_cm: float = 4.0  # how far a plate or fork may have moved and still count as the same
    contrast: float = 0.2  # difference that counts, in log brightness (0.2 is about 20 percent)
    light_cm: float = 21.0  # brightness changes wider than about half of this are light, not things
    detail: float = 0.7  # with less than this share of the set picture's detail, things are missing
    match_cm2: float = 9.0  # nothing that differs is larger than this: matches
    differ_cm2: float = 18.0  # something this large differs: does not match
    min_view: float = 0.55  # share of the table top that must be visible to say anything
    full_view: float = 0.80  # share needed to say it matches


@dataclass(frozen=True)
class Verdict:
    kind: str  # match, differ, cleared, unsure, hidden, no-picture
    view: float = 0.0  # share of the table top seen
    largest_cm2: float = 0.0
    areas: int = 0
    confidence: float = 0.0
    reference: int = -1
    closeness: float = 0.0  # 1 identical, 0 at the differ limit

    @property
    def text(self) -> str:
        n = f"{self.areas} area{'' if self.areas == 1 else 's'} differ{'s' if self.areas == 1 else ''}"
        return {
            "match": "matches its set picture",
            "differ": f"{n} from its set picture",
            "cleared": "cleared, not set",
            "unsure": f"almost matches its set picture, {n} slightly",
            "hidden": f"only {self.view:.0%} of the table top is visible",
            "no-picture": "no set picture saved",
        }[self.kind]


class TablePatch:
    """Cuts one table top out of a camera picture at a fixed real-world scale."""

    def __init__(self, polygon, seats: int, area_m2: float | None = None):
        self.polygon = np.asarray(polygon, np.float32)
        area_px = max(cv2.contourArea(self.polygon), 1.0)
        area = area_m2 or AREA_BY_SEATS.get(seats, 0.24 * seats)
        self.scale = PX_PER_CM * 100 * np.sqrt(area / area_px)
        x0, y0 = self.polygon.min(0) - 6 / self.scale
        x1, y1 = self.polygon.max(0) + 6 / self.scale
        self.size = (int(np.ceil((x1 - x0) * self.scale)), int(np.ceil((y1 - y0) * self.scale)))
        # Patch pixel to picture pixel, for the camera as it stood at calibration.
        self.to_picture = np.array([[1 / self.scale, 0, x0], [0, 1 / self.scale, y0]], np.float64)
        mask = np.zeros(self.size[::-1], np.uint8)
        cv2.fillPoly(mask, [np.int32(np.round((self.polygon - [x0, y0]) * self.scale))], 255)
        # The rim is dropped: chair backs and the floor behind it change without the table changing.
        self.mask = cv2.erode(mask, np.ones((3, 3), np.uint8), iterations=2) > 0
        self.rim = self.mask & (cv2.erode(mask, _disc(4.5 * PX_PER_CM)) == 0)

    def cut(self, frame, camera_shift=None):
        """camera_shift: 2x3 matrix from calibration pixels to pixels of this frame."""
        M = self.to_picture
        if camera_shift is not None:
            A = np.vstack([camera_shift, [0, 0, 1]]) @ np.vstack([M, [0, 0, 1]])
            M = A[:2]
        step = 1 / self.scale
        if step > 1.6:  # shrink properly, or thin cutlery flickers in and out
            x0, y0, x1, y1 = self._bounds(M, frame.shape)
            part = cv2.GaussianBlur(frame[y0:y1, x0:x1], (0, 0), step / 2.6)
            M = M.copy()
            M[:, 2] -= [x0, y0]
        else:
            part = frame
        return cv2.warpAffine(part, M, self.size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)

    def _bounds(self, M, shape):
        w, h = self.size
        c = apply(M, [(0, 0), (w, 0), (w, h), (0, h)])
        x0, y0 = np.floor(c.min(0)).astype(int) - 4
        x1, y1 = np.ceil(c.max(0)).astype(int) + 4
        x0, y0 = min(max(x0, 0), shape[1] - 2), min(max(y0, 0), shape[0] - 2)
        return x0, y0, max(min(x1, shape[1]), x0 + 1), max(min(y1, shape[0]), y0 + 1)

    def visible(self, boxes, camera_shift=None):
        """Table-top pixels not covered by anybody."""
        m = self.mask.copy()
        if len(boxes):
            M = self.to_picture if camera_shift is None else (np.vstack([camera_shift, [0, 0, 1]]) @ np.vstack([self.to_picture, [0, 0, 1]]))[:2]
            inv = cv2.invertAffineTransform(M)
            for x1, y1, x2, y2 in np.asarray(boxes, float)[:, :4]:
                q = apply(inv, [(x1, y1), (x2, y1), (x2, y2), (x1, y2)])
                a, b = np.floor(q.min(0)).astype(int) - 2, np.ceil(q.max(0)).astype(int) + 2
                m[max(a[1], 0) : max(b[1], 0), max(a[0], 0) : max(b[0], 0)] = False
        return m


@dataclass
class Picture:
    """A table top averaged over a few frames, with the leftover noise per pixel."""

    color: np.ndarray  # float32 BGR
    noise: np.ndarray  # variance of the averaged brightness, in grey levels squared
    seen: np.ndarray  # bool

    @staticmethod
    def average(cuts, masks):
        cuts = np.stack([c.astype(np.float32) for c in cuts])
        m = np.stack(masks)
        n = m.sum(0)
        w = np.where(n > 0, m, True)[..., None]  # nowhere visible: any filler, `seen` is False there
        mean = (cuts * w).sum(0) / w.sum(0)
        grey = cuts.mean(-1)
        gm = mean.mean(-1)
        var = (((grey - gm) ** 2) * w[..., 0]).sum(0) / np.maximum(n - 1, 1)
        return Picture(mean, (var / np.maximum(n, 1)).astype(np.float32), n >= min(2, len(cuts)))


def _log(color):
    return np.log(cv2.GaussianBlur(color, (0, 0), 1.5) + 4.0)


def _features(color, floor):
    """Brightness as contrast, and two colour differences. `floor` keeps dark pixels from shouting."""
    c = cv2.GaussianBlur(color, (0, 0), 0.8)
    y = c.mean(-1) + floor
    soft = cv2.GaussianBlur(color, (0, 0), 2.2)
    sy = soft.mean(-1) + floor
    return np.dstack([np.log(y), (soft[..., 2] - soft[..., 1]) / sy, (soft[..., 0] - soft[..., 1]) / sy]).astype(np.float32)


def _fit_light(diff, seen, rounds=6):
    """Robust plane: how the light changed across the table. Objects that changed are outliers to it."""
    h, w = seen.shape
    yy, xx = np.nonzero(seen)
    if len(yy) < 50:
        return np.zeros_like(diff)
    if len(yy) > 900:
        pick = np.linspace(0, len(yy) - 1, 900).astype(int)
        yy, xx = yy[pick], xx[pick]
    A = np.stack([np.ones(len(yy)), xx / w - 0.5, yy / h - 0.5], 1)
    gx, gy = np.meshgrid(np.arange(w) / w - 0.5, np.arange(h) / h - 0.5)
    out = np.empty_like(diff)
    for ch in range(diff.shape[2]):
        v = diff[yy, xx, ch].astype(float)
        p = np.array([np.median(v), 0, 0])
        for _ in range(rounds):
            r = v - A @ p
            s = 1.5 * np.median(np.abs(r)) + 0.01
            k = 1 / (1 + (r / s) ** 2) ** 2
            p = np.linalg.solve((A * k[:, None]).T @ A + np.diag([1e-6, 2.0, 2.0]), (A * k[:, None]).T @ v)
        out[..., ch] = p[0] + p[1] * gx + p[2] * gy
    return out.astype(np.float32)


def _disc(radius):
    n = int(np.ceil(radius))
    y, x = np.mgrid[-n : n + 1, -n : n + 1]
    return (x * x + y * y <= radius * radius + 0.5).astype(np.uint8)


def _outside(a, b, disc):
    """How far a lies outside the range of values b has nearby."""
    return np.maximum(np.maximum(a - cv2.dilate(b, disc), cv2.erode(b, disc) - a), 0)


class Reference:
    def __init__(self, picture: Picture, kind: str = "set"):
        self.picture = picture
        self.kind = kind  # set or cleared
        self.log = _log(picture.color)
        self.floor = 0.2 * float(np.median(picture.color.mean(-1)[picture.seen])) + 5 if picture.seen.any() else 20.0
        self.feat = _features(picture.color, self.floor)
        self.noise = picture.noise / (picture.color.mean(-1) + self.floor) ** 2

    def relight(self, picture: Picture, seen):
        """The other picture as it would look in this picture's light, and its noise in the same units."""
        gain = np.exp(_fit_light(_log(picture.color) - self.log, seen))
        color = picture.color / gain
        noise = picture.noise / gain.mean(-1) ** 2 / (color.mean(-1) + self.floor) ** 2
        return color, noise.astype(np.float32)


class TableLook:
    """Keeps the set pictures of one table in one camera and judges the current view against them."""

    def __init__(self, patch: TablePatch, limits: LookLimits = LookLimits(), window: int = 6):
        self.patch, self.limits = patch, limits
        self.refs: list[Reference] = []
        self.live: Reference | None = None  # follows slow changes, only while the table is free and matching
        self._live_base = -1
        self.light: np.ndarray | None = None  # brightness per colour now, against the set picture
        self._cuts: deque = deque(maxlen=window)
        self._cm2 = 1 / PX_PER_CM**2

    # ---- Current view ----

    def add(self, frame, boxes, camera_shift=None):
        self._cuts.append((self.patch.cut(frame, camera_shift), self.patch.visible(boxes, camera_shift)))

    def forget_view(self):
        self._cuts.clear()

    def picture(self) -> Picture | None:
        if not self._cuts:
            return None
        return Picture.average(*zip(*self._cuts))

    def judge(self) -> Verdict:
        if not any(r.kind == "set" for r in self.refs):
            return Verdict("no-picture")
        if len(self._cuts) < min(3, self._cuts.maxlen):
            return Verdict("hidden")
        now = self.picture()
        view = float((now.seen & self.patch.mask).sum() / max(self.patch.mask.sum(), 1))
        if view < self.limits.min_view:
            return Verdict("hidden", view)
        best = None
        live = [self.live] if self.live else []
        for k, ref in enumerate(self.refs + live):
            v = self.compare(ref, now, view)
            if v.kind == "match" and ref.kind == "cleared":
                v = Verdict("cleared", v.view, v.largest_cm2, v.areas, v.confidence, k)
            elif ref.kind == "cleared":
                continue
            else:
                v = Verdict(v.kind, v.view, v.largest_cm2, v.areas, v.confidence, k, v.closeness)
            if best is None or _rank(v) > _rank(best):
                best = v
            if v.kind == "match" and v.closeness > 0.7:
                break
        return best

    def compare(self, ref: Reference, now: Picture, view) -> Verdict:
        lim = self.limits
        seen = now.seen & ref.picture.seen & self.patch.mask
        changed, plain = self.changed_map(ref, now, seen)
        n, labels, stats, _ = cv2.connectedComponentsWithStats(changed.astype(np.uint8), connectivity=8)
        areas = stats[1:, cv2.CC_STAT_AREA] * self._cm2
        largest = float(areas.max()) if len(areas) else 0.0
        big = int((areas >= lim.match_cm2).sum())
        close = float(np.clip(1 - largest / lim.differ_cm2, 0, 1))
        # White plates taken off a white cloth leave no strong difference, only less detail.
        if largest < lim.differ_cm2 and ref.kind == "set" and view >= lim.full_view and self._detail_left(ref, now, seen) < lim.detail:
            return Verdict("cleared", view, largest, max(big, 1), 0.7)
        if largest < lim.match_cm2:
            if view < lim.full_view:
                return Verdict("hidden", view)
            return Verdict("match", view, largest, 0, 0.7 + 0.29 * close * min(1, view / 0.95), closeness=close)
        conf = float(np.clip(0.55 + 0.4 * (areas.sum() / (6 * lim.differ_cm2)), 0, 0.98)) * min(1.0, 0.6 + 0.4 * view / lim.full_view)
        if largest < lim.differ_cm2:
            return Verdict("unsure", view, largest, big, 0.4, closeness=close)
        # Everything that differs is now bare surface: things were taken away and nothing new was left.
        left = cv2.morphologyEx((changed & ~plain).astype(np.uint8), cv2.MORPH_OPEN, _disc(1))
        n, _, stats, _ = cv2.connectedComponentsWithStats(left, connectivity=8)
        if (stats[1:, cv2.CC_STAT_AREA].max() if n > 1 else 0) * self._cm2 < lim.match_cm2:
            return Verdict("cleared", view, largest, big, conf)
        return Verdict("differ", view, largest, big, conf, closeness=close)

    def changed_map(self, ref: Reference, now: Picture, seen):
        """Where the table top shows something its set picture doesn't have nearby, or lacks something it has.

        Each pixel may take any value found within `slack_cm` in the other picture, so every plate,
        fork and napkin may have moved a little, each in its own direction.
        """
        lim = self.limits
        color, now_noise = ref.relight(now, seen)
        cur = _features(color, ref.floor)
        # Sun patches and shadows: wide areas that only got brighter or darker, edges included.
        ratio = np.where(seen, cur[..., 0] - ref.feat[..., 0], 0)
        k = int(lim.light_cm * PX_PER_CM) | 1
        wide = cv2.medianBlur(np.uint8(np.clip(128 + ratio * 110, 0, 255)), k)
        cur[..., 0] -= (wide.astype(np.float32) - 128) / 110

        disc = _disc(lim.slack_cm * PX_PER_CM)
        excess = np.maximum(_outside(cur, ref.feat, disc), _outside(ref.feat, cur, disc)).max(-1)
        noise = np.sqrt(np.maximum(cv2.blur(now_noise + ref.noise, (9, 9)), 0))
        strength = cv2.blur(np.maximum(excess - 1.5 * noise, 0), (3, 3))
        changed = cv2.morphologyEx((strength > lim.contrast).astype(np.uint8), cv2.MORPH_CLOSE, _disc(2.5)) > 0
        changed &= seen

        return changed, self._surface(ref, now, seen)

    def _detail_left(self, ref: Reference, now: Picture, seen) -> float:
        """How much fine detail remains where the set picture has most of it. 1 is all of it."""
        color, now_noise = ref.relight(now, seen)
        fine = lambda f: f[..., 0] - cv2.GaussianBlur(f[..., 0], (0, 0), 5)
        was, is_ = fine(ref.feat), fine(_features(color, ref.floor))
        ok = seen & (now.color.max(-1) < 250) & (ref.picture.color.max(-1) < 250)  # washed-out white has no detail to lose
        if ok.sum() < 0.3 * self.patch.mask.sum():
            return 1.0
        busy = cv2.GaussianBlur(np.abs(was), (0, 0), 4)
        ok &= busy > np.median(busy[ok])
        energy = lambda a, noise: max(float((a[ok] ** 2).mean() - 0.6 * noise[ok].mean()), 1e-7)
        return float(np.sqrt(energy(is_, now_noise) / energy(was, ref.noise)))

    def _surface(self, ref: Reference, now: Picture, seen):
        """Pixels that look like this table's own cloth or wood, judged by the strip along its edge."""
        rim = self.patch.rim & seen
        if rim.sum() < 40:
            return np.zeros_like(seen)
        gain = np.exp(np.median(_log(now.color)[rim] - ref.log[rim], axis=0))
        self.light = gain
        cur = _features(now.color / gain, ref.floor)
        edge = ref.feat[rim]
        mid = np.median(edge, axis=0)
        spread = 1.48 * np.median(np.abs(edge - mid), axis=0)
        return (np.abs(cur - mid) < 4 * spread + [0.16, 0.05, 0.05]).all(-1)

    # ---- Learning ----

    def follow(self, verdict: Verdict, rate=0.08):
        """Blend the current view into a copy of the matched picture. Call only for a free, matching table."""
        if verdict.kind != "match" or verdict.closeness < 0.75 or verdict.view < 0.97:
            return
        now = self.picture()
        base = verdict.reference if verdict.reference < len(self.refs) else self._live_base
        if self.live is None or self._live_base != base:
            old, self._live_base = self.refs[base].picture, base
        else:
            old = self.live.picture
        # In the old picture's light, so a dim evening doesn't get mixed into a bright picture.
        color, _ = Reference(old).relight(now, now.seen & old.seen & self.patch.mask)
        fresh = Reference(Picture((old.color * (1 - rate) + color * rate).astype(np.float32), old.noise, old.seen))
        # Never drift further from the picture staff saved than a clear match.
        check = self.compare(self.refs[base], fresh.picture, 1.0)
        if check.kind == "match" and check.closeness > 0.7:
            self.live = fresh


def _rank(v: Verdict):
    return ({"match": 3, "cleared": 2}.get(v.kind, 1), -v.largest_cm2)
