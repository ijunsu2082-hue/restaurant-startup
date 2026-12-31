import json
import urllib.error
import urllib.request

import pytest

from seatsync_vision import web
from seatsync_vision.web import StateServer, share_key


def ask(server, path="/state", body=None, host="127.0.0.1", **headers):
    h = {k.replace("_", "-"): v for k, v in headers.items()}
    r = urllib.request.Request(f"http://{host}:{server.port}{path}", None if body is None else json.dumps(body).encode(), h)
    try:
        with urllib.request.urlopen(r, timeout=5) as a:
            return a.status, a.read(), dict(a.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


@pytest.fixture
def made():
    servers, did = [], []

    def make(key=None):
        s = StateServer(0, key, {"T1"}, lambda weeks: {"weeks": weeks}, lambda t: did.append(t), lambda t, s: did.append((t, s)))
        s.publish({"tables": []})
        servers.append(s)
        return s

    make.did = did
    yield make
    for s in servers:
        s.close()


def test_only_this_computer(made):
    s = made()
    assert s.http.server_address[0] == "127.0.0.1"
    assert ask(s)[:2] == (200, b'{"tables": []}')
    assert ask(s, Host="evil.example")[0] == 403 and ask(s, Host="192.168.1.9")[0] == 403
    assert ask(s, Origin="http://localhost:5173")[2]["Access-Control-Allow-Origin"] == "http://localhost:5173"
    assert "Access-Control-Allow-Origin" not in ask(s, Origin="https://evil.example")[2]


def test_page_and_report(made):
    s = made()
    code, body, head = ask(s, "/")
    assert code == 200 and b"<title>SeatSync</title>" in body and "default-src 'none'" in head["Content-Security-Policy"]
    assert b"http://" not in body and b"https://" not in body, "the page must work without internet"
    assert ask(s, "/report?weeks=4")[1] == b'{"weeks": 4}'
    assert ask(s, "/report?weeks=99")[0] == 400 and ask(s, "/report?weeks=x")[0] == 400 and ask(s, "/etc")[0] == 404


def test_buttons(made):
    s = made()
    assert ask(s, "/clean", {"table": "T1"}, X_SeatSync="1")[0] == 200
    assert ask(s, "/truth", {"table": "T1", "status": "dirty"}, X_SeatSync="1", Origin=f"http://127.0.0.1:{s.port}")[0] == 200
    assert made.did == ["T1", ("T1", "dirty")]
    assert ask(s, "/clean", {"table": "T1"})[0] == 403, "another website can't press it"
    assert ask(s, "/clean", {"table": "T1"}, X_SeatSync="1", Origin="https://evil.example")[0] == 403
    for path, body in (("/clean", {"table": "../x"}), ("/clean", {"table": []}), ("/clean", []), ("/truth", {"table": "T1", "status": "fire"}), ("/clean", {"table": "T1", "x": "y" * 2000})):
        assert ask(s, path, body, X_SeatSync="1")[0] == 400
    assert ask(s, "/state", {})[0] == 405
    assert len(made.did) == 2


def test_shared_needs_the_key(made, tmp_path):
    key = share_key(tmp_path)
    assert key == share_key(tmp_path) and (tmp_path / "dashboard-key").stat().st_mode & 0o077 == 0
    s = made(key)
    assert ask(s)[0] == 200, "this computer itself needs none"
    host = web.wifi_address()
    if not host or host.startswith("127."):
        pytest.skip("not on a network")
    assert ask(s, "/", host=host)[0] == 200
    assert ask(s, host=host)[0] == 401 and ask(s, host=host, X_Key="wrong")[0] == 401 and ask(s, "/report", host=host)[0] == 401
    assert ask(s, "/clean", {"table": "T1"}, host=host, X_SeatSync="1")[0] == 401
    assert ask(s, host=host, X_Key=key)[0] == 200
    assert ask(s, host=host, X_Key=key, Host="evil.example")[0] == 403
