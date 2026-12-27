<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="troubleshooting"></a>

# Verification and troubleshooting

Run `cargo test` in your project. Use `cell dev` and `cell invoke` to test HTTP behavior, environment overrides and authentication. If you publish self-description files, check anonymous access, MCP discovery and invocation, and agreement between the description and the HTTP API. Test hiding and recovery where applicable. Before shipping an artifact, run `cell pack` and inspect its code, configuration and version-controlled description files. Check that it contains no secrets.

| Symptom | What to check |
| --- | --- |
| The first run fails | Look at the CLI diagnostics for configuration fields, required values or Rust compilation errors. |
| Changes have no effect | Check the rebuild output. A failed build leaves the previous service running. |
| `401 UNAUTHORIZED` | Use the curl configuration from the current development session or check whether the project should be `public`. |
| `404 CELL_NOT_FOUND` | Use the Space and Cell URL printed by the CLI. For an application-generated `404`, check the handler's routes. |
| `404` under `/_cell/` | Verify the documented path and `self_description.hidden`. Reserved paths bypass the application handler. |
| Self-description or MCP returns `503` | Check for missing, invalid or unavailable resources and broken references in the current revision. You can continue debugging locally, but `pack` requires a complete, valid set. |
| Tool discovery reports an unsupported operation | Read the operation's mapping diagnostics. Call HTTP directly using OpenAPI or adjust the endpoint if needed. Other supported tools remain available. |
| `409 CELL_VERSION_CHANGED` | The version changed before your application code ran. Check the current interface and permissions, then send the request again. |
| `413 PAYLOAD_TOO_LARGE` or `502 RESPONSE_TOO_LARGE` | Check the effective `limits.max_body_bytes` for buffered data and `limits.max_stream_bytes` for forwarded downloads. |
| An HTTP download stops after a successful status | Check the request ID, bytes received, elapsed time, upstream connection and [stream limits](runtime.md#stream-response). A transfer failure after headers ends the body without appending a JSON error. |
| `429 TOO_MANY_REQUESTS` | Check concurrent requests against `limits.max_concurrency`. |
| `429 CPU_RATE_LIMIT` | The Owner's compute usage reached the [per-minute CPU budget](configuration.md#hosted-http-limits). Retry in the next UTC minute. |
| `429 LARGE_TRANSFER_LIMIT` | The Owner's large transfer slots are occupied. Check [hosted HTTP limits](configuration.md#hosted-http-limits) and wait for an active transfer to finish. |
| `429 EGRESS_QUOTA_EXCEEDED` | The Owner's remaining monthly allowance cannot cover this transfer. Check usage and pending reservations with `cell me` as the Owner. |
| `503 USAGE_UNAVAILABLE` | Cell could not confirm the account's available quota. Check for side effects before retrying a write. |
| `502 EXECUTION_FAILED` | A `data.reason` of `memory_growth_denied` indicates failed Wasm memory growth. Other causes include a panic or an interrupted stream while collecting an MCP result. |
| `504 EXECUTION_TIMEOUT` | Check `data.reason`. The value `cpu_budget_exceeded` means the computation budget ran out. The value `wall_timeout` means the execution time limit elapsed. An MCP call can report `stream_timeout` while collecting the response. |

Before response headers are sent, runtime errors include `x-cell-error` and `x-request-id` headers and a JSON body with `name`, `message` and `data`. Use the error code and request ID for diagnostics. Keep secrets out of logs and bug reports.
