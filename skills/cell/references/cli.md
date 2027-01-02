<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="commands"></a>

# Development commands

Examples · Call a private route and inspect request settings (`examples/hello/README.md#ex-dev-02`)

Choose the commands you need. For a complete walkthrough, see [Build your first Cell](development.md#first-cell).

```sh
# Choose one. The default is private. Public access allows anonymous local calls.
cell init my-cell
cell init my-cell --auth public

# Build and watch for changes from the root of the application crate.
cell dev

# Select a project from a different working directory.
cell dev --manifest-dir /path/to/my-cell

# Set the local route and loopback address.
cell dev --space local --cell my-cell --bind 127.0.0.1:8080

# Build once and run without watching for changes.
cell dev --no-watch

# Select a local environment file.
cell dev --env-file /path/to/local.env

# Allow outbound calls to a mock service on loopback.
cell dev --outbound-allow-cidr 127.0.0.1/32

# Call the local session over HTTP. The CLI handles authentication privately.
cell invoke /hello -q name=Cell
cell invoke /hello --json

# Send a POST request to the kit's examples/hello project.
cell invoke /echo --body-json '{"message":"hello"}'

# Supply an explicit base URL. Use CELL_ACCESS_SECRET or --secret-env for credentials.
cell invoke /hello --url http://127.0.0.1:18080/local/my-cell

# Discover and call tools through _cell/mcp.
cell invoke --mcp-discover
cell invoke --mcp-list
cell invoke --mcp hello --args '{"query":{"name":"Cell"}}'

# Build and package the project.
cell pack
cell pack --manifest-dir /path/to/my-cell --output /path/to/my-cell.tar.gz

# Print or save the project configuration schema.
cell schema
cell schema --output cell.schema.json
```

If `cell` is missing from `PATH`, use `"$CELL_REPO/bin/cell"`. `--manifest-dir` defaults to the working directory. Use `--cell` to override the name for one command. `dev` listens on loopback by default. Use `--bind` to choose a different address for a LAN preview.

The default `.env` is optional. An explicitly selected environment file must exist. Relative `--env-file` paths start at the project directory. Relative `--output` paths start at the directory where you ran the command.

Set `CELL_ACCESS_SECRET` for authenticated remote `invoke` calls.

`pack` writes `.cell/artifacts/<name>.tar.gz` under the project directory by default. It includes `cell.json`, `module.wasm`, and the full public `_cell/` directory. Keep business credentials in managed settings or a private development file. Packaging runs independently of the current `dev` session and uses existing descriptions without calling a model. A directory named after the skill's front matter is only used for a separate installable skill export.

<a id="invoke-checks"></a>

### Wait for a session and check the handler's status

Examples · Reload a handler and recover from a bad edit (`examples/hello/README.md#ex-dev-05`)

Check `cell invoke --help` for `--wait-ready-ms` and `--expect-status`. After an upgrade, restart `cell dev` with the new version to enable session liveness checks. From the kit root, run `cell dev --manifest-dir examples/hello --json`, then run the following command in a second terminal. The local session supplies the platform credentials. The `/status/401` handler deliberately returns 401.

```sh
cell invoke --manifest-dir examples/hello --wait-ready-ms 120000 --json \
  --mcp hello_status --args '{"path":{"code":"401"}}' --expect-status 401
```

By default, `invoke` and local `resource` commands wait up to 120 seconds for a starting session. They report a missing session immediately. A positive `--wait-ready-ms` also waits for a session to appear, which helps when both processes start together. Set it to `0` to check once. This wait is independent of `--timeout-ms` and never sends a test request or replays the actual call. Explicit `--url` calls and `resource --cloud` skip the local session.

On a first build failure, `dev --json` reports `build_failed` with `previous_generation_serving=false`. On a failed reload, the flag is `true`. If waiting fails, the calling command exits with a nonzero code. In `--json` mode, inspect `name` on stderr. Only parse stdout when a response arrives.

| Error | Meaning |
| --- | --- |
| `DEV_NOT_RUNNING` | No session is running. |
| `DEV_STARTING` | The session is still starting. |
| `DEV_START_FAILED` | Startup failed while waiting. |
| `DEV_READY_TIMEOUT` | The session failed to become ready in time. |
| `DEV_SESSION_STALE` | The session is stale. |

In `invoke --json`, `status` is the outer HTTP status, `business_status` is the handler's status or `null` if no valid handler response arrived, and `ok` records whether the command succeeded. In the example, `status` is 200, `business_status` is 401, and `mcp.is_error` is `true`. The expected status matches, so `ok` is `true` and the exit code is 0. A handler response of 200 would fail this assertion.

- By default, a non-2xx HTTP handler response still yields exit code 0. An MCP tool reporting `isError` yields a nonzero exit code. Use `--fail` to exit with a nonzero code on non-2xx handler responses over either protocol.
- `--expect-status` works with HTTP requests and MCP tool calls. Choose either `--expect-status` or `--fail`. Network failures, platform errors (`x-cell-error`), MCP protocol errors, and tool errors with no handler response always fail. Use `request_id` to correlate diagnostics.

<a id="cli-json"></a>

### Automate with `--json`

Check the process exit code, then parse the appropriate stream. A JSON document can span multiple lines. Keep stderr separate. A script should branch on `name` and fields in `data`. Diagnostic text can change.

| Command | stdout | stderr and exit |
| --- | --- | --- |
| Management and `resource` | A successful result is one JSON document. Some writes include `receipt`. | Exit 0 on success, 1 for an execution error. Read the final JSON error on stderr. |
| `invoke` | A completed call prints one result, including failed status assertions. Check `ok`, `business_status`, `cell_error` and the body. | Exit 1 on a failed assertion or transport/protocol failure. A failure before a response can leave stdout empty. |
| `replay-sse` | A [local callback summary](runtime.md#sse-observer). Check observer `failure` even on exit 0. | Invalid inputs, incompatible modules and [transformation failures](runtime.md#sse-transform) return an error. |
| `dev` | JSON Lines with lifecycle events and optional `sse_finished` observations. Wait for `ready` and check reload outcomes. | Build diagnostics can precede a final error. Stopping a healthy session normally returns 0. |
| `init`, `pack`, `schema` | The project receipt, artifact receipt or schema. `schema --output` writes to a file. | Build diagnostics can precede a final error. |
| `login`, `logout` | Account/session metadata or the local and remote logout results. | Login prints a private approval URL on stderr. Logout can clear local credentials but exit 1 when remote revocation is unconfirmed. |
| Invalid options with `--json` | Empty. | Exit 2 with `INVALID_ARGUMENTS`. Use `--help` or `--version` for human-readable output. |

A full JSON result can include an access secret, invitation link or private metadata. Redirect it to a private file in a trusted terminal, check that the command succeeded, then use `cell receipt FILE --json` to share only selected fields. This offline command reads one JSON document with a management receipt. It can print the phase, status, UUIDs, version numbers, access mode, activation flag and Wasm and description digests. It omits arbitrary request strings, URLs, source metadata, credentials, values and error text. It summarizes a file. Verify the live target separately.

A management error has `name`, `message`, `data`, `status` and `request_id`. The last two are null without an HTTP response. `request_id` is the value of the HTTP `x-request-id` header. The optional `receipt` links [a write to its operation](api-and-mcp.md#operation-receipts). A local usage error and a server rejection are different from an uncertain write.

```json
{
  "name": "OPERATION_PENDING",
  "message": "Confirmation is pending.",
  "status": 503,
  "request_id": "example-attempt-2",
  "data": {"operation_id": "e20d6921-2c40-4974-b48b-5017dbfa1445", "phase": "pending"},
  "receipt": {
    "operation_id": "e20d6921-2c40-4974-b48b-5017dbfa1445",
    "phase": "pending", "request_id": "example-attempt-2", "status": 503
  }
}
```

Never print a full management success document to a shared log. First creation, deployment and explicit credential rotation can return a one-time credential. Keep those receipts private and report only the approved target, release and verification outcome.
