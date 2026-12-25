"""Finding people. The rest of the program only needs boxes, so the model can be swapped.

The model is asked for one class, person. Nothing here looks at faces or tells people apart.
"""

from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path
from typing import Protocol

import cv2
import numpy as np


class DetectorError(RuntimeError):
    pass


class PersonDetector(Protocol):
    def detect(self, frame: np.ndarray, t: float) -> np.ndarray:
        """frame is BGR. Returns rows of x1, y1, x2, y2, score."""


# From rfdetr 1.14.0, src/rfdetr/assets/model_weights.py. All three are Apache-2.0.
WEIGHTS = {
    "nano": ("RFDETRNano", "rf-detr-nano.pth", "https://repo.roboflow.com/rfdetr/nano_coco/checkpoint_best_regular.pth", "fb6504cce7fbdc783f7a46991f07639f", 366_287_238),
    "small": ("RFDETRSmall", "rf-detr-small.pth", "https://repo.roboflow.com/rfdetr/small_coco/checkpoint_best_regular.pth", "fb37061c1af7bace359c91b723a8d5c1", 386_045_550),
}
WEIGHTS_DIR = Path(__file__).resolve().parent.parent / "weights"


class RFDETRDetector:
    """RF-DETR by Roboflow, Apache-2.0 code and weights for the sizes listed above."""

    def __init__(self, size="nano", threshold=0.3, device=None, weights_dir=WEIGHTS_DIR):
        class_name, filename, *_ = WEIGHTS[size]
        path = Path(weights_dir) / filename
        # The library downloads missing weights by itself; here that only happens on request.
        if not path.exists():
            raise DetectorError(f"the person detector's weights are missing ({path}).\nFetch them with: python track.py get-weights --size {size}")
        try:
            import rfdetr
        except ImportError:
            raise DetectorError("the person detector is not installed.\nInstall it with: pip install -r requirements-detector.txt") from None
        options = {"pretrain_weights": str(path)}
        if device:
            options["device"] = device
        # The library's inference copy gave the same boxes as the plain model on real pictures, a third faster on an M1.
        self.model = getattr(rfdetr, class_name)(**options).inference(compile=False)
        self.threshold = threshold

    def detect(self, frame, t):
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        found = self.model.predict(rgb, threshold=self.threshold, include_source_image=False)
        if not len(found.xyxy):
            return np.zeros((0, 5), np.float32)
        people = np.asarray(found.data["class_name"]) == "person"
        return np.c_[found.xyxy, found.confidence][people].astype(np.float32)


class FileDetector:
    """Boxes from a JSON-lines file, one line per frame: {"t": 1.25, "boxes": [[x1, y1, x2, y2, score], ...]}."""

    def __init__(self, path):
        self.rows = []
        try:
            for n, line in enumerate(Path(path).read_text().splitlines(), 1):
                if line.strip():
                    row = json.loads(line)
                    self.rows.append((float(row["t"]), np.array(row["boxes"], np.float32).reshape(-1, 5)))
        except FileNotFoundError:
            raise DetectorError(f"{path} not found") from None
        except (ValueError, KeyError, TypeError) as e:
            raise DetectorError(f"{path}, line {n}: expected t and boxes ({e})") from None
        self.times = np.array([r[0] for r in self.rows])

    def detect(self, frame, t):
        if not len(self.rows):
            return np.zeros((0, 5), np.float32)
        k = int(np.abs(self.times - t).argmin())
        return self.rows[k][1] if abs(self.times[k] - t) < 1 else np.zeros((0, 5), np.float32)


class NoDetector:
    """Sees nobody. For timing the rest of the program."""

    def detect(self, frame, t):
        return np.zeros((0, 5), np.float32)


def make(spec: str, threshold=0.3, device=None) -> PersonDetector:
    if spec == "none":
        return NoDetector()
    if spec.startswith("file:"):
        return FileDetector(spec[5:])
    size = spec.removeprefix("rfdetr-")
    if size in WEIGHTS:
        return RFDETRDetector(size, threshold, device)
    raise DetectorError(f"unknown detector {spec!r}. Use rfdetr-nano, rfdetr-small, file:boxes.jsonl or none")


def fetch_weights(size: str, weights_dir=WEIGHTS_DIR, opener=urllib.request.urlopen) -> Path:
    """Only ever called by the get-weights command."""
    _, filename, url, md5, _ = WEIGHTS[size]
    target = Path(weights_dir) / filename
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_suffix(".part")
    digest = hashlib.md5()
    with opener(url) as r, part.open("wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
            digest.update(chunk)
    if digest.hexdigest() != md5:
        part.unlink()
        raise DetectorError("the download does not match the published checksum, so it was deleted. Try again.")
    part.replace(target)
    return target
