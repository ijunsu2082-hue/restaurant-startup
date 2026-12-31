"""The restaurant's setup file: cameras, tables, limits. Never contains a password."""

from __future__ import annotations

import json
import os
import re
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

import cv2
import numpy as np


class ConfigError(ValueError):
    pass


@dataclass
class Limits:
    waiter_alert_s: float = 300  # WAITER_ALERT_SECONDS on the website
    dirty_alert_s: float = 60  # DIRTY_ALERT_SECONDS on the website
    settle_s: float = 20  # somebody must stay this long, and still, to count as seated
    settle_unset_s: float = 45  # the same at a table that is not ready: there it is usually staff at work
    settle_unsure_s: float = 90  # without a uniform sample: first noticed at the table, sitting or standing unclear
    settle_standing_s: float = 240  # without a uniform sample: came to the table and never sat down
    leave_s: float = 45  # nobody seen for this long: the party has left
    leave_solo_s: float = 180  # one guest alone may just be at the toilet
    leave_exit_s: float = 8  # everybody was seen going out through a marked exit
    set_s: float = 6  # the table must match its set picture this long to be ready
    judge_s: float = 4  # how long a verdict must hold after guests leave
    unsure_s: float = 20  # then decide an unclear table top by how long the guests stayed
    staff_stay_s: float = 180  # a shorter "stay" at a table that wasn't set was probably staff laying it
    real_stay_s: float = 300  # a stay this long normally leaves something to clear
    visit_s: float = 4  # a waiter's visit is at least this long
    visit_max_s: float = 120  # and at most this; longer is a guest who joined
    staff_s: float = 2  # somebody in uniform at the table this long is a visit
    lost_feed_s: float = 5  # no picture for this long: no signal
    ready_alert_s: float = 600  # a "table is ready" note clears itself after this
    typical_stay_s: float = 3000  # only for freeIn, until real stays have been seen
    typical_clean_s: float = 240
    line_settle_s: float = 12  # standing in the door area this long is waiting, not walking through
    line_gone_s: float = 25  # nobody of a party seen in the line for this long: they left it
    guests_per_waiter: float = 14  # for the weekly report
    min_waiters: float = 2


@dataclass
class Camera:
    name: str
    source: str | int
    frame_size: tuple[int, int] | None = None  # the picture size the polygons were drawn on
    staff_colors: list = field(default_factory=list)  # uniform colours, [blue, green, red]
    exits: list = field(default_factory=list)  # polygons over the doors guests leave through
    lines: list = field(default_factory=list)  # polygons on the floor where people wait for a table
    figures: list = field(default_factory=list)  # boxes of statues, mannequins and posters the detector takes for people
    credentials_env: str | None = None  # defaults to SEATSYNC_RTSP_<NAME>

    @property
    def env_name(self) -> str:
        return self.credentials_env or "SEATSYNC_RTSP_" + re.sub(r"\W+", "_", self.name).upper()

    def address(self):
        """What to open. Adds "user:password" from the environment to an RTSP address."""
        src = self.source
        if isinstance(src, int) or str(src).isdigit():
            return int(src)
        secret = os.environ.get(self.env_name)
        if "://" in str(src) and secret:
            if "://" in secret:
                return secret
            user, _, password = secret.partition(":")
            u = urlsplit(src)
            return urlunsplit((u.scheme, f"{quote(user, safe='')}:{quote(password, safe='')}@{u.netloc}", u.path, u.query, u.fragment))
        return str(src)


@dataclass
class View:
    """One table as one camera sees it, in pixels of that camera's picture."""

    camera: str
    top: list
    zone: list


@dataclass
class TableConfig:
    id: str
    seats: int
    views: list[View]
    area_m2: float | None = None
    label: str | None = None


@dataclass
class Config:
    cameras: list[Camera]
    tables: list[TableConfig]
    limits: Limits = field(default_factory=Limits)
    path: Path | None = None

    @property
    def data_dir(self) -> Path:
        """Set pictures and run files, next to the config."""
        base = self.path or Path("restaurant.json")
        return base.parent / f"{base.stem}-data"

    def camera(self, name) -> Camera:
        return next(c for c in self.cameras if c.name == name)

    def tables_in(self, camera: str):
        return [(t, v) for t in self.tables for v in t.views if v.camera == camera]

    def save(self, path):
        raw = {"cameras": [asdict(c) for c in self.cameras], "tables": [asdict(t) for t in self.tables], "limits": asdict(self.limits)}
        for part in raw["cameras"] + raw["tables"]:
            for key in [k for k, v in part.items() if v is None or v == []]:
                del part[key]
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        write_atomic(path, json.dumps(raw, indent=2))


