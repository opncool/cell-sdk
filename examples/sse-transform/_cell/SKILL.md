---
name: sse-transform
description: Transform an event stream into usage counts from a configured synthetic feed. Use direct HTTP to check completion and failure.
---

# Synthetic usage transformation

Use the supplied Cell base URL and its `_cell/openapi.json`. The application defaults to private access. Send any required scoped access secret only through the authorized HTTP transport.

`GET /health` works without a feed. `GET /transform?fixture=sample` opens a single connection to the configured test source. The fixture name accepts ASCII letters, digits and hyphens. The example returns explicit usage counts and an end marker when present. Other fields and comments are discarded.

A 503 means the source is missing. A 502 indicates an unsuitable response or an upstream failure before streaming. A failed transformation may close the connection before headers or leave an incomplete stream. Do not retry after receiving output. This example has no general content moderation policy.
