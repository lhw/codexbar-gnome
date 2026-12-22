#!/usr/bin/env python3
"""Stand-in for `codexbar serve` that answers from fixtures/. Test use only."""
import datetime as dt
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import sys

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"
ROUTES = {"/usage": "usage-serve.json", "/cost": "cost-serve.json"}
# The fixtures end on this day; move them to today so history stays in range.
LAST_DAY = dt.date(2026, 12, 22)


def shift_dates(text):
    offset = dt.datetime.now(dt.timezone.utc).date() - LAST_DAY
    return re.sub(r"2026-\d{2}-\d{2}", lambda m: (dt.date.fromisoformat(m[0]) + offset).isoformat(), text)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        name = ROUTES.get(self.path.partition("?")[0])
        body = shift_dates((FIXTURES / name).read_text(encoding="utf-8")).encode() if name else b'{"error":"not found"}'
        self.send_response(200 if name else 404)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 0), Handler)
    print(f"http://127.0.0.1:{server.server_port}", flush=True)
    server.serve_forever()
