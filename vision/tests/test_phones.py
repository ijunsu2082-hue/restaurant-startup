import json
import threading
import time
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

import track
from seatsync_vision import phones
from seatsync_vision.config import Config


def alert(n=1, kind="no-waiter", what="raised"):
    return {"event": f"alert-{what}", "id": f"a{n}", "kind": kind, "tableId": "T4", "title": "Table 4 has waited 5 min", "detail": "Party of 2, no waiter yet"}


def until(fn, seconds=5):
    end = time.monotonic() + seconds
    while not fn() and time.monotonic() < end:
        time.sleep(0.02)
    return fn()


@pytest.fixture
def service():
    """Stands in for ntfy: takes the JSON it documents, on this computer."""
    got = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            got.append((self.path, dict(self.headers), json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            self.send_response(200)
            self.end_headers()

        def log_message(self, *a):
            pass

    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_port}", got
    s.shutdown()
    s.server_close()


def test_an_alert_reaches_the_service(service, tmp_path):
    url, got = service
    settings = phones.turn_on(Config([], [], path=tmp_path / "r.json"), url, ["no-waiter"])
    p = phones.PhoneAlerts(settings)
    p.events([alert(), alert(2, "table-ready"), {"event": "state", "table": "T4"}])
    assert until(lambda: p.sent == 1)
    p.close()
    path, head, body = got[0]
    assert len(got) == 1 and path == "/"
    assert body == {"topic": settings["topic"], "title": "Table 4 has waited 5 min", "message": "Party of 2, no waiter yet", "priority": 5, "tags": ["red_circle"]}
    assert "seatsync" not in json.dumps([head, body]).lower()


def test_no_network_is_retried_and_reported_once():
    tries, said = [], []

    def sender(*a):
        tries.append(a)
        if len(tries) < 3:
            raise urllib.error.URLError("down")

    p = phones.PhoneAlerts({"kinds": ["no-waiter"]}, sender, say=said.append)
    p.WAIT_S = (0.02, 0.02, 0.02)
    p.events([alert()])
    assert until(lambda: p.sent == 1) and len(tries) == 3 and len(said) == 1 and p.problem is None
    p.close()


def test_an_alert_that_is_over_or_old_is_not_sent():
    gate, sent, now = threading.Event(), [], [0.0]

    def sender(settings, title, *a):
        sent.append(title)
        gate.wait(5)

    p = phones.PhoneAlerts({"kinds": ["no-waiter"]}, sender, clock=lambda: now[0], say=print)
    p.events([alert(1)])
    assert until(lambda: sent)
    p.events([alert(2), alert(3)])
    p.events([alert(2, what="resolved")])
    now[0] = 100.0
    p.events([alert(4)])
    now[0] = 200.0
    gate.set()
    assert until(lambda: p.sent + p.dropped == 4)
    assert (p.sent, p.dropped) == (2, 2)
    p.close()


def test_refused_is_not_repeated():
    tries, said = [], []

    def sender(*a):
        tries.append(1)
        raise urllib.error.HTTPError("u", 403, "no", {}, None)

    p = phones.PhoneAlerts({"kinds": ["no-waiter"]}, sender, say=said.append)
    p.events([alert()])
    assert until(lambda: p.dropped == 1) and len(tries) == 1 and "403" in said[0]
    p.close()


def test_command(service, tmp_path, capsys):
    url, got = service
    cfg = tmp_path / "r.json"
    cfg.write_text(json.dumps({"cameras": [{"name": "main", "source": 0}]}))
    run = lambda *a: track.main(["phones", "--config", str(cfg), *a])
    assert run("--test") == 1 and "phones --on" in capsys.readouterr().err
    assert run("--on", "--server", url) == 0
    topic = json.loads((tmp_path / "r-data" / "phones.json").read_text())["topic"]
    assert topic in capsys.readouterr().out and len(topic) > 20
    assert run("--on") == 0 and topic in capsys.readouterr().out, "phones keep their channel"
    assert run("--test") == 0 and got[-1][2]["topic"] == topic
    assert (tmp_path / "r-data" / "phones.json").stat().st_mode & 0o077 == 0
    assert run("--on", "--kinds", "fire") == 1 and run("--on", "--server", "https://a:b@h") == 1
    assert run("--off") == 0 and not (tmp_path / "r-data" / "phones.json").exists()
