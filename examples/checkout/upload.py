"""Upload a sample note to a simulated account in a running Checkout project."""

import argparse
import http.client
import json
import subprocess
import uuid
from contextlib import closing
from urllib.parse import urlsplit


def put_local(url, data):
    # A ticket is a credential. No shell arguments, cookies, proxies or redirects.
    target = urlsplit(url)
    if (target.scheme != "http" or target.hostname != "127.0.0.1" or not target.port
            or target.username is not None or not target.path.startswith("/transfer/")):
        raise SystemExit("This example accepts local upload tickets only.")
    path = target.path + ("?" + target.query if target.query else "")
    with closing(http.client.HTTPConnection(target.hostname, target.port, timeout=10)) as client:
        client.request("PUT", path, data)
        response = client.getresponse()
        if not 200 <= response.status < 300:
            raise SystemExit(f"PUT returned {response.status}. Check the original upload.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("user", type=uuid.UUID)
    parser.add_argument("--status", type=uuid.UUID, help="check a saved upload ID without writing")
    args = parser.parse_args()
    upload_id = str(args.status or uuid.uuid4())
    print(f"Upload ID: {upload_id}", flush=True)

    def post(action, **fields):
        body = dict(action=action, upload_id=upload_id, **fields)
        result = subprocess.run(
            ["cell", "invoke", "/files", "--user", str(args.user), "--json",
             "--body-json", json.dumps(body)],
            capture_output=True, timeout=35,
        )
        if result.returncode:
            raise SystemExit("Invocation failed. Check the local session and the saved ID.")
        reply = json.loads(result.stdout)
        if reply["business_status"] != 200:
            raise SystemExit(f"{action} returned {reply['status']}. Check the path and saved ID.")
        if reply["body"]["upload_id"] != upload_id:
            raise SystemExit("The response refers to a different upload ID.")
        return reply["body"]

    if not args.status:
        data = b"Order packed.\n"
        ticket = post("create_upload", path="note.txt", size=len(data),
                      content_type="text/plain", if_absent=True)
        if "url" in ticket:
            put_local(ticket["url"], data)
            post("complete_upload")

    # This lookup works even if the original completion response was lost.
    state = post("status")
    print(f"State: {state['state']}")
    if state["state"] == "published":
        receipt = state["result"]
        print(f"{receipt['path']} ({receipt['size']} bytes), version {receipt['version']}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, http.client.HTTPException, subprocess.TimeoutExpired, ValueError):
        raise SystemExit("Transfer interrupted. Check the session and saved ID.") from None
