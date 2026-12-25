import json

import pytest

from housecount_vision import config as conf

GOOD = {
    "cameras": [{"name": "bar", "source": "rtsp://10.0.0.5:554/stream1", "frame_size": [1280, 720]}],
    "tables": [{"id": "T1", "seats": 4, "views": [{"camera": "bar", "top": [[100, 100], [300, 100], [300, 200]], "zone": [[50, 50], [350, 50], [350, 260]]}]}],
    "limits": {"waiter_alert_s": 240},
}


def broken(**change):
    raw = json.loads(json.dumps(GOOD))
    raw.update(change)
    return raw


def test_written_by_hand(tmp_path):
    p = tmp_path / "r.json"
    p.write_text(json.dumps(GOOD))
    cfg = conf.load(p)
    assert cfg.limits.waiter_alert_s == 240 and cfg.limits.dirty_alert_s == 60
    cfg.save(p)
    assert conf.load(p).tables == cfg.tables


@pytest.mark.parametrize("raw, words", [
    (broken(cameras=[]), "no cameras"),
    (broken(tables=[{"id": "T1", "seats": 4, "views": []}]), "T1 is not seen"),
    (broken(tables=[{"id": "T1", "seats": 0, "views": GOOD["tables"][0]["views"]}]), "seats"),
    (broken(tables=[{"id": "T1", "seats": 2, "views": [{"camera": "door", "top": [], "zone": []}]}]), "door"),
    (broken(limits={"waiter_alert": 5}), "unknown field waiter_alert"),
    (broken(cameras=[{"name": "bar"}]), "source"),
    ([], "object"),
])
def test_mistakes_are_explained(raw, words):
    with pytest.raises(conf.ConfigError, match=words):
        conf.parse(raw)


def test_password_is_refused_in_the_file_and_not_repeated():
    with pytest.raises(conf.ConfigError) as e:
        conf.parse(broken(cameras=[{"name": "bar", "source": "rtsp://admin:hunter2@10.0.0.5/s"}]))
    assert "hunter2" not in str(e.value) and "HOUSECOUNT_RTSP_BAR" in str(e.value)


def test_password_comes_from_the_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("HOUSECOUNT_RTSP_BAR", "admin:p@ss:word/1")
    cfg = conf.parse(GOOD)
    assert cfg.cameras[0].address() == "rtsp://admin:p%40ss%3Aword%2F1@10.0.0.5:554/stream1"
    cfg.save(tmp_path / "r.json")
    assert "ss" not in (tmp_path / "r.json").read_text().replace("stream", "")
