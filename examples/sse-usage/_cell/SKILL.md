---
name: sse-usage
description: Check the health of the Cell SSE example or stream synthetic usage fixtures from a configured test source over HTTP.
---

# Synthetic usage stream

Use the supplied Cell base URL and its `_cell/openapi.json`. The example defaults to private access. Supply the scoped Cell access secret through the authorized HTTP transport only.

Use `GET /health` to verify the application without contacting a provider. Use direct HTTP for `GET /observe?fixture=sample` and `GET /forward?fixture=sample`. Each opens one connection to the configured synthetic feed. Supply a fixture name made of ASCII letters, digits and hyphens. The default is `sample`. Forward relays the response. Observe requires an uncompressed HTTP 200 event stream and relays error responses normally. Both leave the data bytes unchanged.

Inspect observation reports in local development events. The response body carries the original stream. Count only explicit numbers. A missing count, partial observation, provider refusal or interrupted stream does not establish zero cost. A 503 indicates that the test source is missing. A 502 indicates that the feed failed or was unsuitable. Do not retry a stream after output has started.
