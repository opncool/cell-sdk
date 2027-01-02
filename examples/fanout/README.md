# Fetch several URLs or stream a download

Use the [handler](src/lib.rs) to collect small text responses in order, or to pass one binary body to a client. See the [examples index](../README.md), [runtime guide](../../docs/development.md#runtime) and [API description](_cell/openapi.json).

## Start the local services

Use a clean SDK checkout, the [matching Cell CLI and Rust toolchain](../../docs/development.md#first-setup), Python 3 and a POSIX shell. Run each terminal in `examples/fanout`. No account or external provider is needed.

1. Run `python3 ../city-guide/providers.py`. This [test server](../city-guide/providers.py) prints two lines. It uses a random loopback port and keeps a temporary configuration file under `examples/.cell/`.
2. Run the printed `cell dev` command in a second terminal. It allows requests to the fixture on loopback. Use this exception only for local development.
3. In a third terminal, paste the printed `ORIGIN=...` assignment. Use this terminal for the commands below. For curl, set `CELL_BASE` and `CURL_CONFIG` from the URL and private configuration path printed by `cell dev`. Keep that file private.

To stop, press Ctrl-C in the dev terminal, then in the fixture terminal. Restart both if the port or configuration path changes.

<a id="ex-net-01"></a>

## EX-NET-01 · Keep partial results in input order

The [outbound HTTP APIs](../../docs/development.md#runtime) let you inspect a single response or send a batch. Try one URL, a batch with a missing item, and the same service through a simulated proxy.

```sh
cell invoke /fetch -q "url=$ORIGIN/text/a" --expect-status 200
cell invoke /fanout --body-json "{\"urls\":[\"$ORIGIN/text/b\",\"$ORIGIN/missing\",\"$ORIGIN/text/a\"]}"
cell invoke /fanout --body-json "{\"urls\":[\"$ORIGIN/text/a\"],\"use_proxy\":true}"
```

Expect `body` to be `a` in the first result. The batch returns three results with statuses 200, 404 and 200, in that order. Inspect each item's `ok` field even when the batch returns 200. The proxy returns `proxy:a` and `proxy_used` is true. The fixture checks the POST body without fetching the URL.

If `error_kind` is `DESTINATION_PROHIBITED`, check the address and the printed loopback option. Use `timeout_ms` to bound each request. A transport failure leaves the item status and body null. Retry only safe operations.

To use your own input, replace each URL with a permitted endpoint. This teaching handler accepts caller-supplied destinations. Restrict destinations in your application before sharing it. Leave `PROXY_TOKEN` unset for arbitrary inputs because the handler also attaches it to direct fanout requests. With no `PROXY_BASE_URL`, `use_proxy` falls back to direct GETs.

<a id="ex-net-02"></a>

## EX-NET-02 · Verify a binary attachment

Use [HTTP forwarding](../../docs/development.md#stream-response) when the bytes must survive unchanged. Run with curl and compare the result against the synthetic byte sequence.

```sh
out=$(mktemp -d .cell/trial.XXXXXX) &&
curl --fail --config "$CURL_CONFIG" --get "${CELL_BASE%/}/download" \
  --data-urlencode "url=$ORIGIN/sample.bin" --output "$out/sample.bin" &&
python3 -c 'import pathlib, sys
data = pathlib.Path(sys.argv[1]).read_bytes()
if data != bytes(range(256)) * 256: sys.exit("unexpected download")
print(len(data), "bytes verified")' "$out/sample.bin"
```

Expect `65536 bytes verified`. The response is an attachment with ETag `"sample"`. The fixture's cookie stays upstream. The command leaves the file in the new directory named by `$out`. For another file, replace the URL and use its trusted digest or reference bytes. Treat a failed read or mismatch as incomplete, even after a 200 status.

<a id="ex-net-04"></a>

## EX-NET-04 · Keep overlapping calls separate

The [configuration](cell.json) opts into [safe instance sharing](../../docs/development.md#shared-safe). Each call should retain its own URL and result even if another call finishes first.

```sh
cell invoke /fetch -q "url=$ORIGIN/text/a" --fail &
first=$!
cell invoke /fetch -q "url=$ORIGIN/text/b" --fail
wait "$first"
```

The response for `/text/a` must contain `a`, and the response for `/text/b` must contain `b`. Completion order can vary. The runtime chooses whether to reuse an instance. Two successful calls alone cannot tell you which mode ran. Try distinct inputs for your service and keep all request state local. If results cross calls, disable `shared_safe` while fixing the state leak.

<a id="ex-net-05"></a>

## EX-NET-05 · Check a transfer budget

The sample file in EX-NET-02 fits the default limit. The fixture also serves a file one byte over 4 MiB. Inspect the response before increasing [transfer limits](../../docs/development.md#hosted-http-limits).

```sh
curl --config "$CURL_CONFIG" --get "${CELL_BASE%/}/download" \
  --data-urlencode "url=$ORIGIN/too-large" --include
```

Expect HTTP 502, `X-Cell-Error: RESPONSE_TOO_LARGE` and `max_stream_bytes` of 4194304. For your own file, compare its encoded length to the effective limit. If the size is appropriate for the plan, set an explicit `limits.max_stream_bytes` in [cell.json](cell.json) and retest.

Local calls do not affect an account. For a separately authorized hosted application, use `cell me --json` as the Owner to check the monthly totals after settlement. Two complete 65,536-byte downloads with empty upstream GET bodies account for 131,072 response bytes. Other traffic on the same account also counts. The egress total already includes outstanding reservations.
