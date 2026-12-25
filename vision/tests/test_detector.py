"""The model adapter against a stand-in for rfdetr. test_real_model.py runs the real one."""

import hashlib
import io
import sys
import types

import numpy as np
import pytest

from housecount_vision import detector as det


class Found:
    xyxy = np.array([[10, 20, 60, 200], [5, 5, 30, 30]], np.float32)
    confidence = np.array([0.91, 0.8], np.float32)
    class_id = np.array([1, 62])
    data = {"class_name": np.array(["person", "chair"])}


@pytest.fixture
def fake(monkeypatch, tmp_path):
    made = {}

    class RFDETRNano:
        def __init__(self, **options):
            made["options"] = options

        def inference(self, compile=True):
            made["compile"] = compile
            return self

        def predict(self, images, threshold=0.5, include_source_image=True):
            made.update(image=images, threshold=threshold)
            return Found()

    monkeypatch.setitem(sys.modules, "rfdetr", types.SimpleNamespace(RFDETRNano=RFDETRNano))
    (tmp_path / "rf-detr-nano.pth").write_bytes(b"x")
    return made, tmp_path


def test_adapter(fake):
    made, folder = fake
    d = det.RFDETRDetector("nano", 0.3, "cpu", folder)
    frame = np.zeros((240, 320, 3), np.uint8)
    frame[..., 0] = 200  # blue in OpenCV order
    boxes = d.detect(frame, 0.0)
    assert boxes.tolist() == [pytest.approx([10, 20, 60, 200, 0.91])]
    assert made["image"][0, 0].tolist() == [0, 0, 200], "the model wants RGB"
    assert made["threshold"] == 0.3 and made["compile"] is False
    assert made["options"] == {"pretrain_weights": str(folder / "rf-detr-nano.pth"), "device": "cpu"}


def test_missing_weights_never_download(fake, tmp_path):
    with pytest.raises(det.DetectorError, match="get-weights"):
        det.RFDETRDetector("nano", weights_dir=tmp_path / "empty")
    assert fake[0] == {}


def test_download_is_checked(monkeypatch, tmp_path):
    body = b"weights"
    entry = ("RFDETRNano", "w.pth", "https://example.invalid/w", hashlib.md5(body).hexdigest(), len(body))
    monkeypatch.setitem(det.WEIGHTS, "nano", entry)
    assert det.fetch_weights("nano", tmp_path, lambda url: io.BytesIO(body)).read_bytes() == body
    (tmp_path / "w.pth").unlink()
    with pytest.raises(det.DetectorError, match="checksum"):
        det.fetch_weights("nano", tmp_path, lambda url: io.BytesIO(b"tampered"))
    assert list(tmp_path.iterdir()) == []


def test_boxes_from_a_file(tmp_path):
    f = tmp_path / "b.jsonl"
    f.write_text('{"t": 0, "boxes": []}\n{"t": 1, "boxes": [[1, 2, 3, 4, 0.9]]}\n')
    d = det.make(f"file:{f}")
    assert len(d.detect(None, 0.1)) == 0 and len(d.detect(None, 1.2)) == 1 and len(d.detect(None, 60)) == 0
    f.write_text("nonsense")
    with pytest.raises(det.DetectorError, match="line 1"):
        det.make(f"file:{f}")
