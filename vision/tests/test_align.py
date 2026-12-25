import cv2
import numpy as np
import pytest

from housecount_vision.align import CameraCheck
from housecount_vision.geometry import apply
from synthetic.render import H, W, Light, Room, shoot


@pytest.fixture(params=[411, 412, 413])
def room(request):
    r = Room(request.param, "dev", 3)
    rng = np.random.default_rng(1)
    crowd = [dict(x=t.x + dx, y=t.y + 0.7, seated=dx < 0) for t in r.tables for dx in (-0.4, 0.4)]
    return r.static(), r.add_people(r.static(), crowd)[0], rng


def test_still_camera(room):
    empty, crowded, rng = room
    check = CameraCheck(shoot(empty, rng))
    for img, light in ((empty, Light(0.5, 0.8)), (crowded, Light()), (crowded, Light(0.45, 1, (0.15, 0)))):
        s = check.measure(shoot(img, rng, light))
        assert s.kind in ("ok", "unclear") and s.pixels < 3


def test_small_nudge_is_measured(room):
    empty, crowded, rng = room
    check = CameraCheck(shoot(empty, rng))
    s = check.measure(shoot(crowded, rng, Light(0.7, 0.3), shift=(9.0, -6.0), turn=0.4))
    assert s.kind == "ok" and s.matrix is not None
    R = cv2.getRotationMatrix2D((W / 2, H / 2), 0.4, 1.0)
    R[:, 2] += (9, -6)
    pts = np.array([(200, 200), (700, 250), (480, 400)], float)
    assert np.abs(apply(s.matrix, pts) - apply(R, pts)).max() < 2.0


def test_large_move_is_reported(room):
    empty, crowded, rng = room
    for shift, turn in (((90.0, 20.0), 0.0), ((-60.0, 45.0), 0.0), ((0.0, 0.0), 6.0)):
        check = CameraCheck(shoot(empty, rng))
        got = [check.update(shoot(crowded, rng, shift=shift, turn=turn)).kind for _ in range(12)]
        assert got[-1] == "moved"


def test_black_picture(room):
    check = CameraCheck(shoot(room[0], room[2]))
    assert check.measure(np.zeros((H, W, 3), np.uint8)).kind == "blank"
