# Publish selected fields from a stream

[Examples](../README.md) · [Transformation guide](../../docs/development.md#sse-transform) · [HTTP handler](src/lib.rs) · [Transformer callback](transform/src/lib.rs) · [API description](_cell/openapi.json)

<a id="ex-net-07"></a>

## EX-NET-07 · Send only usage counts and an end marker

This [synthetic feed](../sse-usage/sample.sse) includes a heartbeat and provider-specific metadata. Each completed block is checked before delivery. The client should receive just the two totals and the completion marker.

Use a clean SDK checkout with the [matching CLI and Rust toolchain](../../docs/development.md#first-setup), `wasm32-wasip2` for the handler and `wasm32-unknown-unknown` for the callback. Start in `examples/sse-transform` without a previous `sse-transform.wasm`. Use a POSIX shell, Python 3, curl and cmp. No provider account is required.

### Inspect the output before serving it

```sh
(cd transform && cargo build --locked --release --target wasm32-unknown-unknown --target-dir ../.cell/transform)
cp .cell/transform/wasm32-unknown-unknown/release/usage_transform.wasm sse-transform.wasm
trial=$(mktemp -d .cell/trial.XXXXXX)
cell replay-sse --transformer sse-transform.wasm --input ../sse-usage/sample.sse \
  --output "$trial/counts.sse" &&
cat "$trial/counts.sse"
```

The summary includes four input blocks. The output should contain only these events, separated by blank lines.

```text
data: {"type":"usage","total_tokens":2}

data: {"type":"usage","total_tokens":7}

data: [DONE]

```

An incomplete event must stop replay. Use a fresh output path for every attempt. The command below should exit with an error and leave `aborted.sse` absent.

```sh
printf 'data: {"increment":6}\n\ndata: {"increment":1}\n' > "$trial/partial.sse"
cell replay-sse --transformer sse-transform.wasm --input "$trial/partial.sse" \
  --output "$trial/aborted.sse"
```

### Check HTTP delivery

1. In a second terminal in this directory, run `python3 ../sse-usage/feed.py`. The [loopback server](../sse-usage/feed.py) prints a temporary address.
2. In a third terminal in this directory, paste its `SSE_SOURCE=...` assignment. Run `SSE_SOURCE="$SSE_SOURCE" cell --json dev --outbound-allow-cidr 127.0.0.1/32`.
3. Back in the original terminal, set `CELL_BASE` and `CURL_CONFIG` from the `ready` event's `url` and `curl_config`. Keep the access file private.

```sh
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/transform" \
  --output "$trial/live.sse" &&
cmp "$trial/counts.sse" "$trial/live.sse"
```

Expect silent comparison success. The temporary files remain under `$trial`. Stop the CLI and fixture with Ctrl-C. Check the source if it returns 502 or 503. A stream can also fail after headers arrive. Treat an interrupted body or missing final marker as incomplete. Avoid replaying a partially delivered request automatically.

For another protocol, adapt [the callback](transform/src/lib.rs), including its end-marker rule. Rebuild and replay representative input before enabling it. Drop unwanted metadata and abort malformed blocks. For unchanged bytes with optional counting, see [observation](../sse-usage/README.md#ex-net-06).
