#!/usr/bin/env python3
"""SeatSync camera tracker. See README.md, or run: python track.py --help"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
from datetime import date, datetime
from pathlib import Path

import cv2
import numpy as np

from seatsync_vision import config as conf
from seatsync_vision import detector as det
from seatsync_vision import fieldtest, phones, sources, store
from seatsync_vision import report as rep
from seatsync_vision.align import CameraCheck
from seatsync_vision.calibrate import run_window
from seatsync_vision.look import Picture, TablePatch
from seatsync_vision.output import Console, EventLog, annotate, table_lines
from seatsync_vision.pipeline import Restaurant, scaled
from seatsync_vision.web import StateServer, share_key, wifi_address


class Stop(Exception):
    """A problem to explain to the user, without a traceback."""


def read_still(path, frames=5):
    """Frames from a picture or the start of a video."""
    img = cv2.imread(str(path))
    return [img] if img is not None else sources.grab(str(path), frames)


# ---- Setting up ----

def cmd_calibrate(a):
    path = Path(a.config)
    cfg = conf.load(path) if path.exists() else conf.Config([], [], path=path)
    camera = next((c for c in cfg.cameras if c.name == a.camera), None)
    if camera is None:
        if a.source is None:
            raise Stop(f"camera {a.camera} is new: add --source with a webcam number, a video file or an rtsp:// address")
        camera = conf.Camera(a.camera, int(a.source) if a.source.isdigit() else a.source)
        conf.parse({"cameras": [{"name": camera.name, "source": camera.source}]})  # refuses a password in the address
    elif a.source is not None:
        camera.source = int(a.source) if a.source.isdigit() else a.source
    frame = read_still(a.picture)[0] if a.picture else sources.grab(camera.address())[0]
    sketch = run_window(frame, [t.id for t in cfg.tables])
    if sketch is None:
        print("Nothing saved.")
        return
    sketch.apply(cfg, camera)
    cfg.save(path)
    store.save_scene(cfg, camera.name, frame)
    if over := conf.line_over_tables(cfg):
        print(f"Note: the line at the door covers seats of {', '.join(over)}. Guests there could count as waiting. Better draw it clear of them.")
    print(f"Saved {path}: {len(sketch.tables)} tables on camera {camera.name}.")
    print(f"Next, with the tables set for service and nobody in the way:\n  python track.py set-reference --config {path}")


def cmd_check(a):
    cfg = conf.load(a.config)
    print(f"{a.config} is fine: {len(cfg.cameras)} cameras, {len(cfg.tables)} tables.")
    for c in cfg.cameras:
        frame = read_still(a.picture)[0] if a.picture else sources.grab(c.address())[0]
        for t, v in cfg.tables_in(c.name):
            for poly, color, width in ((v.zone, (170, 170, 170), 1), (v.top, (80, 170, 60), 2)):
                cv2.polylines(frame, [np.int32(scaled(poly, c, frame.shape))], True, color, width, cv2.LINE_AA)
            cv2.putText(frame, t.id, tuple(np.int32(scaled(v.top, c, frame.shape).mean(0))), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
        out = cfg.data_dir / f"check-{c.name}.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(out), frame)
        print(f"Camera {c.name}: look at {out}")


def cmd_set_reference(a):
    cfg = conf.load(a.config)
    known = {t.id for t in cfg.tables}
    for name in a.tables:
        if name not in known:
            raise Stop(f"there is no table {name}. Tables: {', '.join(sorted(known))}")
    try:
        finder = det.make(a.detector, device=a.device)
    except det.DetectorError as e:
        print(f"Note: cannot check for people in the picture ({str(e).splitlines()[0]}). Make sure nobody is in the way.")
        finder = det.NoDetector()
    for c in cfg.cameras:
        if a.camera and c.name != a.camera:
            continue
        tables = [(t, v) for t, v in cfg.tables_in(c.name) if not a.tables or t.id in a.tables]
        if not tables:
            continue
        frames = read_still(a.picture, 8) if a.picture else sources.grab(c.address(), 8)
        shape = frames[0].shape
        scene = store.load_scene(cfg, c.name, (shape[1], shape[0]))
        shift = None
        if scene is None:
            store.save_scene(cfg, c.name, frames[0])
        else:
            found = CameraCheck(scene).measure(frames[0])
            if found.kind == "moved":
                raise Stop(f"camera {c.name} has moved since calibration. Run calibrate again first.")
            shift = found.matrix
        boxes = finder.detect(frames[0], 0.0)
        for t, v in tables:
            patch = TablePatch(scaled(v.top, c, shape), t.seats, t.area_m2)
            seen = patch.visible(boxes, shift)
            if seen.sum() < 0.98 * patch.mask.sum():
                print(f"{t.id}: somebody is in the way, skipped")
                continue
            pic = Picture.average([patch.cut(f, shift) for f in frames], [patch.mask] * len(frames))
            print(f"{t.id}: saved {store.save_reference(cfg, c.name, t.id, pic, 'cleared' if a.cleared else 'set', a.replace)}")


def cmd_ignore_figures(a):
    cfg = conf.load(a.config)
    finder = det.make(a.detector, a.threshold, a.device)
    for c in cfg.cameras:
        if a.camera and c.name != a.camera:
            continue
        frame = read_still(a.picture)[0] if a.picture else sources.grab(c.address())[0]
        w, h = c.frame_size or (frame.shape[1], frame.shape[0])
        size = [w / frame.shape[1], h / frame.shape[0]] * 2
        c.figures = [[round(float(v)) for v in b[:4] * size] for b in finder.detect(frame, 0.0)]
        print(f"Camera {c.name}: {len(c.figures)} figures to ignore {c.figures or ''}")
    cfg.save(a.config)
    print("If a real person was in the picture, run this again with the room empty.")


def cmd_get_weights(a):
    _, name, url, _, size = det.WEIGHTS[a.size]
    print(f"{name}\n  from    {url}\n  size    {size / 1e6:.0f} MB\n  licence Apache-2.0 (Roboflow RF-DETR)\n  into    {det.WEIGHTS_DIR}")
    if (det.WEIGHTS_DIR / name).exists():
        print("Already there.")
        return
    if not a.yes and input("Download it? [y/N] ").strip().lower() != "y":
        print("Nothing downloaded.")
        return
    print(f"Saved {det.fetch_weights(a.size)}")


def cmd_staff(action):
    def run(a):
        cfg = conf.load(a.config)
        if a.table not in {t.id for t in cfg.tables}:
            raise Stop(f"there is no table {a.table}. Tables: {', '.join(t.id for t in cfg.tables)}")
        store.send_command(cfg, action, a.table)
        print(f"Sent to the running tracker: {action} {a.table}. It is ignored if none picks it up within a minute.")
    return run


# ---- Running ----

def obey(r: Restaurant, cfg, commands) -> tuple[list, list[str]]:
    """Carry out staff commands. Returns events and messages."""
    events, notes = [], []
    for action, table in commands:
        if table not in r.machines:
            continue
        m = r.machines[table]
        if m.last_guest is not None and r.time - m.last_guest < 5 and m.status in ("waiting", "served"):
            notes.append(f"{table}: guests are still sitting there, ignored")
        elif action == "mark-clean":
            events += r.mark_clean(table)
            notes.append(f"{table}: marked clean by staff")
        elif action == "save-look":
            saved = False
            for name, w in r.watchers.items():
                look = w.looks.get(table)
                pic = look.picture() if look else None
                if pic is None or r.machines[table].health != "ok" or (pic.seen & look.patch.mask).sum() < 0.95 * look.patch.mask.sum():
                    continue
                try:
                    store.save_reference(cfg, name, table, pic)
                except ValueError as e:
                    notes.append(str(e))
                    continue
                w.reload_references(table)
                saved = True
            if saved:
                events += r.mark_clean(table)
            notes.append(f"{table}: saved as a set look" if saved else f"{table}: not saved, no camera has a clear view of it")
    return events, notes


class Session:
    """Everything around the tracking itself: dashboard, event file, console, phones and staff commands."""

    def __init__(self, a, cfg, r: Restaurant, practice=False, speed=1.0):
        self.a, self.cfg, self.r, self.practice, self.speed = a, cfg, r, practice, speed
        self.events = cfg.data_dir / "events"
        self.phones = self.server = None
        self.cameras: dict[str, bool] = {}
        if a.port:
            truth = fieldtest.TruthLog(self.events / "truth")
            try:
                self.server = StateServer(a.port, share_key(cfg.data_dir) if a.share else None, {t.id for t in cfg.tables}, self.report,
                                          lambda table: store.send_command(cfg, "mark-clean", table), truth.write)
            except OSError:
                raise Stop(f"port {a.port} is taken. Choose another with --port, or --port 0 for none.") from None
            print(f"Dashboard: http://127.0.0.1:{self.server.port}/")
            if a.share:
                host = wifi_address()
                print(f"On phones and tablets on the same wifi: http://{host}:{self.server.port}/#key={self.server.key}" if host else "This computer is not on a network, so the dashboard can't be shared.")
        settings = None if practice else phones.load(cfg)
        if settings:
            self.phones = phones.PhoneAlerts(settings)
            print("Phone alerts are on.")
        self.log = EventLog(getattr(a, "events", None) or self.events / f"{datetime.now():%Y-%m-%d}.jsonl")
        self.console = Console()
        self.next_beat, self.next_save = 0.0, 0.0
        store.take_commands(cfg)  # drop old ones

    def report(self, weeks):
        return rep.weekly(rep.read_events(self.events), self.cfg.limits, weeks=weeks)

    def _note(self, event, t):
        self.log.write([{"event": event, "t": round(t, 2), "tables": {k: m.status for k, m in self.r.machines.items()}}])

    def step(self, frames, t):
        """One look at everything. frames: camera name to picture, or None when it sends nothing."""
        r = self.r
        events = r.step(frames, t)
        more, notes = obey(r, self.cfg, store.take_commands(self.cfg))
        events += more
        if t >= self.next_beat:
            self._note("watching" if self.next_beat else "start", t)
            self.next_beat = t + rep.HEARTBEAT_S
        self.log.write(events)
        self.console.events(events)
        if self.phones:
            self.phones.events(events)
        for n in notes:
            print(n)
        if self.server:
            n = datetime.now()
            state = r.state(n.hour * 3600 + n.minute * 60 + n.second)
            state["speed"] = self.speed
            state["app"] = {"practice": self.practice, "door": any(c.lines for c in self.cfg.cameras), "phoneProblem": self.phones.problem if self.phones else None}
            self.server.publish(state)
        self.console.show(r)
        if t >= self.next_save:
            self.next_save = t + 5
            store.save_run(self.cfg, r.machines, t)
        if self.a.window:
            for name, frame in frames.items():
                if frame is not None:
                    cv2.imshow(f"SeatSync {name}", annotate(frame, r, name))
            return cv2.waitKey(1) & 0xFF not in (ord("q"), 27)
        return True

    def close(self):
        store.save_run(self.cfg, self.r.machines, self.r.time)
        self._note("stop", self.r.time)
        self.log.close()
        if self.phones:
            self.phones.close()
        if self.server:
            self.server.close()
        if self.a.window:
            cv2.destroyAllWindows()


def cmd_run(a):
    cfg = conf.load(a.config)
    if not cfg.tables:
        raise Stop(f"{a.config} has no tables yet. Run calibrate first.")
    model = det.make(a.detector, a.threshold, a.device)
    r = Restaurant(cfg, {c.name: model for c in cfg.cameras})
    for t in cfg.tables:
        if not has_set_picture(cfg, t):
            print(f"Note: {t.id} has no set picture yet, so it can't be checked after guests leave. Use set-reference or save-look.")
    if not a.fresh and store.load_run(cfg, r.machines, 0.0):
        print("Picked up where the last run stopped.")
    readers = {n: sources.LiveReader(cfg.camera(n).address()) for n in r.watchers}
    session = Session(a, cfg, r)
    for reader in readers.values():
        reader.start()
    start, told = time.monotonic(), set()
    try:
        while True:
            began = time.monotonic()
            t = began - start
            frames = {}
            for name, reader in readers.items():
                frame, _, _ = reader.latest()
                silent = reader.silent_for()
                frames[name] = frame if silent < cfg.limits.lost_feed_s else None
                if not reader.ever_opened and reader.failures and name not in told:
                    told.add(name)
                    print(f"Camera {name}: {sources.help_text(reader.address)} Still trying.", file=sys.stderr)
            if t < cfg.limits.lost_feed_s and any(readers[n].latest()[0] is None for n in readers):
                time.sleep(0.1)  # give cameras a moment before calling them lost
                continue
            if not session.step(frames, t):
                break
            time.sleep(max(0.0, 1 / a.fps - (time.monotonic() - began)))
    except KeyboardInterrupt:
        pass
    finally:
        for reader in readers.values():
            reader.stop()
        session.close()
    print("\nStopped.")


def cmd_practice(a):
    from synthetic.practice import Practice, made_up_week
    from synthetic.scenario import Boxes, prepare

    print("A drawn restaurant, tracked by the real program. No camera and no person detector are used.")
    with tempfile.TemporaryDirectory(prefix="seatsync-practice-") as folder:
        room = Practice(minutes=max(a.minutes, 1))
        cfg, boxes = room.config(), Boxes()
        cfg.path = Path(folder) / "practice.json"
        cfg.save(cfg.path)
        made_up_week(cfg.data_dir / "events")
        r = Restaurant(cfg, {"main": boxes})
        prepare(r, room)
        session = Session(a, cfg, r, practice=True, speed=a.speed)
        start = time.monotonic()
        try:
            while (t := (time.monotonic() - start) * a.speed) < a.minutes * 60:
                began = time.monotonic()
                frame, boxes.now = room.frame(t)
                if not session.step({"main": frame}, t):
                    break
                time.sleep(max(0.0, 0.4 / a.speed - (time.monotonic() - began)))
        except KeyboardInterrupt:
            pass
        finally:
            session.close()
    print("\nStopped.")


# ---- Phones, report and field test ----

def cmd_phones(a):
    cfg = conf.load(a.config)
    if a.off:
        print("Phone alerts are off." if phones.turn_off(cfg) else "Phone alerts were already off.")
        return
    if a.on:
        got = phones.turn_on(cfg, a.server, a.kinds)
        print(f"Phone alerts are on. On each phone:\n  1. Install the free app called ntfy.\n  2. Tap +, and subscribe to this topic:  {got['topic']}")
        if got["server"] != phones.SERVER:
            print(f"     with this server:  {got['server']}")
        print("  3. Then try it:  python track.py phones --test\nWhoever knows the topic can read the alerts, so only give it to staff.")
        print(f"Alerts sent: {', '.join(got['kinds'])}. They pass through {got['server']}. Restart `run` if it is running.")
        return
    got = phones.load(cfg)
    if not got:
        raise Stop("phone alerts are off. Turn them on with: python track.py phones --on")
    if a.test:
        try:
            phones.send(got, "Test alert", "If you can read this, phone alerts work.")
        except OSError as e:
            raise Stop(f"the test alert was not sent: {e}") from None
        print("Test alert sent. It should be on the phones within a few seconds.")
        return
    print(f"Phone alerts are on.\n  topic   {got['topic']}\n  server  {got['server']}\n  alerts  {', '.join(got['kinds'])}")


def cmd_report(a):
    cfg = conf.load(a.config)
    try:
        until = date.fromisoformat(a.until) if a.until else None
    except ValueError:
        raise Stop("--until should be a date like 2027-01-31") from None
    got = rep.weekly(rep.read_events(a.events or cfg.data_dir / "events"), cfg.limits, until, a.weeks)
    if a.json:
        Path(a.json).write_text(json.dumps(got, indent=2))
        print(f"Saved {a.json}")
    print(rep.text(got))


def cmd_score(a):
    cfg = conf.load(a.config)
    got, words = fieldtest.report(a.events or cfg.data_dir / "events")
    if a.json and got:
        Path(a.json).write_text(json.dumps(got, indent=2))
    print(words)


def has_set_picture(cfg, t) -> bool:
    return any(any((cfg.data_dir / "set-pictures" / v.camera / t.id).glob("set-*.npz")) for v in t.views)


def cmd_ready(a):
    """Everything that can go wrong on the day, looked at beforehand."""
    cfg = conf.load(a.config)
    bad = 0

    def line(ok, what, fix=""):
        nonlocal bad
        bad += ok is False
        print(f"  {'ok  ' if ok else 'note' if ok is None else 'FIX '}  {what}" + (f"\n        {fix}" if fix and not ok else ""))

    print(f"{a.config}: {len(cfg.cameras)} cameras, {len(cfg.tables)} tables")
    line(bool(cfg.tables), "tables are drawn", "python track.py calibrate")
    missing = [t.id for t in cfg.tables if not has_set_picture(cfg, t)]
    line(not missing, "every table has a set picture" if not missing else f"no set picture yet: {', '.join(missing)}", "python track.py set-reference")
    finder = None
    try:
        finder = det.make(a.detector, device=a.device)
        line(True, "the person detector loads")
    except det.DetectorError as e:
        line(False, "the person detector does not load", str(e).replace("\n", " "))
    spent = 0.0
    for c in cfg.cameras:
        began = time.monotonic()
        try:
            frames = sources.grab(c.address(), 20)
        except sources.SourceError as e:
            line(False, f"camera {c.name} sends no picture", str(e))
            continue
        h, w = frames[-1].shape[:2]
        line(True, f"camera {c.name} sends {w} x {h}, first pictures after {time.monotonic() - began:.1f} s")
        light = float(cv2.cvtColor(frames[-1], cv2.COLOR_BGR2GRAY).mean())
        line(True if 35 <= light <= 225 else None, f"camera {c.name} brightness {light:.0f} of 255", "Very dark or very bright pictures make people and tables hard to see.")
        scene = store.load_scene(cfg, c.name, (w, h))
        found = CameraCheck(scene).measure(frames[-1]) if scene is not None else None
        line(None if found is None or found.kind == "unclear" else found.kind == "ok", f"camera {c.name} " + ("has not been compared with its calibration" if found is None else "has moved since calibration" if found.kind == "moved" else "gives a blank picture" if found.kind == "blank" else "is hard to compare with its calibration right now" if found.kind == "unclear" else "points where it did at calibration"), "python track.py calibrate")
        tops = [np.linalg.norm(np.ptp(np.float32(scaled(v.top, c, frames[-1].shape)), axis=0)) for _, v in cfg.tables_in(c.name)]
        if tops:
            line(True if min(tops) >= 60 else None, f"camera {c.name}: smallest table top is {min(tops):.0f} pixels across", "Under about 60 pixels, plates are hard to make out. Use a closer camera or a larger stream.")
        line(True if c.staff_colors else None, f"camera {c.name} " + ("knows the uniform" if c.staff_colors else "has no uniform colour"), "Without one, waiters are told from guests by behaviour only. Press U in calibrate.")
        if finder:
            finder.detect(frames[-1], 0.0)
            began = time.monotonic()
            for f in frames[-4:]:
                people = finder.detect(f, 0.0)
            spent += (time.monotonic() - began) / 4
            line(True, f"camera {c.name}: {len(people)} people in view now. Check that this is right")
    if spent:
        line(True if 1 / spent >= 5 else None if 1 / spent >= 2 else False, f"this computer manages {1 / spent:.1f} looks a second for all cameras, 4 are wanted", "Use fewer cameras on this computer, or one with a graphics processor.")
    line(True if any(c.lines for c in cfg.cameras) else None, "the line at the door is " + ("drawn" if any(c.lines for c in cfg.cameras) else "not drawn"), "Press L in calibrate if a camera sees it.")
    if over := conf.line_over_tables(cfg):
        line(None, f"the line at the door covers seats of {', '.join(over)}", "Guests there could count as waiting. Draw it clear of them.")
    line(True if phones.load(cfg) else None, "phone alerts are " + ("on" if phones.load(cfg) else "off"), "python track.py phones --on")
    print("Ready." if not bad else f"{bad} to fix before it can run.")
    if bad:
        raise Stop("not ready yet")


def cmd_replay(a):
    cfg = conf.load(a.config)
    names = [c.name for c in cfg.cameras if cfg.tables_in(c.name) or c.lines]
    camera = a.camera or names[0]
    if camera not in names:
        raise Stop(f"no tables are set up on camera {camera}")
    if len(names) > 1:
        # One file is one camera: leave the other views out rather than call them lost.
        cfg.tables = [t for t in cfg.tables if any(v.camera == camera for v in t.views)]
        for t in cfg.tables:
            t.views = [v for v in t.views if v.camera == camera]
    r = Restaurant(cfg, {camera: det.make(a.detector, a.threshold, a.device)})
    cap = sources.open_capture(a.video)
    if not cap.isOpened():
        raise Stop(sources.help_text(a.video))
    file_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    every = max(1, round(file_fps / a.fps))
    log = EventLog(a.events, wall_clock=False) if a.events else None
    console, writer = Console(), None
    console.live = False
    n = used = 0
    began = time.perf_counter()
    try:
        while cap.grab():
            if n % every == 0:
                ok, frame = cap.retrieve()
                if ok:
                    t = n / file_fps
                    events = r.step({camera: frame}, t)
                    used += 1
                    console.events(events)
                    if log:
                        log.write(events)
                    if a.out:
                        if writer is None:
                            size = (frame.shape[1], frame.shape[0])
                            writer = cv2.VideoWriter(str(a.out), cv2.VideoWriter_fourcc(*"mp4v"), file_fps / every, size)
                            if not writer.isOpened():
                                raise Stop(f"cannot write {a.out}")
                        writer.write(annotate(frame, r, camera))
            n += 1
    except KeyboardInterrupt:
        print("Stopped early.")
    finally:
        cap.release()
        if writer:
            writer.release()
        if log:
            log.close()
    took = time.perf_counter() - began
    print("\n".join(["", *table_lines(r)]))
    if a.state:
        Path(a.state).write_text(json.dumps(r.state(), indent=2))
    print(f"\n{used} frames in {took:.1f} s: {used / max(took, 1e-9):.0f} frames a second, {n / file_fps / max(took, 1e-9):.0f} times real time")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="track.py", description="Works out the state of each restaurant table from a camera.")
    sub = p.add_subparsers(dest="command", required=True)

    def add(name, fn, text):
        s = sub.add_parser(name, help=text, description=text)
        s.set_defaults(fn=fn)
        if name != "get-weights":
            s.add_argument("--config", default="data/restaurant.json")
        return s

    def model_options(s):
        s.add_argument("--detector", default="rfdetr-nano", help="rfdetr-nano, rfdetr-small, file:boxes.jsonl or none")
        s.add_argument("--device", help="cpu, mps or cuda; chosen for you if left out")

    def session_options(s):
        s.add_argument("--port", type=int, default=8787, help="the dashboard's port on this computer; 0 for no dashboard")
        s.add_argument("--share", action="store_true", help="let phones and tablets on the same wifi open the dashboard, with a key")
        s.add_argument("--window", action="store_true", help="show the picture with states drawn on it")

    s = add("calibrate", cmd_calibrate, "Draw the tables on a picture from a camera.")
    s.add_argument("--camera", default="main")
    s.add_argument("--source", help="webcam number, video file or rtsp:// address")
    s.add_argument("--picture", help="use this picture or video instead of opening the camera")

    s = add("check", cmd_check, "Check the config and save a picture with the tables drawn on it.")
    s.add_argument("--picture")

    s = add("set-reference", cmd_set_reference, "Save how tables look when set for service. Run again for other layouts or light.")
    s.add_argument("tables", nargs="*", help="table names; all if left out")
    s.add_argument("--camera")
    s.add_argument("--picture", help="use this picture or video instead of opening the camera")
    s.add_argument("--cleared", action="store_true", help="save the wiped, not yet set look instead (optional)")
    s.add_argument("--replace", action="store_true", help="forget earlier pictures of these tables")
    model_options(s)

    s = add("ignore-figures", cmd_ignore_figures, "With the room empty: remember statues, mannequins and posters that look like people.")
    s.add_argument("--camera")
    s.add_argument("--picture", help="use this picture or video instead of opening the camera")
    s.add_argument("--threshold", type=float, default=0.3)
    model_options(s)

    s = add("run", cmd_run, "Track live.")
    model_options(s)
    s.add_argument("--threshold", type=float, default=0.3)
    s.add_argument("--fps", type=float, default=4)
    session_options(s)
    s.add_argument("--events", help="event file; default is one file a day next to the config")
    s.add_argument("--fresh", action="store_true", help="don't pick up the states of the last run")

    s = add("replay", cmd_replay, "Run on a recorded video, using the video's own time.")
    s.add_argument("video")
    s.add_argument("--camera")
    model_options(s)
    s.add_argument("--threshold", type=float, default=0.3)
    s.add_argument("--fps", type=float, default=4)
    s.add_argument("--out", help="save a video with states drawn on it")
    s.add_argument("--events")
    s.add_argument("--state", help="save the final state as JSON")

    for name, text in (("mark-clean", "Tell the running tracker a table is ready."), ("save-look", "Save how a table looks right now as a set look, and mark it ready.")):
        add(name, cmd_staff(name), text).add_argument("table")

    s = add("phones", cmd_phones, "Alerts on staff phones, through the free ntfy app.")
    g = s.add_mutually_exclusive_group()
    g.add_argument("--on", action="store_true", help="turn them on and show what to type into the phones")
    g.add_argument("--off", action="store_true", help="turn them off and forget the topic")
    g.add_argument("--test", action="store_true", help="send a test alert")
    s.add_argument("--kinds", nargs="+", metavar="KIND", help=f"only these alerts: {', '.join(phones.KINDS)}")
    s.add_argument("--server", help="your own ntfy server, instead of ntfy.sh")

    s = add("report", cmd_report, "The weekly report: guests by hour, waiters needed, waiting times.")
    s.add_argument("--weeks", type=int, choices=range(1, 13), default=1, metavar="1-12", help="average over this many weeks")
    s.add_argument("--until", help="last day, like 2027-01-31; today if left out")
    s.add_argument("--events", help="folder with event files; default is next to the config")
    s.add_argument("--json", help="also save it as JSON")

    s = add("ready", cmd_ready, "Before opening: check the cameras, set pictures, detector and speed.")
    model_options(s)

    s = add("score", cmd_score, "After a field test: compare the tracker with what a person tapped.")
    s.add_argument("--events", help="folder with event files; default is next to the config")
    s.add_argument("--json", help="also save the numbers as JSON")

    s = add("practice", cmd_practice, "Try everything on a drawn restaurant. Needs no camera and no detector.")
    session_options(s)
    s.add_argument("--speed", type=float, default=3, help="times normal speed")
    s.add_argument("--minutes", type=float, default=120, help="length of the drawn service")

    s = add("get-weights", cmd_get_weights, "Download the person detector's weights.")
    s.add_argument("--size", choices=list(det.WEIGHTS), default="nano")
    s.add_argument("--yes", action="store_true")

    a = p.parse_args(argv)
    if getattr(a, "fps", 1) <= 0:
        p.error("--fps must be above 0")
    if getattr(a, "speed", 1) <= 0:
        p.error("--speed must be above 0")
    try:
        a.fn(a)
        return 0
    except (Stop, conf.ConfigError, sources.SourceError, det.DetectorError, ValueError) as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nStopped.")
        return 130


if __name__ == "__main__":
    sys.exit(main())
