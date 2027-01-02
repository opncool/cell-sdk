"""Run an ephemeral loopback event source for the synthetic usage example."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import time

SAMPLE = (Path(__file__).parent / "sample.sse").read_bytes()


class Feed(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path != "/sample":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        for block in SAMPLE.splitlines(keepends=True):
            try:
                self.wfile.write(block)
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                return
            if block == b"\n":
                time.sleep(0.08)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), Feed) as server:
        print(f"SSE_SOURCE=http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
