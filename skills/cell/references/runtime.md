<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="runtime"></a>

# Runtime behavior

- Export `async fn handle(req: Request) -> Response` with `cell_sdk::export!(handle)`. Other return types implementing `IntoResponse` also work. Build a `cdylib` for `wasm32-wasip2`.
- Requests use `/{space}/{cell}/{path}`. `req.path()` removes the Space and Cell prefix and normalizes an empty path to `/`. Query values are preserved. `req.space()`, `req.cell()` and `req.request_id()` provide trusted routing context.
- Reserve `/_cell` and its subtree for the platform's [service description](http-and-mcp.md#self-description).
- Keep user data, secrets and request state local to each request. Read settings and credentials per request to keep both execution modes consistent. Avoid mutable global state shared across requests.
- Use the SDK's asynchronous outbound and timer APIs. Native thread and socket libraries can't run directly on this Wasm target. Blocking sleeps and futures with no way to wake up can stall the handler.
- Public outbound HTTP and HTTPS are allowed by default. Loopback, private networks and cloud metadata endpoints are restricted. The HTTP SDK reports blocked destinations as `DESTINATION_PROHIBITED`. Set upstream timeouts and handle failures. Opt in to loopback access for local mocks when needed.
- The platform checks and strips `X-Cell-Access-Secret` before invoking your handler. Space and Cell names identify the route, not the caller. Return application errors with your own HTTP status and body. The platform reserves `x-cell-error` and `x-cell-stream`.

The default `json` and `p3` SDK features provide asynchronous handlers in `ephemeral` and `shared` modes. The Rust target name `wasm32-wasip2` doesn't select the SDK's `p2` feature. For standard WASI 0.2, set `default-features = false, features = ["json", "p2"]`, use synchronous handler and outbound signatures, and leave `shared_safe` false. Choose only one of `p2` and `p3`.

Read the request's environment snapshot with `cell_sdk::config` and access persistent data with `cell_sdk::resources`. The host determines the running Space. See the [working example](checkout.md#resources-live).

### SDK quick reference

| API | Methods or behavior |
| --- | --- |
| `Request` | `method()`, `path()`, `query()`, `query_param()`, `headers()`, `body()`, `into_body()`, `text()`, `json::<T>()` |
| `Response` | `new()`, `text()`, `bytes()`, `json()`, `with_status()`, `with_header()`, `with_body()` |
| `http::OutboundRequest` | `get/post/put/patch/delete(url)`, `header()`, `body()`, `json()`, `timeout_ms()` |
| `http::send(req).await` | Buffer the response for `body()`, `into_body()`, `text()` or `json::<T>()` |
| `http::send_stream(req).await` | Inspect the upstream status and headers, then [forward the body](#stream-response) once (P3) |
| `http::send_all(reqs).await` | Send requests concurrently and return results in input order |
| `sleep_ms(ms).await` | Wait asynchronously |

```rust
use cell_sdk::http::{self, HttpError, OutboundRequest, OutboundResponse};

async fn load_both() -> Vec<Result<OutboundResponse, HttpError>> {
    let requests = vec![
        OutboundRequest::get("https://example.com/a").timeout_ms(3000),
        OutboundRequest::get("https://example.com/b").timeout_ms(3000),
    ];
    http::send_all(requests).await
}
```

In native unit tests, drive the handler with `futures::executor::block_on` to check routes, validation and failure handling. Outbound calls on non-Wasm targets return `unsupported_target`. Test real outbound traffic under `cell dev`.

<a id="stream-response"></a>

### Forward an HTTP response without buffering the body

Use `http::send_stream` for a proxy or file download that can decide what to return from the upstream status and headers. It delivers a `StreamResponse` as soon as those are available. Check authorization before contacting the upstream. The example below uses a service-configured source and accepts a complete binary download.

```rust
use cell_sdk::http::{self, OutboundRequest};
use cell_sdk::{Request, Response};

async fn handle(_req: Request) -> Response {
    let Ok(url) = cell_sdk::config::require("DOWNLOAD_URL") else {
        return Response::text(503, "download not configured");
    };
    let upstream = match http::send_stream(OutboundRequest::get(url).timeout_ms(5000)).await {
        Ok(response) => response,
        Err(http::HttpError::Timeout(_)) => return Response::text(504, "upstream timed out"),
        Err(_) => return Response::text(502, "download unavailable"),
    };
    if upstream.status() != 200
        || upstream.headers().get("content-type") != Some("application/octet-stream")
    {
        return Response::text(502, "unexpected download");
    }
    upstream
        .forward(&["content-type", "content-length", "content-encoding", "etag"])
        .with_header("content-disposition", "attachment")
}

cell_sdk::export!(handle);
```

`forward` keeps the upstream status and only the named header fields. Names match case-insensitively and repeated values survive. Pass `&[]` to start with no upstream headers. Use `with_status`, `with_header` or `append_header` on the result. Select fields appropriate to the representation, especially its encoding. Keep cookies, credentials and private upstream errors out of the response. A selected `content-length` lets Cell reject a known oversized body before transmission. Cell controls downstream framing and omits upstream trailers.

A P3 `Response` owns a single-use body and no longer implements `Clone`. For a forwarded response, `is_streaming()` is true and `body()` has no buffered bytes. Dropping the response or replacing the body with `with_body` discards the stream. Inbound requests and outbound uploads still use buffered bytes. Use `request.into_body()` to move a request's bytes into an `OutboundRequest` without another allocation.

Use HTTP/1.1 or newer for streaming. Cell returns 505 for an HTTP/1.0 stream because a connection close alone cannot signal truncation reliably. A slow reader applies backpressure to the upstream.

On runtimes with separate transfer timing, `wall_ms` covers request preparation, Wasm execution, upstream headers and stream admission. A forwarded HTTP body then has up to 30 minutes by default. Waiting for data or for the client to read can time out sooner (10 seconds of inactivity by default). Progress does not reset the total transfer timer. The download keeps its concurrency slot until it completes or stops. Finish application work before returning the response. The transfer gives your handler no additional execution time or compute budget.

Earlier runtimes, including 0.8.0, apply `wall_ms` to the entire download. Check the runtime serving your Cell. Clients and proxies can also impose shorter timeouts. The local `cell invoke` command collects the response and defaults to a 30-second client timeout. Set `--timeout-ms` for a longer test or use a streaming HTTP client for large downloads.

An interruption, timeout, size violation or loss of usage authorization after headers terminates the transfer. Check for a clean end of the HTTP body and verify a digest when available before using or publishing the result. An initial 200 alone cannot prove completion. Use HTTP for large downloads. MCP collects a single tool result under the original `wall_ms` and `max_body_bytes` limits.

To exercise the kit example with a local fixture, start `cell dev --manifest-dir examples/fanout --outbound-allow-cidr 127.0.0.1/32`. Set `CURL_CONFIG` and `CELL_BASE` from the printed curl command, with no trailing slash on the base URL. Set `SOURCE_URL` to a loopback HTTP endpoint serving your fixture. Use a matching SDK, CLI and runtime with streaming support.

```sh
curl --config "$CURL_CONFIG" --fail --get "$CELL_BASE/download" \
  --data-urlencode "url=$SOURCE_URL" --output download.bin
```
