# Checkout

The example runs in a private Cell. The [operation guide](_cell/SKILL.md) covers orders, inventory, settings and recovery. The [OpenAPI document](_cell/openapi.json) describes the HTTP requests and responses.

## Try per-account files

In this directory, set `REALM`, `ALICE` and `BOB` to three distinct test UUIDs in both terminals. Start the local service in the first terminal.

```sh
cell dev --realm "$REALM" --user "$ALICE" --user "$BOB"
```

In the second terminal, check that an anonymous request fails and that a new account has no file named `demo.png`.

```sh
cell invoke /files/demo.png --expect-status 401
cell invoke /files/demo.png --user "$ALICE" --expect-status 404
```

For a transfer, use a signed-in HTTP client and supply both the Cell access secret and the application session. If you use the [JavaScript upload and download methods](../../crates/cell-sdk/js/README.md#upload-and-download-files), keep the private Cell secret on a trusted server that adds it only to requests for this Cell. Keep the upload URL in memory and exclude it from logs. Leave Checkout private because other routes can change shared test data.

1. Generate a UUID and save it as `upload_id`. Send `POST /files` with `action` set to `create_upload`, the UUID, `path` set to `demo.png`, the exact byte `size`, `content_type` set to `image/png` and `if_absent` set to `true`. The example accepts up to 16 MiB. Respect the lower of this limit, the Owner’s file allowance and the deployed streaming response limit. To replace a known version, send `if_version` in place of `if_absent`.
2. If the result contains a URL, PUT the raw bytes to that URL without Cell credentials or cookies. On success, send `POST /files` with `action` set to `complete_upload` and the saved UUID. If you already received a published result, use its receipt.
3. Save the returned version. Fetch `GET /files/demo.png?if_version=<version>` as Alice. Check the length, ETag and `X-File-Version`. With the JavaScript client, pass `query: { if_version: saved.version }` to `download()` and compare `size` and `version` with the upload receipt. The download `etag` is the same version wrapped in double quotes. Bob should still get 404 in a fresh project.

After an uncertain result, send `POST /files` with `action` set to `status` and the same `upload_id`. To abandon an unfinished upload, send `abort_upload` with that UUID. The upload and download operations are excluded from MCP. The host streams a single snapshot directly to the HTTP client.
