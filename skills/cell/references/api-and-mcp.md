# Cell management API and platform MCP

Base URL: `https://api.cell.cool` (or local override via `--api-url` / `CELL_API_URL`).
Authentication: browser account Cookie with Origin/CSRF for writes, or `Authorization: Bearer <CLI session credential>` obtained through `cell login`. CLI and Web use the same current account and Space role.
Correlation: every response includes `x-request-id`.

The user CLI is `cell`; its cloud module calls this public API without platform implementation dependencies. CLI syntax and profile configuration are maintained in the [Cell developer handbook](https://github.com/opncool/cell-sdk/blob/main/docs/development.md#cloud).

## Space roles and sessions

Owner manages members, invitations and whole-Space suspension/resumption. Editor manages resources and configuration. Viewer can inspect schemas, logs and configuration metadata. Business records, configuration values, file contents and download links require data access. Configuration lists for a Cell contain only its own entries. Check the Space list separately for inherited keys. All roles manage their own account, browser sessions and CLI sessions. Only an Owner manages Space deletion. The server checks current membership for direct HTTP and MCP calls as well as CLI/Web operations; no permission-scope selector or manually created API Token is needed.

`POST /auth/cli/requests` starts browser approval, followed by a proof-bound one-time `/auth/cli/exchange`. Ordinary automation uses the independently revocable account session saved by the CLI. Never put credentials, invitation links, secret values or session files in logs, repositories or artifacts.

List personal sessions with `GET /auth/sessions` and revoke one with `DELETE /auth/sessions/{id}`. Use `POST /auth/sessions/revoke` with `{"confirm":true,"application_id":"<UUID>"}` for one sign-in application or `{"confirm":true,"all":true}` for all devices. The current session can be affected. The CLI commands `cell sessions list` and `cell sessions revoke <SESSION_ID>` target CLI sessions.

Use stable Space UUIDs for management. The hosting and collaboration routes that resolve a Space name accept its current name as an alias. Use the UUID for deletion, restoration, permanent cleanup and Realm bindings. Application sign-in under `/applications/{space}/auth/*` uses the current Space name. A renamed or reused name may identify a different deployment. The authenticated account and the resolved Space must match the grant. `GET /spaces/{space_id}/hosting` returns its hosting state.

### Regional requests (preview)

On an API that supports [regional Spaces](development.md#cloud-regions), `GET /regions` returns `items` with `id`, `name`, `run_domain` and `accepting_new`. A region can keep serving existing Spaces while creation is paused. Only use regions listed by that endpoint.

Send one `X-Cell-Region` header with the selected ID on Space requests, uploads, invitations, resource transfers and related platform MCP calls. Omission selects `run` for existing clients. Explicitly selecting an invalid or unavailable region fails. Match the returned Space UUID, `region` and `run_domain` before using a target. Keep the same region on subsequent pages and receipt checks. A name in another region can refer to a different owner. Do not retry a failed write against it.

For `/applications/{space}/auth/*`, keep the region through discovery, login, callback, session checks and revocation. Set it explicitly on the management API request. Send business calls to the Space's returned runtime origin. See [application identity](development.md#application-identity) for the preview SDK settings.

### Pending operations

Use the original account or scoped token with `GET /identity-operations/{operation_id}` or `cell operation <UUID> --json` after an uncertain management write. Check `phase` before taking further action. An HTTP 202, `pending`, `accepted` or `OPERATION_PENDING` indicates that a receipt is outstanding. After logout, use another active personal session to check revocation. The logout response must confirm both `status=confirmed` and `revoked=true` for the CLI to report remote revocation.

Scoped API tokens remain available with `token:manage`. List them with `GET /tokens`, create one with `POST /tokens` (201) and revoke it with `DELETE /tokens/{token_id}`. Save the credential at issuance. Issuance replay returns 409 `TOKEN_ALREADY_ISSUED`. Revoke a lost credential before requesting another. Replaying Cell creation also omits the original secret.

### Manage scoped application data

Use the [data scope guide](development.md#user-storage) for SDK handles and local development. An authorized Space data operator can POST to `/spaces/{space_id}/resources/users/list` or `/spaces/{space_id}/resources/workspaces/list` with optional `realm_id`, `query`, `page_index`, `page_size` and a matching `user_id` or `workspace_id`. Each directory returns a page of active targets with the Realm ID, target ID, name and status.

Under the same `/spaces/{space_id}/resources` prefix, use `/users/{realm_id}/{user_id}/{resource}/{action}` for a single account or `/workspaces/{realm_id}/{workspace_id}/{resource}/{action}` for a team. Scoped operations check current authorization and target availability, and record an audit event. Shared data and schema operations use `/{resource}/{action}`. Manage application identity separately. A Realm grant alone gives no access to business records.

### Space deletion and account closure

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

Account closure requires verification in the last ten minutes. On `REAUTHENTICATION_REQUIRED`, verify again in the browser and authorize a fresh CLI login if using the CLI. A 409 `ACCOUNT_OWNS_SPACES` returns `data.spaces` with blocking Spaces, including those awaiting cleanup. A rejected request is never queued. After all owned Spaces are gone, the account stays active until a separate confirmed request. Membership in others’ Spaces does not block closure. The former account deletion and cancellation operations are retired.

## Pagination & Error Contract

- Resource list endpoints use `Pos` query parameters (`page_index`, `page_size` `1..=100`, comma-separated `order_by=<col>.<asc|desc>`) and return `Paged<T>` (`items`, `page_index`, `page_size`, `total_pages`, `total_items`).
- Time-series logs (`GET /spaces/{space}/cells/{cell}/logs`) require `log:read` and Space access. Filter by RFC 3339 `start_time` and `end_time`, exact `request_id`, `kind` (`runtime` or `business`), positive `version_seq`, and `errors_only=true` (HTTP 4xx/5xx, platform errors and stderr). Use `limit` (1–500) and pass `next_cursor` as `cursor` with unchanged filters.
- Use the response's `x-request-id` to correlate runtime events with Wasm stdout and stderr. Each stream produces at most one business event per invocation. Output beyond 2048 bytes per stream, invalid UTF-8 and recognized secrets are replaced with a notice. Keep private data out of logs. Space viewers can read business messages. A missing version means the serving manifest predates version tracking.
- Use `PUT /spaces/{space_id}/env/{key}` for shared values or insert `/cells/{cell}` before `/env` for a Cell override. Send `value` as a string, `is_secret` as a boolean and `expected_version` as numeric `0` to create or the exact returned string to update. Changing the kind requires `change_kind=true`. DELETE takes `expected_version` as a query string. MCP `env_set` and `env_delete` use the same versions. A stale configuration write returns 412 `VERSION_CONFLICT`. Invalid versions return 400 `INVALID_VERSION`. Refresh before retrying. Cell settings PATCH and `cell_update_settings` use the integer `config_version` as `expected_version` and return 409 `RESOURCE_MODIFIED` on a conflict.
- Empty log results differ from 503 `LOGS_UNAVAILABLE`. Stable Space and Cell IDs isolate logs across name reuse.
- Managed Variables and Secrets are available without declaring their names or deploying a new version. Cell values override shared Space values, which override `cell.json.env` defaults. An empty value overrides inherited values. Removing an override restores inheritance. The application checks required keys. See [deployment and configuration](development.md#cloud).
- Errors use `UPPER_SNAKE_CASE` names and return `{ "name": "<MACHINE_CODE>", "message": "...", "data": ... }` with `x-request-id`. Resource operations keep `/{resource}/{action}`, `if_version`, 412 `VERSION_CONFLICT` and `no_total` where supported.
- Write endpoints `POST /spaces`, `POST /spaces/{space}/cells`, and `POST /spaces/{space}/cells/{cell}/releases` accept `Idempotency-Key`.

## Platform MCP (`POST /mcp`)

Stateless Streamable HTTP JSON-RPC 2.0 (`MCP-Protocol-Version: 2025-11-25` or `2026-07-28`):

Send `Content-Type: application/json` with the CLI session credential. `initialize` negotiates `2025-11-25`; clients using `2026-07-28` use `server/discover` with that protocol version.

The service name is `cell`: `initialize` returns it in `result.serverInfo.name`, and `server/discover` returns it in `result._meta["io.modelcontextprotocol/serverInfo"].name`. Both identities report the API package version in `version`.

- Spaces: `space_list`, `space_create`
- Cells: `cell_list`, `cell_get`, `cell_create`, `cell_rollback`, `cell_update_settings`, `cell_delete`
- Env/Secrets: `env_list`, `env_set`, `env_delete`
- Logs: `cell_logs_query`
