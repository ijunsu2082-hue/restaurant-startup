#!/usr/bin/env python3
"""Housecount camera tracker. See README.md, or run: python track.py --help"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

from housecount_vision import config as conf
from housecount_vision import detector as det
from housecount_vision import sources, store
from housecount_vision.align import CameraCheck
from housecount_vision.calibrate import run_window
from housecount_vision.look import Picture, TablePatch
from housecount_vision.output import Console, EventLog, StateServer, annotate, table_lines
from housecount_vision.pipeline import Restaurant, scaled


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


def cmd_run(a):
    cfg = conf.load(a.config)
    if not cfg.tables:
        raise Stop(f"{a.config} has no tables yet. Run calibrate first.")
    model = det.make(a.detector, a.threshold, a.device)
    r = Restaurant(cfg, {c.name: model for c in cfg.cameras})
    for t in cfg.tables:
        if not any((cfg.data_dir / "set-pictures" / v.camera / t.id).glob("set-*.npz") for v in t.views):
            print(f"Note: {t.id} has no set picture yet, so it can't be checked after guests leave. Use set-reference or save-look.")
    if not a.fresh and store.load_run(cfg, r.machines, 0.0):
        print("Picked up where the last run stopped.")
    readers = {n: sources.LiveReader(cfg.camera(n).address()) for n in r.watchers}
    server = None
    if a.port:
        try:
            server = StateServer(a.port)
        except OSError:
            raise Stop(f"port {a.port} is taken. Choose another with --port, or --port 0 for none.") from None
        print(f"State at http://127.0.0.1:{server.port}/state")
    log = EventLog(a.events or cfg.data_dir / "events" / f"{datetime.now():%Y-%m-%d}.jsonl")
    console = Console()
    store.take_commands(cfg)  # drop old ones
    for reader in readers.values():
        reader.start()
    start, next_save, told = time.monotonic(), 0.0, set()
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
            events = r.step(frames, t)
            more, notes = obey(r, cfg, store.take_commands(cfg))
            events += more
            log.write(events)
            console.events(events)
            for n in notes:
                print(n)
            if server:
                n = datetime.now()
                server.publish(r.state(n.hour * 3600 + n.minute * 60 + n.second))
            console.show(r)
            if a.window:
                for name, frame in frames.items():
                    if frame is not None:
                        cv2.imshow(f"Housecount {name}", annotate(frame, r, name))
                if cv2.waitKey(1) & 0xFF in (ord("q"), 27):
                    break
            if t >= next_save:
                next_save = t + 5
                store.save_run(cfg, r.machines, t)
            time.sleep(max(0.0, 1 / a.fps - (time.monotonic() - began)))
    except KeyboardInterrupt:
        pass
    finally:
        store.save_run(cfg, r.machines, r.time)
        for reader in readers.values():
            reader.stop()
        log.close()
        if server:
            server.close()
        if a.window:
            cv2.destroyAllWindows()
    print("\nStopped.")


def cmd_replay(a):
    cfg = conf.load(a.config)
    names = [c.name for c in cfg.cameras if cfg.tables_in(c.name)]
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
    s.add_argument("--port", type=int, default=8787, help="read-only state address on this computer; 0 for none")
    s.add_argument("--events", help="event file; default is one file a day next to the config")
    s.add_argument("--window", action="store_true", help="show the picture with states drawn on it")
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

    s = add("get-weights", cmd_get_weights, "Download the person detector's weights.")
    s.add_argument("--size", choices=list(det.WEIGHTS), default="nano")
    s.add_argument("--yes", action="store_true")

    a = p.parse_args(argv)
    if getattr(a, "fps", 1) <= 0:
        p.error("--fps must be above 0")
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
