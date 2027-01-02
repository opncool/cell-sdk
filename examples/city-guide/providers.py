"""Synthetic loopback services for city-guide and fanout. No external requests."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from shlex import quote
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit


def place(identifier, name, category, latitude):
    return {
        "properties": {"osm_type": "N", "osm_id": identifier, "name": name,
                       "osm_value": category, "city": "Example Bay"},
        "geometry": {"coordinates": [0, latitude]},
    }


class Providers(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *args):
        pass

    def send(self, data, status=200, kind="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        if self.path == "/sample.bin":
            self.send_header("ETag", '"sample"')
            self.send_header("Set-Cookie", "sample=private")
            self.send_header("X-Private", "internal")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # The client may reject an oversized response at the headers.

    def do_GET(self):
        request = urlsplit(self.path)
        path = request.path
        args = parse_qs(request.query)
        if path == "/v1/search":
            name = args.get("name", [""])[0]
            if name == "Offline":
                return self.send({}, 503)
            city = {"name": "Example Bay", "latitude": 0, "longitude": 0}
            return self.send({"results": [city] if name == city["name"] else []})
        if path == "/v1/latest":
            return self.send({}, 503)  # Optional exchange rates are unavailable.
        if path == "/v1/forecast":
            return self.send({"current": {"temperature_2m": 19, "weather_code": 0}})
        if path == "/w/api.php":
            marker = {"title": "Pier", "lat": 0.01, "lon": 0}
            return self.send({"query": {"geosearch": [marker]}})
        if path == "/api/":
            if args.get("osm_tag") == ["tourism:museum"]:
                rows = [place(1, "Harbor Museum", "museum", 0.01),
                        place(2, "Harbor Museum", "museum", 0.0101)]
            elif args.get("osm_tag") == ["leisure:park"]:
                rows = [place(3, "North Park", "park", 0.03)]
            else:
                return self.send({}, 400)
            return self.send({"features": rows})
        if path in ("/text/a", "/text/b"):
            return self.send(path[-1].encode(), kind="text/plain")
        if path == "/sample.bin":
            return self.send(bytes(range(256)) * 256, kind="application/octet-stream")
        if path == "/too-large":
            return self.send(bytes(4194305), kind="application/octet-stream")
        self.send({}, 404)

    def do_POST(self):
        # Simulate a proxy receipt. Never fetch the caller's URL.
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send({}, 400)
        if self.path != "/fetch" or not 0 < size <= 1024:
            return self.send({}, 400)
        try:
            target = json.loads(self.rfile.read(size))["target_url"]
        except (ValueError, TypeError, KeyError):
            return self.send({}, 400)
        base = f"http://127.0.0.1:{self.server.server_port}"
        if target not in (base + "/text/a", base + "/text/b"):
            return self.send({}, 400)
        self.send(f"proxy:{target[-1]}".encode(), kind="text/plain")


def write_config(path, base):
    names = ["GEOCODE", "WEATHER", "PLACES", "FX", "LANDMARK", "PROXY"]
    path.write_text("".join(f"{name}_BASE_URL={base}\n" for name in names), encoding="utf-8")


if __name__ == "__main__":
    scratch = Path(__file__).resolve().parents[1] / ".cell"
    scratch.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=scratch) as folder, ThreadingHTTPServer(("127.0.0.1", 0), Providers) as server:
        base = f"http://127.0.0.1:{server.server_port}"
        path = Path(folder) / "providers.env"
        write_config(path, base)
        print(f"ORIGIN={base}")
        print(f"cell dev --env-file {quote(str(path))} --outbound-allow-cidr 127.0.0.1/32", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
