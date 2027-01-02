<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="runtime"></a>

# Runtime behavior

Examples · Return buffered JSON with synchronous WASI 0.2 (`examples/portable/README.md#ex-dev-07`) · Call multiple origins and keep partial results in order (`examples/fanout/README.md#ex-net-01`) · Combine city data when one provider fails (`examples/city-guide/README.md#ex-net-03`)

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

Examples · Forward and compare a binary attachment (`examples/fanout/README.md#ex-net-02`)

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

<a id="sse-observer"></a>

### Read usage from a forwarded event stream

Examples · Observe a stream without changing the wire bytes (`examples/sse-usage/README.md#ex-net-06`)

Local and hosted P3 applications choose how to handle each response. No per-Cell enrollment or server setting is required on a runtime that supports these interfaces. For plain forwarding, omit both callback features and callback modules. A component can bind one callback kind and still use `forward` for other responses. Packaging a callback adds work when the runtime loads the component. Forwarding does not invoke it.

Use `forward` when the application only needs to relay bytes. For best-effort usage statistics, a P3 application with the `sse` SDK feature can choose `stream.observe_sse(&["cache-control"])` after checking the upstream headers. This consumes a single unread response and keeps the original content type, selected headers and wire bytes. It accepts HTTP 200 with a single `text/event-stream` content type and no `Content-Encoding`. Handle other statuses explicitly. A refused handoff returns an SDK error before transmission. Use direct HTTP for streaming.

**Try it offline.** Start in `examples/sse-usage` in the SDK checkout. Use a CLI with `cell replay-sse` and Rust toolchains with the `wasm32-wasip2` application and `wasm32-unknown-unknown` callback targets. The second target is only needed to build the callback. Run the build from the observer directory so Cargo uses its memory and export settings.

```sh
(cd observer && cargo build --locked --release --target wasm32-unknown-unknown --target-dir ../.cell/observer)
cp .cell/observer/wasm32-unknown-unknown/release/usage_observer.wasm sse-observer.wasm
cell replay-sse --observer sse-observer.wasm --input sample.sse
cell pack
```

Expect three data events. The final snapshot replaces the earlier increment and reports 3 input tokens, 4 output tokens and 7 total. Replay reads a local, uncompressed body without HTTP headers. It has its own 30-second processing deadline, 320 MiB input limit and computation budget. Live requests run within the Cell's actual budgets.

**Compare both HTTP paths.** In one terminal run `python3 feed.py` in the same example. In a second, set `SSE_SOURCE` to the printed loopback URL and run `cell --json dev --outbound-allow-cidr 127.0.0.1/32`. Use `curl_config` and `url` from the `ready` event as `CURL_CONFIG` and `CELL_BASE`. Keep the access file private. In another terminal run these commands in the example directory.

```sh
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/observe" > .cell/observed.sse
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/forward" > .cell/forwarded.sse
cmp sample.sse .cell/observed.sse
cmp .cell/forwarded.sse .cell/observed.sse
```

Only `/observe` produces a best-effort `sse_finished` development event. Match `request_id` to `X-Request-Id`. Check the transfer `outcome` separately from `observation.quality`. A confirmed final count is `reported`, an unconfirmed count is `partial` and a missing count is `unknown`. Absent numbers are null. A refusal without usage remains unknown. Inspect `failure` and `incomplete_event` even if HTTP completed. The development event queue is bounded. Reconcile important counts against the provider.

**Adapt the example.** Use `cell-sdk` with `default-features = false` and only `sse-callback` in the separate observer crate. Export a synchronous `fn(Event<'_>, &mut State) -> bool` with `cell_sdk::export_sse_observer!`. Each call receives one complete data event. Read `Event::block()` for the normalized block or iterate `Event::fields()` before consuming the event with `Event::data()`. This joins data lines with LF, reusing the callback input even for large events. Comment-only blocks and a final unterminated block do not trigger calls. Interpret snapshots, increments, refusals and end markers in your callback. The sample treats `[DONE]` as confirmation. Other protocols can use different rules.

