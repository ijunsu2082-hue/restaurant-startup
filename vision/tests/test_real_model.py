"""Runs the real person detector, when its package and weights are here. Set HOUSECOUNT_TEST_PICTURE to a photo with people to check that too."""

import os

import cv2
import numpy as np
import pytest

from housecount_vision import detector as det

pytest.importorskip("rfdetr")
if not (det.WEIGHTS_DIR / det.WEIGHTS["nano"][1]).exists():
    pytest.skip("weights not downloaded", allow_module_level=True)


def test_real_detector():
    d = det.make("rfdetr-nano")
    empty = d.detect(np.full((480, 640, 3), 120, np.uint8), 0.0)
    assert empty.shape == (0, 5)
    if picture := os.environ.get("HOUSECOUNT_TEST_PICTURE"):
        frame = cv2.imread(picture)
        found = d.detect(frame, 0.0)
        assert len(found) and found.dtype == np.float32
        assert (found[:, 2] > found[:, 0]).all() and found[:, 2].max() <= frame.shape[1] + 1 and (found[:, 4] >= 0.3).all()
