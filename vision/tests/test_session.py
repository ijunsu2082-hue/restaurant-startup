"""One evening through everything around the tracker: alert to phone, visit to event file to report, a tap to a score."""

import argparse
import json
import urllib.request

import track
from seatsync_vision import phones
from seatsync_vision.pipeline import Restaurant
from synthetic.practice import Practice
from synthetic.scenario import Boxes, prepare


def test_an_evening(tmp_path, monkeypatch, capsys):
    sent = []
    p, boxes = Practice(433, 6), Boxes()
    cfg = p.config()
    cfg.path = tmp_path / "r.json"
    cfg.save(cfg.path)
    phones.turn_on(cfg, "http://127.0.0.1:9")
    monkeypatch.setattr(phones.PhoneAlerts.__init__, "__defaults__", (lambda settings, title, detail, *a: sent.append((title, detail)), *phones.PhoneAlerts.__init__.__defaults__[1:]))
    r = Restaurant(cfg, {"main": boxes})
    prepare(r, p)
    s = track.Session(argparse.Namespace(port=18793, share=False, window=False), cfg, r)

    def post(path, body):
        urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:18793{path}", json.dumps(body).encode(), {"X-SeatSync": "1"}), timeout=5).read()

    try:
        t = 0.0
        while t < 270:
            frame, boxes.now = p.frame(t)
            assert s.step({"main": frame}, t)
            t += 0.5
        assert r.machines["T1"].status == "dirty"
        post("/truth", {"table": "T1", "status": "dirty"})
        post("/clean", {"table": "T1"})
        s.step({"main": frame}, t)
        assert r.machines["T1"].status == "free"
        post("/truth", {"table": "T1", "status": "free"})
        live = json.load(urllib.request.urlopen("http://127.0.0.1:18793/state", timeout=5))
        assert live["app"] == {"practice": False, "door": True, "phoneProblem": None}
        assert json.load(urllib.request.urlopen("http://127.0.0.1:18793/report", timeout=5))["totals"]["parties"] >= 1
    finally:
        s.close()
    titles = [title for title, _ in sent]
    assert "Table 1 has waited 60 s" in titles and "Table 1 needs clearing" in titles
    capsys.readouterr()
    assert track.main(["report", "--config", str(cfg.path)]) == 0
    assert "Parties 1" in capsys.readouterr().out
    assert track.main(["score", "--config", str(cfg.path)]) == 0
    assert "Changes noticed" in capsys.readouterr().out
