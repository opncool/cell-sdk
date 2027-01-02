# Hello over HTTP and MCP

[Example index](../README.md) · [Handler](src/lib.rs) · [API](_cell/openapi.json) · [Caller skill](_cell/SKILL.md)

Use a writable checkout of the **development kit** with its matching `cell`, Rust toolchain and Wasm target. Run commands in `examples/hello` in a POSIX shell. For native Windows see [setup](../../docs/development.md#platforms). Everything here stays local. Use a fresh copy, since builds and development sessions create `target/` and `.cell/`.

<a id="ex-dev-01"></a>
## EX-DEV-01 · Make a new service

To create your own service with the SDK from this kit, run this block from the **kit root**. Use a new destination. The generated tool is `hello`, while the checked-in handler below uses `hello_message`.

```sh
cell --version
cell init my-cell --sdk-path "$PWD/crates/cell-sdk" &&
(cd my-cell && cargo test)
```

The initializer creates source, a manifest, a pinned toolchain, configuration and descriptions. The first test run resolves dependencies. Choose a fresh directory on conflict, leaving existing files intact. Change the greeting in `my-cell/src/lib.rs` and follow [the first service walkthrough](../../docs/development.md#first-cell). To let a coding agent work locally, give it the [development skill](../../skills/cell/SKILL.md), the kit version and a concrete result to test, for example returning the name `Ada` through both interfaces. Keep the session local.

<a id="ex-dev-02"></a>
## EX-DEV-02 · See what reaches the handler

From **examples/hello** start the bundled application. The file below contains only demo input. Use a dedicated file for your own settings.

```sh
cargo test --locked
(umask 077 && set -C && printf 'GREETING=kit\n' > .env) &&
cell dev --env-file .env
```

Keep that terminal open for the next three examples. In another terminal in the same directory, run

```sh
cell invoke /hello --wait-ready-ms 30000 --expect-status 200 --json
cell invoke /echo --body-json '{"message":"ping"}' --expect-status 200 --json
```

Expect `body.message` to be `hello from cell`. The echo returns the submitted JSON as text in `body.body` and `kit` in `body.env.GREETING`. Replace `ping` with a non-sensitive value. The echo includes request headers, so do not send sensitive headers or publish this demo as a general proxy. Plain HTTP without a credential returns 401. If no session is found, check the working directory and the first terminal. See [commands](../../docs/development.md#commands) and [environment selection](../../docs/development.md#environment).

<a id="ex-dev-03"></a>
## EX-DEV-03 · Call a tool and check business status

```sh
cell invoke --mcp-list
cell invoke --mcp hello_echo_post --args '{"body":{"message":"ping"}}' --expect-status 200 --json
cell invoke /status/418 --expect-status 418 --json
```

The tool's `structuredContent.body` echoes the same POST as HTTP. Compare the decoded payload, since request IDs vary. Replace the body and keep its wrapper for MCP. Try expecting 200 for the last call. The CLI exits unsuccessfully because the handler returned 418. Check `business_status`, `cell_error` and `mcp.result.isError` separately. For a different failure, run `cell invoke --mcp hello_status --args '{}' --json`. The missing required path parameter stops dispatch. Expect a nonzero exit, HTTP 200 for the transport, `mcp.result.isError` true and a null `business_status`. See [MCP clients](../../docs/development.md#mcp-transport) and [machine output](../../docs/development.md#cli-json).

<a id="ex-dev-04"></a>
## EX-DEV-04 · Verify a caller skill before use

With the session running, copy the **loopback base URL** printed by `cell dev`, including its Space and Cell path. You need curl and Python 3. No credential is needed for the default discovery settings.

```sh
printf 'Local base URL? '
read -r BASE
OUT=$(mktemp -d) &&
curl -fsS "${BASE%/}/.well-known/agent-skills/index.json" > "$OUT/index.json" &&
curl -fsS "${BASE%/}/_cell/skill.zip" > "$OUT/skill.zip" &&
python3 check_skill.py "$OUT/index.json" "$OUT/skill.zip"
```

[The checker](check_skill.py) prints the SHA-256 digest only when the archive matches the index. It does not install or execute the contents. Use your own trusted Cell URL for another service. A digest confirms byte consistency, not trust in the issuer. On mismatch, obtain a fresh pair from the same release. Remove your temporary downloads after review. See [discovery and visibility](../../docs/development.md#self-description).

<a id="ex-dev-05"></a>
## EX-DEV-05 · Try a change without losing a working handler

In a disposable copy, change `hello from cell` in [the handler](src/lib.rs) to `hello Ada`. Wait for the reload, then invoke `/hello` again. An invalid Rust edit should report a failed build while the last successful version still answers. Repair the edit, update the tests and the caller description when the contract changes, and verify both HTTP and MCP again. Press Ctrl+C in the first terminal. The following check should now report no active session.

```sh
cell invoke /hello --wait-ready-ms 0
```

For a single build, use `cell dev --no-watch`. See [reloading](../../docs/development.md#examples) and [readiness](../../docs/development.md#invoke-checks).

<a id="ex-dev-06"></a>
## EX-DEV-06 · Inspect the package boundary

In a fresh copy or after restoring a valid description, use a new output directory.

```sh
OUT=$(mktemp -d) &&
cell schema --output "$OUT/schema.json" &&
cell pack --output "$OUT/hello.tar.gz" --json > "$OUT/pack.json" &&
tar -tzf "$OUT/hello.tar.gz"
```

Expect `module.wasm`, `cell.json` and the files under `_cell/`. Keep the receipt with the package. Compare the effective settings in the packed configuration, since packaging can add defaults such as `cors: false`. No local settings file or session credentials belong in the archive. Compare changes to [cell.json](cell.json) with the schema. Repair missing or invalid OpenAPI and skill files before repacking. To use a different service, run these commands in its project directory. See [project configuration](../../docs/development.md#project-config) and [packaging](../../docs/development.md#commands).
