"""The commands as a user runs them, on made-up video files. No webcam, no model."""

import json
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import cv2
import numpy as np
import pytest

import track
from housecount_vision import config as conf
from housecount_vision.calibrate import Sketch, suggest_zone
from synthetic.render import H, W, shoot
from synthetic.scenario import Scenario

ROOT = Path(__file__).resolve().parent.parent
FPS = 4


def write_video(path, frames):
    v = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), FPS, (W, H))
    assert v.isOpened()
    for f in frames:
        v.write(f)
    v.release()


@pytest.fixture(scope="module")
def shop(tmp_path_factory):
    """A config, a set picture and a short recorded visit with its person boxes."""
    d = tmp_path_factory.mktemp("shop")
    s = Scenario(431, "dev", 1)
    s.party("T1", 8, 80, 2)
    s.staff("T1", 45, 6)
    s.config().save(d / "r.json")
    raw = json.loads((d / "r.json").read_text())
    raw["cameras"][0]["source"] = str(d / "visit.mp4")
    (d / "r.json").write_text(json.dumps(raw))
    cv2.imwrite(str(d / "set.png"), shoot(s.room.static(), s.rng, noise=1))
    frames = []
    with (d / "boxes.jsonl").open("w") as f:
        for k in range(150 * FPS):
            img, boxes = s.frame(k / FPS)
            frames.append(img)
            f.write(json.dumps({"t": k / FPS, "boxes": [[round(float(v), 2) for v in b] for b in boxes]}) + "\n")
    write_video(d / "visit.mp4", frames)
    assert track.main(["set-reference", "--config", str(d / "r.json"), "--picture", str(d / "set.png"), "--detector", "none"]) == 0
    return d


def test_replay(shop, capsys):
    code = track.main(["replay", str(shop / "visit.mp4"), "--config", str(shop / "r.json"), "--detector", f"file:{shop / 'boxes.jsonl'}",
                       "--out", str(shop / "out.mp4"), "--events", str(shop / "events.jsonl"), "--state", str(shop / "state.json")])
    text = capsys.readouterr().out
    assert code == 0, text
    events = [json.loads(x) for x in (shop / "events.jsonl").read_text().splitlines()]
    assert [e["status"] for e in events if e["event"] == "state"] == ["waiting", "served", "dirty"], text
    assert [e["kind"] for e in events if e["event"] == "alert-raised"] == ["needs-cleaning"]
    assert json.loads((shop / "state.json").read_text())["tables"][0]["status"] == "dirty"
    v = cv2.VideoCapture(str(shop / "out.mp4"))
    assert int(v.get(cv2.CAP_PROP_FRAME_COUNT)) == 150 * FPS


def test_run_state_address_staff_command_and_ctrl_c(shop):
    """Live mode on a file standing in for a camera."""
    cfg = str(shop / "r.json")
    p = subprocess.Popen([sys.executable, "-u", "track.py", "run", "--config", cfg, "--detector", "none", "--port", "18787", "--fresh"], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        state, end = None, time.monotonic() + 40
        while time.monotonic() < end:
            time.sleep(0.5)
            try:
                state = json.load(urllib.request.urlopen("http://127.0.0.1:18787/state", timeout=2))
                if state.get("time", 0) > 3:
                    break
            except OSError:
                pass
        assert state and state["tables"][0]["status"] == "free"
        subprocess.run([sys.executable, "track.py", "mark-clean", "T1", "--config", cfg], cwd=ROOT, check=True, capture_output=True)
        time.sleep(3)
        p.send_signal(signal.SIGINT)
        out, _ = p.communicate(timeout=20)
    finally:
        if p.poll() is None:
            p.kill()
    assert p.returncode == 0 and "Stopped." in out and "Traceback" not in out, out
    assert "marked clean by staff" in out
    assert (shop / "r-data" / "last-state.json").exists()


def test_check_and_mistakes(shop, capsys, tmp_path):
    assert track.main(["check", "--config", str(shop / "r.json"), "--picture", str(shop / "set.png")]) == 0
    assert (shop / "r-data" / "check-main.png").exists()
    capsys.readouterr()
    for args, words in (
        (["run", "--config", str(tmp_path / "none.json")], "calibrate"),
        (["replay", "missing.mp4", "--config", str(shop / "r.json"), "--detector", "none"], "cannot open the video file"),
        (["replay", "x.mp4", "--config", str(shop / "r.json"), "--detector", "yolo"], "unknown detector"),
        (["mark-clean", "T9", "--config", str(shop / "r.json")], "no table T9"),
        (["set-reference", "T9", "--config", str(shop / "r.json")], "no table T9"),
        (["calibrate", "--config", str(tmp_path / "n.json"), "--source", "rtsp://a:hunter2@h/s"], "HOUSECOUNT_RTSP_MAIN"),
    ):
        assert track.main(args) == 1
        err = capsys.readouterr().err
        assert words in err and "hunter2" not in err


def test_set_reference_refuses_a_moved_camera(shop, tmp_path, capsys):
    img = cv2.imread(str(shop / "set.png"))
    cv2.imwrite(str(tmp_path / "moved.png"), cv2.warpAffine(img, np.float32([[1, 0, 120], [0, 1, 40]]), (W, H), borderMode=cv2.BORDER_REFLECT))
    assert track.main(["set-reference", "--config", str(shop / "r.json"), "--picture", str(tmp_path / "moved.png"), "--detector", "none"]) == 1
    assert "has moved" in capsys.readouterr().err


def test_drawing_tables(tmp_path):
    """Calibration without the window: the same clicks and keys."""
    s = Sketch(np.full((H, W, 3), (150, 70, 30), np.uint8))
    for p in [(300, 200), (400, 200), (999, 999)]:
        s.click(*p)
    s.key(8)  # take the last point back
    for p in [(420, 280), (290, 280)]:
        s.click(*p)
    assert s.key(13) is None and s.stage == "zone"
    s.draw()
    assert s.key(13) == "name"
    s.named("T1", 4)
    s.key(ord("u"))
    s.click(10, 10)
    s.key(13)
    s.key(ord("e"))
    for p in [(0, 0), (50, 0), (50, 200)]:
        s.click(*p)
    s.key(13)
    s.draw()
    assert s.key(ord("s")) == "save"
    cfg = conf.Config([], [], path=tmp_path / "r.json")
    s.apply(cfg, conf.Camera("main", 0))
    cfg.save(tmp_path / "r.json")
    got = conf.load(tmp_path / "r.json")
    assert got.tables[0].views[0].top == [[300, 200], [400, 200], [420, 280], [290, 280]]
    assert got.cameras[0].staff_colors == [[150, 70, 30]] and len(got.cameras[0].exits) == 1


def test_suggested_zone_surrounds_the_table():
    top = [(300, 200), (400, 200), (420, 280), (290, 280)]
    zone = np.float32(suggest_zone(top, (W, H)))
    assert all(cv2.pointPolygonTest(zone, (float(x), float(y)), True) > 25 for x, y in top)
