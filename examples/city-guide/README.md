# Build a city guide from several providers

[Examples](../README.md) · [Outbound HTTP](../../docs/development.md#runtime) · [Configuration](../../docs/development.md#environment) · [Handler](src/lib.rs) · [API description](_cell/openapi.json)

<a id="ex-net-03"></a>

## EX-NET-03 · Return useful places when an optional service fails

A visitor wants the nearest attraction. The [local providers](providers.py) supply a synthetic city, three venue records, weather and a landmark. The exchange-rate service deliberately returns 503.

Start with a clean SDK checkout, the [matching CLI and Rust toolchain](../../docs/development.md#first-setup), Python 3 and a POSIX shell. Use `examples/city-guide` in all three terminals.

1. Run `python3 providers.py`. It listens on loopback and writes a temporary file under `examples/.cell/` with all five city service URLs and a proxy for the [fanout example](../fanout/README.md).
2. Run the printed `cell dev` command in another terminal. Keep the entire `--env-file` argument. Omitting it selects live public providers.
3. Run the commands below in a third terminal. Check that health shows `"upstream_mode":"custom"` before searching. The health check itself contacts no providers.

```sh
cell invoke /health --expect-status 200
cell invoke /search --body-json '{"city":"Example Bay","sort":"distance_asc","limit":1}'
cell invoke /search -q 'city=Example Bay' -q sort=distance_asc -q offset=1 -q limit=1
```

Both pages have `total: 2` and `returned: 1`. The first contains Harbor Museum near Pier. Two nearby records describe that same museum. The second contains North Park. The weather reports 19 °C. The exchange-rate failure appears in `upstreams.fx.status`, with no top-level `fx` value. Show the available places and omit the missing rate.

Try a bad filter, an unknown city and an unavailable geocoder.

```sh
cell invoke /search -q category=lake --expect-status 400
cell invoke /search -q city=Missing --expect-status 404
cell invoke /search -q city=Offline --expect-status 502
```

Correct invalid filters or city names before retrying. On 502 inspect `upstreams` and check the provider before retrying. Stop the CLI and then the fixture with Ctrl-C.

For another local dataset, change the synthetic names and coordinates in [providers.py](providers.py) and restart both processes. For live data, use authorized endpoints and remove the loopback exception. Any missing provider URL falls back to that provider's public default. Each search can send the city, keywords and coordinates to external services. Only configure `UPSTREAM_AUTH_TOKEN` if every configured destination may receive it.
