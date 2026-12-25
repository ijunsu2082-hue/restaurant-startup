"""Reading cameras. The newest frame wins; old ones are thrown away rather than queued."""

from __future__ import annotations

import os
import platform
import threading
import time
from urllib.parse import urlsplit

import cv2

# Set before the first RTSP stream opens. UDP loses packets on busy restaurant wifi.
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")


class SourceError(RuntimeError):
    pass


def safe_name(address) -> str:
    """An address that can be printed: no user name, password or query."""
    if isinstance(address, int):
        return f"webcam {address}"
    if "://" in str(address):
        u = urlsplit(str(address))
        return f"{u.scheme}://{u.hostname}{f':{u.port}' if u.port else ''}{u.path}"
    return str(address)


def open_capture(address, timeout_ms=8000):
    # OpenCV's own messages can contain the whole address, password included.
    cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_SILENT)
    if isinstance(address, int):
        return cv2.VideoCapture(address)
    if "://" in str(address):
        return cv2.VideoCapture(address, cv2.CAP_FFMPEG, [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms, cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms])
    return cv2.VideoCapture(str(address), cv2.CAP_FFMPEG)


def help_text(address) -> str:
    if isinstance(address, int):
        text = f"cannot open webcam {address}."
        if platform.system() == "Darwin":
            text += (" On a Mac, allow the camera for the app you run this from (Terminal, iTerm or your editor) in"
                     " System Settings > Privacy & Security > Camera, then quit and reopen that app.")
        return text + " Also check that no other program is using it, or try another number."
    if "://" in str(address):
        return f"cannot open {safe_name(address)}. Check the address, the network, and the user name and password in the environment variable."
    return f"cannot open the video file {address}."


def grab(address, frames=1, tries=60):
    """A few frames in a row, for calibration and set pictures."""
    cap = open_capture(address)
    try:
        if not cap.isOpened():
            raise SourceError(help_text(address))
        if isinstance(address, int):  # webcams start dark
            for _ in range(15):
                cap.read()
        got = []
        for _ in range(tries + frames):
            ok, frame = cap.read()
            if ok:
                got.append(frame)
            if len(got) == frames:
                return got
        if got:
            return got
        raise SourceError(help_text(address) + " It opened but sent no picture.")
    finally:
        cap.release()


class LiveReader(threading.Thread):
    """Keeps only the newest frame. Reconnects by itself, waiting longer after each failure."""

    def __init__(self, address, opener=open_capture, clock=time.monotonic, first_wait=1.0, max_wait=30.0):
        super().__init__(daemon=True)
        self.address, self.opener, self.clock = address, opener, clock
        self.first_wait, self.max_wait = first_wait, max_wait
        self._lock = threading.Lock()
        self._frame, self._at, self._count = None, None, 0
        self._stop_now = threading.Event()
        self.connected = False
        self.ever_opened = False
        self.failures = 0
        self.started = clock()

    def run(self):
        wait = self.first_wait
        while not self._stop_now.is_set():
            cap = None
            try:
                cap = self.opener(self.address)
                if cap.isOpened():
                    self.ever_opened = True
                    # A recorded file standing in for a camera plays at its own speed.
                    pause = 1 / (cap.get(cv2.CAP_PROP_FPS) or 25) if isinstance(self.address, str) and "://" not in self.address else 0
                    while not self._stop_now.is_set():
                        ok, frame = cap.read()
                        if not ok:
                            break
                        self.connected = True
                        wait = self.first_wait
                        with self._lock:
                            self._frame, self._at, self._count = frame, self.clock(), self._count + 1
                        if pause:
                            self._stop_now.wait(pause)
            except Exception:  # whatever the driver throws, it is a lost connection: this thread must live on
                pass
            finally:
                self.connected = False
                if cap is not None:
                    cap.release()
            self.failures += 1
            self._stop_now.wait(wait)
            wait = min(wait * 2, self.max_wait)

    def latest(self):
        """(frame, time it arrived, frame number), or (None, None, 0) before the first."""
        with self._lock:
            return self._frame, self._at, self._count

    def silent_for(self) -> float:
        return self.clock() - (self._at if self._at is not None else self.started)

    def stop(self):
        self._stop_now.set()
        self.join(timeout=3)
