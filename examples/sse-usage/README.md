# Count usage while preserving an event stream

[Examples](../README.md) · [Observer guide](../../docs/development.md#sse-observer) · [HTTP handler](src/lib.rs) · [Observer callback](observer/src/lib.rs) · [API description](_cell/openapi.json)

<a id="ex-net-06"></a>

## EX-NET-06 · Check the counts and the original bytes

Use an observer to record provider usage without changing what the client sees. The [synthetic stream](sample.sse) contains a heartbeat, an increment, a snapshot spanning two data lines and a completion marker. No provider account is needed.

Start in `examples/sse-usage` in a clean SDK checkout with the [matching CLI and Rust toolchain](../../docs/development.md#first-setup). The handler needs `wasm32-wasip2`. The separate callback needs `wasm32-unknown-unknown`. Use a POSIX shell, Python 3, curl and cmp for the HTTP comparison.

### Replay a local recording

Run the callback build inside `observer` to use its Wasm settings. Start without a previous `sse-observer.wasm`.

```sh
(cd observer && cargo build --locked --release --target wasm32-unknown-unknown --target-dir ../.cell/observer)
cp .cell/observer/wasm32-unknown-unknown/release/usage_observer.wasm sse-observer.wasm
cell replay-sse --observer sse-observer.wasm --input sample.sse
```

Expect three data events and `quality` of `reported`. The snapshot replaces the earlier increment, leaving 3 input, 4 output and 7 total tokens. The sample protocol treats `[DONE]` as confirmation.

Try a second recording whose last block lacks the terminating blank line.

```sh
trial=$(mktemp -d .cell/trial.XXXXXX)
printf 'data: {"increment":6}\n\ndata: {"increment":1}\n' > "$trial/partial.sse"
cell replay-sse --observer sse-observer.wasm --input "$trial/partial.sse"
```

Expect `partial`, a total of 6 and `incomplete_event: true`. Keep uncertain counts separate from confirmed usage. Missing counts remain unknown.

### Compare live paths

1. Run `python3 feed.py` in this directory. The [fixture](feed.py) prints a temporary loopback address.
2. In a second terminal in this directory, paste the printed `SSE_SOURCE=...` assignment. Run `SSE_SOURCE="$SSE_SOURCE" cell --json dev --outbound-allow-cidr 127.0.0.1/32`.
3. In a third terminal in this directory, set `CELL_BASE` and `CURL_CONFIG` from `url` and `curl_config` in the `ready` event. Keep the credential file private.

```sh
capture=$(mktemp -d .cell/trial.XXXXXX)
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/observe" \
  --dump-header "$capture/headers" --output "$capture/observed.sse" &&
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/forward" \
  --output "$capture/forwarded.sse" &&
cmp sample.sse "$capture/observed.sse" &&
cmp sample.sse "$capture/forwarded.sse"
```

Both comparisons should succeed silently. Match `X-Request-Id` in the captured headers to the observer's `sse_finished` event in the dev terminal. Check that the transfer is `complete` and the count is 7. Plain forwarding skips the callback. Development events are best effort, so use the provider's own record to reconcile important totals. Stop both processes with Ctrl-C. Captures remain in the new temporary directories.

A 503 means the source is missing. A 502 can mean the stream is unavailable or unsuitable for observation. Check the URL and uncompressed `text/event-stream` response. To use your own protocol, adapt [the callback](observer/src/lib.rs), rebuild the module and replay a sanitized body without HTTP headers. Use [transformation](../sse-transform/README.md#ex-net-07) when clients should see only selected data.
