"""Statues and mannequins: a real detector is sure they are people, so they are remembered and ignored."""

import json

import cv2
import numpy as np
import pytest

import track
from housecount_vision import config as conf
from housecount_vision.pipeline import without_figures

STATUE = [100, 50, 160, 250]


def config(tmp_path, **camera):
    raw = {
        "cameras": [{"name": "main", "source": 0, "frame_size": [640, 480], **camera}],
        "tables": [{"id": "T1", "seats": 2, "views": [{"camera": "main", "top": [[200, 200], [300, 200], [300, 280], [200, 280]], "zone": [[90, 100], [400, 100], [400, 400], [90, 400]]}]}],
    }
    path = tmp_path / "r.json"
    path.write_text(json.dumps(raw))
    return path


def test_only_the_statue_is_dropped():
    boxes = np.float32([[102, 48, 161, 252, 0.84], [150, 60, 215, 255, 0.9], [100, 150, 160, 250, 0.7]])
    kept = without_figures(boxes, [STATUE])
    assert kept[:, 4].tolist() == pytest.approx([0.9, 0.7]), "people beside or in front of it still count"
    assert len(without_figures(boxes, [])) == 3 and len(without_figures(np.zeros((0, 5)), [STATUE])) == 0


def test_command_saves_boxes_in_config_size(tmp_path):
    path, picture, found = config(tmp_path), tmp_path / "room.png", tmp_path / "b.jsonl"
    cv2.imwrite(str(picture), np.zeros((240, 320, 3), np.uint8))  # half the size the tables were drawn on
    found.write_text('{"t": 0, "boxes": [[50, 25, 80, 125, 0.84]]}')
    assert track.main(["ignore-figures", "--config", str(path), "--picture", str(picture), "--detector", f"file:{found}"]) == 0
    assert conf.load(path).cameras[0].figures == [STATUE]


def test_bad_box_is_explained(tmp_path):
    with pytest.raises(conf.ConfigError, match="figure 1"):
        conf.load(config(tmp_path, figures=[[160, 50, 100, 250]]))
