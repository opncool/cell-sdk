<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="management-api"></a>

# Cell management API and platform MCP

Examples · Inspect scoped cloud storage (`examples/cloud/README.md#ex-ops-09`)

The public management API defaults to `https://api.cell.cool`. Select a trusted endpoint with `--api-url` or `CELL_API_URL` before login. The browser uses the account cookie with Origin and CSRF verification for writes. CLI sessions use a Bearer credential over HTTPS. Keep credentials in the transport. A runtime access secret and an application user's session cannot authorize platform management.

Every response includes `x-request-id` for correlation. The [CLI](cli.md#cli-json) exposes it as `request_id` in structured errors and write receipts.

### Space roles and sessions

Owner manages members, invitations and whole-Space suspension/resumption. Editor manages resources and configuration. Viewer can inspect schemas, logs and configuration metadata. Business records, configuration values, file contents and download links require data access. Configuration lists for a Cell contain only its own entries. Check the Space list separately for inherited keys. All roles manage their own account, browser sessions and CLI sessions. Only an Owner manages Space deletion. The server checks current membership for direct HTTP and MCP calls as well as CLI/Web operations; no permission-scope selector or manually created API Token is needed.

`POST /auth/cli/requests` starts browser approval, followed by a proof-bound one-time `/auth/cli/exchange`. Ordinary automation uses the independently revocable account session saved by the CLI. Never put credentials, invitation links, secret values or session files in logs, repositories or artifacts.

List personal sessions with `GET /auth/sessions` and revoke one with `DELETE /auth/sessions/{id}`. Use `POST /auth/sessions/revoke` with `{"confirm":true,"application_id":"<UUID>"}` for one sign-in application or `{"confirm":true,"all":true}` for all devices. The current session can be affected. The CLI commands `cell sessions list` and `cell sessions revoke <SESSION_ID>` target CLI sessions.

Use stable Space UUIDs for management. The hosting and collaboration routes that resolve a Space name accept its current name as an alias. Use the UUID for deletion, restoration, permanent cleanup and Realm bindings. Application sign-in under `/applications/{space}/auth/*` uses the current Space name. A renamed or reused name may identify a different deployment. The authenticated account and the resolved Space must match the grant. `GET /spaces/{space_id}/hosting` returns its hosting state.

#### Regional requests (preview)

On an API that supports [regional Spaces](cloud.md#cloud-regions), `GET /regions` returns `items` with `id`, `name`, `run_domain` and `accepting_new`. A region can keep serving existing Spaces while creation is paused. Only use regions listed by that endpoint.

Send one `X-Cell-Region` header with the selected ID on Space requests, uploads, invitations, resource transfers and related platform MCP calls. Omission selects `run`. Explicitly selecting an invalid or unavailable region fails. Match the returned Space UUID, `region`, `run_domain` and `run_url_base` before using a target. Keep the same region on subsequent pages and receipt checks. A name in another region can refer to a different owner. Do not retry a failed write against it.

For `/applications/{space}/auth/*`, keep the region through discovery, login, callback, session checks and revocation. Set it explicitly on the management API request. Send business calls to the Space's returned runtime origin. See [application identity](identity.md#application-identity) for the preview SDK settings.

<a id="operation-receipts"></a>

### Verify a management write

Examples · Publish privately and recover a missing receipt (`examples/cloud/README.md#ex-ops-03`)

An HTTP request ID identifies one attempt. An operation ID identifies work that may continue after a disconnect. Save the endpoint, account, region, Space UUID, intended change and available IDs privately. A read or a request rejected before admission can have no operation ID.

| Surface | Where to look |
| --- | --- |
| HTTP | Response status and `x-request-id`. For a tracked write, inspect `x-operation-id` and `x-operation-phase`. Errors can include `data.operation_id` and `data.phase`. |
| CLI | A tracked result includes `receipt.status`, `receipt.request_id`, `receipt.operation_id` and `receipt.phase`. A pending or unreadable write fails. See [stdout, stderr and exit codes](cli.md#cli-json). |
| Platform MCP | Read `result.isError` and `result.structuredContent`. Its `status` describes the delegated HTTP call. Check `request_id`, optional `operation_id` and `phase`, and `body`. A JSON-RPC error has no tool result. |
| Follow-up | Use `GET /identity-operations/{operation_id}`, MCP `operation_get` or `cell --region <REGION> operation <UUID> --json` with the original account or authorized token. The status query itself can succeed while the returned phase remains pending. |

- `done` means the management operation completed. Verify the active release, version or business postcondition separately. `confirmed` indicates a completed identity revocation. For logout require both `status=confirmed` and `revoked=true`. Use another active personal session to check a revoked session.
- `rejected` means the operation was rejected. Inspect the original error. On `VERSION_CONFLICT` or `RESOURCE_MODIFIED`, reload the current version before deciding on a new write.
- HTTP 202, `pending`, `accepted` or `OPERATION_PENDING` means confirmation is outstanding. Honor `Retry-After` when checking status. Stop after a bounded wait and retain the IDs.
- `unknown`, `OUTCOME_UNKNOWN` or a disconnected request leaves the outcome unconfirmed. If there is no operation ID, check the target or a unique business key. An unkeyed remote resource write can lose its terminal receipt after 24 hours. A lookup returning 404 cannot prove the write failed.

#### Recover when the first response is lost

Before `space create`, `cell create` or `deploy` sends a write, the CLI saves the key beside the selected profile in `<config-file>.intents/`. It generates a key when omitted. An unwritable directory stops the write. Protect this directory like the profile. It holds the target, a timestamp and non-secret checksums, never the credential or response. Keep records until you have verified the outcome. Remove only records you no longer need for investigation.

On a lost response, find `intent_id` in the CLI error or list local records after restarting. A confirmed response has `receipt.intent_id`. Use the original API, account and region. A saved intent records an attempt, even when the server never received it.

```sh
cell --region "${REGION:?}" operation --list-intents --json
# Set INTENT_ID to the original local reference after checking the target and digests.
cell --region "$REGION" operation --intent "${INTENT_ID:?}" --json
```

With only the original key, use `cell --region "$REGION" operation --kind effect --idempotency-key "$WRITE_KEY" --json`. Use `space-create` for `POST /spaces`. Use `effect` for Cell creation, deployment or a keyed cloud resource write. The HTTP equivalent is `GET /identity-operations/by-key/{kind}` with exactly one `Idempotency-Key` header. Keep the key out of URLs. Use the same token if the original scope was token-bound. A successful lookup returns only `operation_id`, `phase`, `kind` and `space_id`. It cannot submit work or recover credentials.

After `done` read the resource again. For a deployment compare the Cell, active release or staged history, URLs and both digests with the privately saved intent. On a conflict, a 404 or any mismatch, stop and inspect the original action. A missing record is inconclusive. If a new Cell is live but its one-time credential was lost, get approval to invalidate it and privately run `cell --region "$REGION" secret rotate --space "$SPACE_ID" --cell "$CELL"`. Store the replacement and verify consumers. Do not recreate a Cell or rotate a credential merely to check the outcome.

#### Supply an idempotency key

`POST /spaces`, Cell creation, release upload and tracked cloud resource writes accept `Idempotency-Key`. Choose a fresh opaque key of 1 to 128 printable, non-whitespace ASCII characters for one intent. Never use a credential as the key. For resource writes the key belongs to one account and region. Keep the credential scope, Space, path, query, body and key together. A changed request with the same key can yield `IDEMPOTENCY_KEY_CONFLICT`.

A nonempty `batch/execute` or `transaction/atomic` containing only supported reads uses normal data permissions without a write receipt. Keep the original key for any mixed batch that includes a write. After authorization, this example increments a **test** counter once. Supply the verified region, Space UUID and a new operation key. Local calls omit `--cloud` and do not accept the flag. Read-only queries, plans, status lookups, stream transfers and intermediate transaction steps do not accept an explicit key. For a schema change or file transfer, retain the original submission or upload ID as well.

```sh
printf '%s' '{"key":"demo/views","delta":1}' |
  cell --region "${REGION:?}" resource kv incr --cloud --space "${SPACE_ID:?}" \
    --idempotency-key "${WRITE_KEY:?}" --input - --json
```

Check the receipt and read the counter before taking another action. Repeating an admitted resource write can return `OPERATION_PENDING` or HTTP 409 `OPERATION_CLOSED` with the original phase. A replay of some creation or deployment operations returns the saved result with `Idempotency-Replayed: true`. Do not assume a replay returns the original bytes or credential. Never switch region or generate a new key to bypass an uncertain result.

Scoped API tokens remain available with `token:manage`. List them with `GET /tokens`, create one with `POST /tokens` (201) and revoke it with `DELETE /tokens/{token_id}`. Save the credential at issuance. Issuance replay returns 409 `TOKEN_ALREADY_ISSUED`. Revoke a lost credential before requesting another. Replaying Cell creation also omits the original secret.

#### Deploy and switch a release over HTTP

Send `X-Cell-Region` and use the reviewed Space UUID in `/spaces/{space}/cells/{cell}`. Inspect the Cell with GET. The release list under `/releases` includes immutable release IDs and sequences.

| Request under the Cell path | Required conditions |
| --- | --- |
| `POST /releases` with `Content-Type: application/gzip` | Send the output of `cell pack`. Omitting all target parameters requires an unused name. Publication creates a private Cell. An update requires the query parameters `cell_id`, `expected_version` and `expected_auth_mode`, including for a pre-created Cell. Use `activate=false` to stage either kind. |
| `POST /activate` or `POST /rollback` | Send a JSON object with `cell_id`, `expected_version`, `expected_release_id` and `version_seq`. Verify the release belongs to this Cell. |
| `DELETE` on the Cell path | Pass `cell_id` and `expected_version` as query parameters. This takes the Cell offline and retains history. |

The expected version is the reviewed `cell.config_version`, distinct from the immutable release sequence. Check `CELL_ALREADY_EXISTS` and `VERSION_CONFLICT` before considering a new change. A successful upload returns `cell`, `release`, `activated`, `public_url` and `mcp_url`. Match the Space, Cell, access mode, both digests and activation choice. When activated, both the release ID and sequence must match the active ones. Verify the live behavior separately.

#### Manage scoped application data

Use the [data scope guide](storage.md#user-storage) for SDK handles and local development. An authorized Space data operator can POST to `/spaces/{space_id}/resources/users/list` or `/spaces/{space_id}/resources/workspaces/list` with optional `realm_id`, `query`, `page_index`, `page_size` and a matching `user_id` or `workspace_id`. Each directory returns a page of active targets with the Realm ID, target ID, name and status.

Under the same `/spaces/{space_id}/resources` prefix, use `/users/{realm_id}/{user_id}/{resource}/{action}` for a single account or `/workspaces/{realm_id}/{workspace_id}/{resource}/{action}` for a team. Scoped operations check current authorization and target availability, and record an audit event. Shared data and schema operations use `/{resource}/{action}`. Manage application identity separately. A Realm grant alone gives no access to business records.

#### Space deletion and account closure

Use a personal session for these HTTP operations. Web writes include the current CSRF token. Identify each Space by its stable UUID. A Space deletion affects all members’ work there. Closing an account has separate confirmation and scope.

Read `GET /spaces/{space_id}` for `lifecycle` (`active`, `recovery` or `cleaning`), `deletion_id`, `deletion_requested_at`, `deletion_due_at`, `deletion_action` and `cleanup_error`. The timestamps are RFC 3339. An outstanding action (`stop`, `restore`, `purge`) identifies an operation awaiting confirmation. Refresh the original Space after an uncertain response. A stale deletion ID yields 409 `SPACE_DELETION_CONFLICT`.

| POST endpoint | JSON body | Result |
| --- | --- | --- |
| `/spaces/{space_id}/deletion` | `{"confirm":true}` | The first request starts a 168-hour recovery period. Repeating it preserves the deadline. |
| `/spaces/{space_id}/deletion/restore` | `{"deletion_id":"<current UUID>"}` | Restore the original Space and previous hosting state before the deadline. |
| `/spaces/{space_id}/deletion/purge` | `{"deletion_id":"<current UUID>","confirm":true}` | End recovery immediately. The response indicates cleaning. Ownership and name stay reserved until all cleanup is confirmed. |
| `/auth/account/close` | `{"account_id":"<current account UUID>","confirm":true}` | A successful `{"ok":true}` ends all sessions immediately. Personal profile and sign-in identities are removed. Contributions to others’ Spaces remain. |

The three Space operations return the updated Space. Recovery and early permanent deletion require a confirmed stop. Expiry enters cleaning even if the worker is delayed. After a restore, any new deletion uses a new ID. The same name may later designate a different Space.

Check `GET /auth/owned` before closing an account. Resolve every entry in `spaces` and `realms`. Transfer or delete application Realms in **Account settings → Realms**. Contact the platform administrator if `realms` contains `platform_realm_id`. Owned Realms yield 409 `OWNERSHIP_BLOCKED`.

Account closure requires verification in the last ten minutes. On `REAUTHENTICATION_REQUIRED`, verify again in the browser and authorize a fresh CLI login if using the CLI. A 409 `ACCOUNT_OWNS_SPACES` returns `data.spaces` with blocking Spaces, including those awaiting cleanup. A rejected request is never queued. After all owned Spaces are gone, the account stays active until a separate confirmed request. Membership in others’ Spaces does not block closure.

<a id="pagination"></a>

### Follow the right pagination contract

Examples · Correlate logs, quota and audit events (`examples/cloud/README.md#ex-ops-07`)

All page indexes start at zero. Keep the same identity, region, filters and ordering between pages. Insertions and deletions can change later pages.

| List | Input | Continue or stop |
| --- | --- | --- |
| Management GET lists such as Spaces and Cells | Query parameters `page_index`, `page_size` (1–100, default 20) and endpoint-specific `order_by`, e.g. `name.asc`. In platform MCP, supply sort clauses as an array. | `Paged<T>` returns `items`, `page_index`, `page_size`, `total_items` and `total_pages`. Stop when `page_index + 1 >= total_pages`. |
| Application Workspaces, members and invite history | POST the list action with top-level `page_index`, `page_size` (1–100, default 20) and `order_by` as an array. | The response includes exact totals. Use the supported [Workspace sort fields](identity.md#application-workspaces). |
| Tables `query` and Documents `list` | JSON body `pos` with `page_index`, `page_size` (1–1000, default 50) and `order_by` as an array. | Default requests include exact totals. For top-level `no_total: true` or SDK `browse` follow `has_more`, without totals. Checkout's HTTP endpoints choose this lighter mode by default. |
| Standard KV, capacity KV and Files | POST `prefix` and `page_size`. For Files, `list_dir(prefix, after, page_size)` uses `delimiter: "/"`. Directory entries are grouped before paging and have `{"prefix":"photos/"}`. Other entries are file metadata. Keep scope, prefix and delimiter fixed. Pass `next` unchanged as `after` on the next request. | Stop when `next` is absent or null. A capacity page can contain no live values while a continuation remains. |
| Runtime and business logs | Set `limit` (1–500) and a time range. | Pass `next_cursor` unchanged as `cursor` with the same filters. Stop when no continuation remains. |

For a counted query, send `{"name":"inventory","pos":{"page_index":0,"page_size":20,"order_by":["sku.asc"]}}` to `tables/query`. To browse the same order, add `"no_total":true` alongside `pos`. Follow [the runnable queries](data-models.md#tables-query-example).

### Errors, logs and configuration

- Time-series logs (`GET /spaces/{space}/cells/{cell}/logs`) require `log:read` and Space access. Filter by RFC 3339 `start_time` and `end_time`, exact `request_id`, `kind` (`runtime` or `business`), positive `version_seq`, and `errors_only=true` (HTTP 4xx/5xx, platform errors and stderr). Use `limit` (1–500) and pass `next_cursor` as `cursor` with unchanged filters.
- Use the response's `x-request-id` to correlate runtime events with Wasm stdout and stderr. Each stream produces at most one business event per invocation. Output beyond 2048 bytes per stream, invalid UTF-8 and recognized secrets are replaced with a notice. Keep private data out of logs. Space viewers can read business messages. A missing version means the serving manifest predates version tracking.
- Use `PUT /spaces/{space_id}/env/{key}` for shared values or insert `/cells/{cell}` before `/env` for a Cell override. Send `value` as a string, `is_secret` as a boolean and `expected_version` as numeric `0` to create or the exact returned string to update. Changing the kind requires `change_kind=true`. DELETE takes `expected_version` as a query string. Platform MCP `env_set` writes ordinary variables only. `env_delete` requires the exact version and confirmation. A stale configuration write returns 412 `VERSION_CONFLICT`. Invalid versions return 400 `INVALID_VERSION`. Refresh before retrying. Cell settings PATCH and `cell_update_settings` use the integer `config_version` as `expected_version` and return 409 `RESOURCE_MODIFIED` on a conflict.
- Empty log results differ from 503 `LOGS_UNAVAILABLE`. Stable Space and Cell IDs isolate logs across name reuse.
- Managed Variables and Secrets are available without declaring their names or deploying a new version. Cell values override shared Space values, which override `cell.json.env` defaults. An empty value overrides inherited values. Removing an override restores inheritance. The application checks required keys. See [deployment and configuration](cloud.md#cloud).
- Errors use `UPPER_SNAKE_CASE` names and return `{ "name": "<MACHINE_CODE>", "message": "...", "data": ... }` with `x-request-id`. Resource operations keep `/{resource}/{action}`, `if_version`, 412 `VERSION_CONFLICT` and `no_total` where supported.

<a id="platform-mcp"></a>

### Platform MCP

Examples · Compare a management API page with platform MCP (`examples/cloud/README.md#ex-ops-08`)

Send a JSON-RPC 2.0 POST to `https://api.cell.cool/mcp` using the authorized platform session and selected region. Follow [the same MCP transport rules](http-and-mcp.md#mcp-transport) as a Cell's business endpoint. Platform calls require management authorization even for discovery. For protocol `2026-07-28` use `server/discover` and `tools/list`. The service reports `cell` and the API package version. The `2025-11-25` initialization flow returns those fields in `result.serverInfo`.

For a read-only tool call, supply the following headers in addition to the transport's private authorization. The method, protocol version and tool name must match the JSON body.

```http
Content-Type: application/json
Accept: application/json, text/event-stream
X-Cell-Region: run
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: space_list
```

```json
{
  "jsonrpc": "2.0",
  "id": "spaces-1",
  "method": "tools/call",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}
    },
    "name": "space_list",
    "arguments": {"page_index": 0, "page_size": 20, "order_by": ["name.asc"]}
  }
}
```

HTTP 400 with RPC `-32020` identifies missing or mismatched metadata headers. Correct the request before dispatch. Invalid arguments can yield `-32602`. Verify the latest schemas with `tools/list`. Inspect [the delegated result](#operation-receipts) even when the JSON-RPC transport returns HTTP 200.

| Task | Available tools and limits |
| --- | --- |
| Inspect a target | `space_list` includes owned and joined Spaces in the selected region. Check the role, then use `cell_list`, `cell_get`, `env_list` or `cell_logs_query`. Keep log content private. |
| Check a management write | `operation_get` takes the original `operation_id`. Inspect `body.phase` even if the lookup succeeds. |
| Create a Space | `space_create` requires authorization to allocate a name in this region. The response contains Space metadata. |
| Configure an existing Cell | `cell_update_settings` requires the current integer `config_version` as `expected_version`. Confirm any exposure or status change first. |
| Write an ordinary variable | `env_set` requires `is_secret: false` and an expected version. Use numeric 0 to create, or the exact version string to replace. Changing the kind is unavailable through MCP. |
| Delete or roll back | After explicit authorization, pass `confirm: true`. For `env_delete` include the exact entry version as `expected_version`. For `cell_delete` and `cell_rollback` include `cell_id` and the reviewed `expected_version`. Rollback also requires `expected_release_id` and `version_seq`. |

Each entry in `tools/list` includes an `inputSchema` and an `outputSchema`. The latter applies to `result.structuredContent`. A write requires `isError: false`, a successful delegated status, a nonempty operation ID, `phase: "done"` and a matching business result. A shape check cannot confirm the caller's intent. In particular, verify the selected scope, key, classification and new version after `env_set`. Keep values private.

For example, this result reports a pending management write. Keep the original ID and request ID. Do not repeat the write.

```json
{
  "isError": true,
  "structuredContent": {
    "status": 202,
    "request_id": "attempt-1",
    "operation_id": "e20d6921-2c40-4974-b48b-5017dbfa1445",
    "phase": "pending",
    "body": {"name": "OPERATION_PENDING", "message": "Check the original operation.", "data": null}
  }
}
```

For a read-only follow-up, change `Mcp-Name` and `params.name` to `operation_get` and pass `{"operation_id":"e20d6921-2c40-4974-b48b-5017dbfa1445"}` in `params.arguments`. Keep the protocol metadata, account and region. Even with `isError: false` and `status: 200`, check `body.operation_id` and `body.phase`. If the phase remains pending, wait within a fixed budget and retain the reference. For a lost first response, use the original key if supplied or inspect the intended target privately.

Use the console or a trusted CLI terminal for Cell creation, secret input, credential rotation or invitation links. Use `cell env set --value-stdin` with private stdin for secrets. Keep one-time credentials out of model inputs and tool results. Deploy artifacts with the CLI or the release upload API.
