import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from housecount_vision import sources

ROOT = Path(__file__).resolve().parent.parent


class FakeCamera:
    """Gives `good` frames, then fails."""

    def __init__(self, good, opens=True):
        self.good, self.opens = good, opens

    def isOpened(self):
        return self.opens

    def read(self):
        time.sleep(0.001)
        self.good -= 1
        return (self.good >= 0), np.zeros((4, 4, 3), np.uint8)

    def get(self, _):
        return 0

    def release(self):
        pass


def test_reconnects_and_waits_longer_each_time():
    plan = [FakeCamera(3), FakeCamera(0, opens=False), FakeCamera(0, opens=False), FakeCamera(10**9)]
    at = []

    def opener(_):
        at.append(time.monotonic())
        return plan.pop(0)

    r = sources.LiveReader(0, opener, first_wait=0.05, max_wait=0.1)
    r.start()
    end = time.monotonic() + 5
    while len(at) < 4 and time.monotonic() < end:
        time.sleep(0.01)
    time.sleep(0.1)
    frame, _, count = r.latest()
    assert len(at) == 4 and count > 3 and frame is not None and r.silent_for() < 1
    waits = np.diff(at)
    assert waits[0] >= 0.05 and waits[1] >= 0.09 and waits[2] >= 0.09
    r.stop()
    assert not r.is_alive()


def test_names_never_show_a_password():
    a = "rtsp://admin:hunter2@10.0.0.5:554/s?token=abc"
    assert sources.safe_name(a) == "rtsp://10.0.0.5:554/s"
    assert "hunter2" not in sources.help_text(a)
    assert "Privacy & Security" in sources.help_text(0) or sys.platform != "darwin"


def test_a_failing_stream_prints_no_password(tmp_path):
    """The whole program, against an address where nothing answers."""
    cfg = tmp_path / "r.json"
    cfg.write_text('{"cameras": [{"name": "bar", "source": "rtsp://127.0.0.1:9/s"}], "tables": [{"id": "T1", "seats": 2, "views":'
                   ' [{"camera": "bar", "top": [[0,0],[99,0],[99,99]], "zone": [[0,0],[99,0],[99,99]]}]}]}')
    out = subprocess.run([sys.executable, "track.py", "set-reference", "--config", str(cfg), "--detector", "none"], cwd=ROOT, capture_output=True, text=True,
                         timeout=60, env={"HOUSECOUNT_RTSP_BAR": "admin:hunter2", "PATH": "/usr/bin:/bin"})
    assert out.returncode == 1 and "cannot open rtsp://127.0.0.1:9/s" in out.stderr
    assert "hunter2" not in out.stdout + out.stderr
