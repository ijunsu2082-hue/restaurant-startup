"""The dashboard's small web server. It runs on the restaurant's own computer, not on the internet.

Only this computer can open it, unless `run --share` lets phones and tablets on the same wifi in with a key.
"""

from __future__ import annotations

import hmac
import ipaddress
import json
import secrets
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from .fieldtest import TRUTH

PAGE = Path(__file__).with_name("dashboard.html")
LOCAL = ("127.0.0.1", "localhost", "[::1]")
SAFE = {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


def wifi_address() -> str | None:
    """This computer's address on the local network. Nothing is sent: it only asks which way packets would go."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))
            return s.getsockname()[0]
        except OSError:
            return None


def share_key(folder) -> str:
    """The same key every evening, so a tablet's bookmark keeps working. Delete the file to lock everybody out."""
    f = Path(folder) / "dashboard-key"
    if not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True)
        f.touch(mode=0o600)
        f.write_text(secrets.token_urlsafe(12))
    return f.read_text().strip()


class StateServer:
    """GET /, /state and /report. POST /clean and /truth, when functions for them are given."""

    def __init__(self, port: int, key: str | None = None, tables=(), report=None, clean=None, truth=None):
        """key: share with the local network, for whoever has it. Without one only this computer is let in."""
        self._body = b"{}"
        outer = self
        self.key = key

        class Handler(BaseHTTPRequestHandler):
            server_version = "seatsync"
            sys_version = ""
            timeout = 10

            def _host_ok(self):
                host = (self.headers.get("Host") or "").rsplit(":", 1)[0].lower()
                if host in LOCAL:
                    return True
                if not outer.key:
                    return False
                try:  # a web page must not reach this through a made-up domain
                    ipaddress.ip_address(host)
                    return True
                except ValueError:
                    return host.endswith(".local")

            def _key_ok(self):
                if not outer.key or ipaddress.ip_address(self.client_address[0]).is_loopback:
                    return True
                return hmac.compare_digest((self.headers.get("X-Key") or "").encode(), outer.key.encode())

            def do_GET(self):
                if not self._host_ok():
                    return self._send(403, b'{"error":"local use only"}')
                path, query = urlsplit(self.path).path, parse_qs(urlsplit(self.path).query)
                if path == "/":  # holds no data, so it needs no key
                    return self._send(200, PAGE.read_bytes(), "text/html; charset=utf-8")
                if path not in ("/state", "/report"):
                    return self._send(404, b'{"error":"try /, /state or /report"}')
                if not self._key_ok():
                    return self._send(401, b'{"error":"key needed"}')
                if path == "/state":
                    return self._send(200, outer._body)
                weeks = query.get("weeks", ["1"])[0]
                if report is None or not weeks.isdigit() or not 1 <= int(weeks) <= 12:
                    return self._send(400, b'{"error":"weeks should be 1 to 12"}')
                self._send(200, json.dumps(report(int(weeks))).encode())

            def do_POST(self):
                action = {"/clean": clean, "/truth": truth}.get(self.path)
                if action is None:
                    return self._refuse()
                origin = self.headers.get("Origin")
                # Other websites can't set this header, so they can't press buttons here behind somebody's back.
                if not self._host_ok() or self.headers.get("X-SeatSync") != "1" or (origin and urlsplit(origin).netloc != self.headers.get("Host")):
                    return self._send(403, b'{"error":"local use only"}')
                if not self._key_ok():
                    return self._send(401, b'{"error":"key needed"}')
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    asked = json.loads(self.rfile.read(size)) if 0 < size <= 1000 else None
                    table = asked["table"]
                    if table not in tables or (self.path == "/truth" and asked["status"] not in TRUTH):
                        raise ValueError
                except (ValueError, KeyError, TypeError):
                    return self._send(400, b'{"error":"name a table and, for a field test, its state"}')
                action(table) if self.path == "/clean" else action(table, asked["status"])
                self._send(200, b'{"ok":true}')

            def _refuse(self):
                self._send(405, b'{"error":"read only"}')

            do_PUT = do_DELETE = do_PATCH = _refuse

            def _send(self, code, body, kind="application/json"):
                self.send_response(code)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                for k, v in SAFE.items():
                    self.send_header(k, v)
                origin = self.headers.get("Origin") or ""
                if origin.split("://")[-1].rsplit(":", 1)[0] in LOCAL:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.http = ThreadingHTTPServer(("0.0.0.0" if key else "127.0.0.1", port), Handler)
        self.http.daemon_threads = True
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def publish(self, state: dict):
        self._body = json.dumps(state).encode()

    def close(self):
        self.http.shutdown()
        self.http.server_close()
