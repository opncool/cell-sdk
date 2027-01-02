# Read a counter through WIT

[Example index](../README.md) · [Resource interfaces](../../docs/development.md#resource-interfaces) · [Source](src/lib.rs) · [API](_cell/openapi.json)

<a id="ex-dev-08"></a>
## EX-DEV-08 · Compare a command-line write with a component read

The application generates bindings from the development kit's `resources.wit` and imports the `application` world directly. The handler reads one fixed Space key. It waits asynchronously for 25 ms and retries **once** only when the first read reports an absent key. The [Checkout example](../checkout/README.md#ex-data-02) uses the typed SDK instead.

Use the [matching kit and CLI](../../docs/development.md#platforms) with local storage. From a **fresh copy** of `examples/wit-counter` run `cell dev --no-watch`. In another terminal there, run

```sh
cell invoke /count --expect-status 404
printf '%s' '{"key":"sample/count","value":37,"if_absent":true}' | cell resource kv set --input -
cell invoke /count --expect-status 200 --json
```

The second response body should contain `{"count":37}`. Change 37 to another integer in a fresh copy. Zero is a valid count. A non-integer yields 422. A failed read yields 503. On a create conflict, inspect the existing entry with `cell resource kv get` using the same key as JSON input before deciding whether to replace anything.

Ctrl+C stops the session and leaves local records under `.cell/`. Do not attach `--cloud`. The resource commands in this example address local storage only.