def line_over_tables(cfg: Config) -> list[str]:
    """Tables whose seats share floor with a door line on the same camera: a guest there could count as waiting."""
    out = []
    for c in cfg.cameras:
        for t, v in cfg.tables_in(c.name):
            zone = cv2.convexHull(np.float32(v.zone))
            if any(cv2.intersectConvexConvex(zone, cv2.convexHull(np.float32(a)))[0] > 0.02 * cv2.contourArea(zone) for a in c.lines):
                out.append(t.id)
    return sorted(set(out))


def write_atomic(path, text: str):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text)
    tmp.replace(path)


def _build(cls, raw, where):
    if not isinstance(raw, dict):
        raise ConfigError(f"{where} should be an object with named fields")
    known = {f.name for f in fields(cls)}
    extra = set(raw) - known
    if extra:
        raise ConfigError(f"{where}: unknown field {', '.join(sorted(extra))}. Known fields: {', '.join(sorted(known))}")
    try:
        return cls(**raw)
    except TypeError as e:
        raise ConfigError(f"{where}: {str(e).split('__init__() ')[-1]}") from None


def _polygon(points, where):
    ok = isinstance(points, list) and len(points) >= 3 and all(isinstance(p, (list, tuple)) and len(p) == 2 and all(isinstance(v, (int, float)) for v in p) for p in points)
    if not ok:
        raise ConfigError(f"{where} needs at least 3 points like [120, 340]")
    a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(points, points[1:] + points[:1])) / 2
    if abs(a) < 100:
        raise ConfigError(f"{where} is too small or its points are in a line")


def parse(raw: dict, path=None) -> Config:
    if not isinstance(raw, dict):
        raise ConfigError("the file should hold an object with cameras and tables")
    cameras = [_build(Camera, c, f"camera {n + 1}") for n, c in enumerate(raw.get("cameras") or [])]
    if not cameras:
        raise ConfigError("no cameras listed")
    names = [c.name for c in cameras]
    if len(set(names)) != len(names):
        raise ConfigError("two cameras have the same name")
    for c in cameras:
        if "://" in str(c.source) and "@" in urlsplit(str(c.source)).netloc:
            raise ConfigError(f"camera {c.name}: take the user name and password out of the address and put them in the environment variable {c.env_name} as user:password")
        for n, p in enumerate(c.exits):
            _polygon(p, f"camera {c.name}, exit {n + 1}")
        for n, p in enumerate(c.lines):
            _polygon(p, f"camera {c.name}, door line {n + 1}")
        for n, b in enumerate(c.figures):
            if not (isinstance(b, (list, tuple)) and len(b) == 4 and all(isinstance(v, (int, float)) for v in b) and b[0] < b[2] and b[1] < b[3]):
                raise ConfigError(f"camera {c.name}, figure {n + 1} should be a box like [x1, y1, x2, y2]")
    tables = []
    for n, t in enumerate(raw.get("tables") or []):
        where = f"table {t.get('id', n + 1) if isinstance(t, dict) else n + 1}"
        table = _build(TableConfig, t, where)
        table.views = [_build(View, v, f"{where}, view {k + 1}") for k, v in enumerate(table.views)]
        if not table.views:
            raise ConfigError(f"{where} is not seen by any camera")
        if not isinstance(table.seats, int) or table.seats < 1:
            raise ConfigError(f"{where}: seats should be a whole number of 1 or more")
        for v in table.views:
            if v.camera not in names:
                raise ConfigError(f"{where} names camera {v.camera!r}, which is not listed")
            _polygon(v.top, f"{where}, table top")
            _polygon(v.zone, f"{where}, seating zone")
        tables.append(table)
    if len({t.id for t in tables}) != len(tables):
        raise ConfigError("two tables have the same id")
    limits = _build(Limits, raw.get("limits") or {}, "limits")
    return Config(cameras, tables, limits, Path(path) if path else None)


def load(path) -> Config:
    try:
        raw = json.loads(Path(path).read_text())
    except FileNotFoundError:
        raise ConfigError(f"{path} not found. Make one with: python track.py calibrate --config {path} --source 0") from None
    except json.JSONDecodeError as e:
        raise ConfigError(f"{path} is not valid JSON: line {e.lineno}, {e.msg}") from None
    try:
        return parse(raw, path)
    except ConfigError as e:
        raise ConfigError(f"{path}: {e}") from None
