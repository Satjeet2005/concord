"""A stand-in API that marks every invoice `ready`.

It proves the metrics work before the pipeline exists.

It speaks the subset of the PRD batch routes that the runner uses, in memory, on localhost.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse


class _State:
    def __init__(self) -> None:
        self.batches: dict[str, list[str]] = {}
        self.invoices: dict[str, dict[str, str]] = {}
        self.lock = threading.Lock()


def _handler(state: _State) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            pass

        def _send(self, status: int, body: object) -> None:
            raw = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _read(self) -> bytes:
            return self.rfile.read(int(self.headers.get("content-length") or 0))

        def do_POST(self) -> None:
            path = urlparse(self.path).path
            self._read()
            with state.lock:
                if path == "/v1/batches":
                    bid = f"bat_{len(state.batches) + 1}"
                    state.batches[bid] = []
                    return self._send(201, {"batchId": bid})
                if path.endswith("/start"):
                    return self._send(202, {"batchId": path.split("/")[3], "workflowId": "stub"})
            self._send(404, {"code": "NOT_FOUND"})

        def do_PUT(self) -> None:
            parts = urlparse(self.path).path.split("/")
            body = self._read()
            if len(parts) == 5 and parts[4] == "files" and body.startswith(b"%PDF-"):
                with state.lock:
                    inv_id = f"inv_{len(state.invoices) + 1}"
                    state.invoices[inv_id] = {"id": inv_id, "filename": self.headers["x-filename"]}
                    state.batches[parts[3]].append(inv_id)
                return self._send(201, {"docId": inv_id, "deduped": False})
            self._send(400, {"code": "VALIDATION_FAILED"})

        def do_GET(self) -> None:
            parts = urlparse(self.path).path.split("/")
            with state.lock:
                if len(parts) == 4 and parts[2] == "batches":
                    n = len(state.batches.get(parts[3], []))
                    return self._send(
                        200, {"id": parts[3], "status": "done", "counts": {"ready": n}}
                    )
                if len(parts) == 5 and parts[4] == "invoices":
                    ids = state.batches.get(parts[3], [])
                    items = [dict(state.invoices[i], status="ready") for i in ids]
                    return self._send(200, {"items": items, "nextCursor": None})
                if len(parts) == 4 and parts[2] == "invoices" and parts[3] in state.invoices:
                    return self._send(
                        200,
                        {
                            **state.invoices[parts[3]],
                            "status": "ready",
                            "exceptions": [],
                            "lines": [],
                        },
                    )
            self._send(404, {"code": "NOT_FOUND"})

    return Handler


@contextmanager
def serve_stub() -> Iterator[str]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _handler(_State()))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()
