# A synchronous WASI 0.2 service

[Example index](../README.md) · [Runtime](../../docs/development.md#runtime) · [Source](src/lib.rs) · [API](_cell/openapi.json)

<a id="ex-dev-07"></a>
## EX-DEV-07 · Serve a buffered JSON response

Use this when your component must implement the standard WASI 0.2 HTTP proxy interface. The [manifest](Cargo.toml) selects only `json` and `p2`. Keep `shared_safe` false. The handler returns synchronously and does not use managed storage.

With the [matching CLI and Wasm target](../../docs/development.md#platforms), run `cell dev --no-watch` from `examples/portable`. In a second terminal in the same directory, try

```sh
cell invoke /greet -q 'name=Ada L' --expect-status 200 --json
cell invoke /greet --expect-status 400 --json
cell invoke /greet -X POST --expect-status 404 --json
```

Expect `{"name":"Ada L"}` in the first body. Change the name to try another query. An empty name is invalid. This route only accepts GET. If compilation reports conflicting targets, compare the dependency features with the manifest. The target triple is `wasm32-wasip2` for both SDK modes. Stop the local session with Ctrl+C. Only local build and session files are created.
