"""Set pictures on disk: small cut-outs of table tops, never whole footage of guests."""

from __future__ import annotations

import json
import time
from pathlib import Path

import cv2
import numpy as np

from .config import Config, write_atomic
from .look import Picture, Reference, TableLook

MAX_REFS = 8


def _dir(cfg: Config, camera, table) -> Path:
    return cfg.data_dir / "set-pictures" / camera / table


def save_reference(cfg: Config, camera: str, table: str, picture: Picture, kind="set", replace=False) -> Path:
    d = _dir(cfg, camera, table)
    d.mkdir(parents=True, exist_ok=True)
    if replace:
        for f in d.glob(f"{kind}-*"):
            f.unlink()
    have = sorted(d.glob("*.npz"))
    if len(have) >= MAX_REFS:
        raise ValueError(f"table {table} already has {MAX_REFS} pictures. Add --replace to start again")
    stem = f"{kind}-{int(time.time() * 1000)}"
    np.savez_compressed(d / f"{stem}.npz", color=picture.color.astype(np.float16), noise=picture.noise.astype(np.float16), seen=picture.seen)
    cv2.imwrite(str(d / f"{stem}.png"), np.clip(picture.color, 0, 255).astype(np.uint8))  # for people to look at
    return d / f"{stem}.png"


def load_references(cfg: Config, camera: str, table: str, look: TableLook) -> list[Reference]:
    refs = []
    for f in sorted(_dir(cfg, camera, table).glob("*.npz")):
        with np.load(f) as z:
            pic = Picture(z["color"].astype(np.float32), z["noise"].astype(np.float32), z["seen"])
        if pic.color.shape[:2] == look.patch.mask.shape:  # drawn again since: the old picture no longer fits
            refs.append(Reference(pic, f.stem.split("-")[0]))
    return refs


def save_scene(cfg: Config, camera: str, frame):
    """The room at calibration, blurred: enough to notice a moved camera, not to recognise anybody."""
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    small = cv2.resize(frame, (480, round(480 * frame.shape[0] / frame.shape[1])), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(cfg.data_dir / f"scene-{camera}.png"), cv2.cvtColor(small, cv2.COLOR_BGR2GRAY))


def load_scene(cfg: Config, camera: str, size):
    path = cfg.data_dir / f"scene-{camera}.png"
    img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE) if path.exists() else None
    return None if img is None else cv2.resize(img, size, interpolation=cv2.INTER_LINEAR)


# ---- Commands from other terminals to the running tracker ----

def send_command(cfg: Config, action: str, table: str):
    d = cfg.data_dir / "commands"
    d.mkdir(parents=True, exist_ok=True)
    write_atomic(d / f"{time.time_ns()}.json", json.dumps({"action": action, "table": table, "at": time.time()}))


def take_commands(cfg: Config, max_age=60):
    out = []
    for f in sorted((cfg.data_dir / "commands").glob("*.json")):
        try:
            c = json.loads(f.read_text())
            if time.time() - c["at"] <= max_age:
                out.append((c["action"], c["table"]))
        except (ValueError, KeyError):
            pass
        f.unlink(missing_ok=True)
    return out


def save_run(cfg: Config, machines: dict, now: float):
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    write_atomic(cfg.data_dir / "last-state.json", json.dumps({"at": time.time(), "tables": {k: m.snapshot(now) for k, m in machines.items()}}))


def load_run(cfg: Config, machines: dict, now: float, max_age=1800) -> bool:
    try:
        raw = json.loads((cfg.data_dir / "last-state.json").read_text())
        passed = time.time() - raw["at"]
        if not 0 <= passed <= max_age:
            return False
        for k, data in raw["tables"].items():
            if k in machines:
                machines[k].restore(data, now, passed)
        return True
    except (OSError, ValueError, KeyError, TypeError):
        return False