Use the three optional token counts, `final_usage` and 32 scratch bytes for state between events. Counts range from zero through 2^53 - 1 and become immutable after confirmation. Keep the callback import-free. The CLI validates the module (up to 512 KiB, at most three 64 KiB memory pages) and binds `sse-observer.wasm` to the HTTP component. Rebuild and copy it after editing the callback, before running `dev` or `pack`. The CLI consumes the compiled callback. Existing projects without this import keep their original workflow.

An event block including normalized line endings must fit 96 KiB. Each callback has a short computation limit. Only a successful handoff takes a share of the existing execution budget, up to half the unused amount. If the callback returns false, traps or runs out of resources, observation stops and the original response can continue. A client disconnect may leave the last delivered block unobserved. The callback cannot edit, veto or replay output. Hosted observation does not add usage fields to the HTTP response.

<a id="sse-transform"></a>

### Transform one event at a time

Examples · Replace events without leaking the originals (`examples/sse-transform/README.md#ex-net-07`)

Use this path when the client must receive selected fields from each completed block. The `examples/sse-transform` application publishes only synthetic usage counts and an end marker. It needs the `sse-transform` SDK feature and its own `sse-transform.wasm`. Build the callback before `cell dev` or `cell pack`. For a hosted release, set `SSE_SOURCE` to an allowed upstream address reachable from the Cell. The loopback fixture below is for local testing.

**Try the same input.** Start in `examples/sse-transform`. Build the separate callback with the same Rust targets as the [usage example](#sse-observer). The output path must be new. The CLI publishes it only after successful replay.

```sh
(cd transform && cargo build --locked --release --target wasm32-unknown-unknown --target-dir ../.cell/transform)
cp .cell/transform/wasm32-unknown-unknown/release/usage_transform.wasm sse-transform.wasm
cell replay-sse --transformer sse-transform.wasm --input ../sse-usage/sample.sse --output .cell/counts.sse
cat .cell/counts.sse
```

Expect two count events with totals 2 and 7, followed by `[DONE]`. The summary counts all four input blocks, including the dropped heartbeat. To test HTTP, run `python3 ../sse-usage/feed.py` and start `cell --json dev --outbound-allow-cidr 127.0.0.1/32` in the transform example with the printed `SSE_SOURCE`. Use the new access file and base URL from this process. Fetch `/transform` and compare the completed response with the replay output.

**Decide before delivery.** Call `stream.transform_sse(&[])` only on an eligible unread response. Handle status and handoff errors without sending an unchecked upstream body. The `sse-callback` crate exports `fn(Event<'_>, &mut State, &mut Output) -> Action` with `cell_sdk::export_sse_transformer!`. Count upstream usage before replacement. A decision covers the entire block, including comments, empty blocks and metadata.

| Action | Result |
| --- | --- |
| `Pass` | Send the original block byte for byte. Check the entire block before passing it. |
| `Replace` | Discard all original fields. Emit the UTF-8 payload in `Output` as one `data: ` field per line. LF separates lines. CR is rejected. |
| `Drop` | Send nothing for this block. Silent input cannot extend the output idle timeout. |
| `Abort` | Terminate this stream. No fallback sends the original block. |

Use `std::fmt::Write` and `write!(out, ...)` to format directly into `Output`, or call `out.append(bytes)` and check its boolean result. Edit pending bytes with `out.as_bytes_mut()`. Each call starts with empty output. A failed write aborts the block, even if the handler attempts to pass it through.

For small replacements the first 2 KiB fit in the callback's existing memory. Larger results can allocate a temporary buffer. Keep other allocations small. Growing Wasm memory makes that instance ineligible for reuse and can increase processing cost on every event. Input, code data, stack and temporary allocations must fit the same three pages.

Input and output each have a byte limit. A replacement with framing must fit 96 KiB. The host removes stale length, range, validator and digest headers and sets `Cache-Control: no-store`. Invalid output, a truncated block at EOF, a trap or an exhausted budget interrupts the stream. The connection can close before headers or after an HTTP success status. Completed earlier blocks cannot be withdrawn. Never retry automatically after output begins. Check the client read result and the final event. Buffer a response when approval depends on its entire contents.
