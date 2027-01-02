<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="project-config"></a>

# Project configuration

Examples · Check the configuration schema and package contents (`examples/hello/README.md#ex-dev-06`)

Configure a project in `cell.json` next to `Cargo.toml`. This file is optional. An empty object `{}` selects all defaults. Check `schema/cell.schema.json` in the kit or run `cell schema` for the full JSON Schema.

Read managed [Variables and Secrets](data-models.md#config-by-key) by key. You can use them without repeating their names in the project. Use `env` for non-sensitive defaults and validate required inputs in the handler.

| Field | Behavior and defaults |
| --- | --- |
| `name` | Cell name. Defaults to the Cargo package name. |
| `auth` | Defaults to `private`. Set `public` to allow anonymous calls. |
| `cors` | Defaults to `false`. Set `true` or provide an object listing allowed origins, methods, and headers. |
| `env` | Non-sensitive environment variables and their string defaults. |
| `limits` | Optional request resource limits. |
| `shared_safe` | Boolean. Defaults to `false`. Set to `true` for a stateless P3 handler that safely serves concurrent requests in one instance. |
| `self_description` | Defaults to `{"hidden":false}`. Set `hidden` to `true` to return 404 on the reserved description paths. |
| `$schema` | Optional schema reference for editors. |

Local Cell and Space names use 1 to 128 characters from `[A-Za-z0-9._-]`. The names `.` and `..` are invalid. Validation rejects unknown fields and invalid variable names. Errors identify the field while keeping secret values private.

This example configures a public Cell with CORS and an upstream service.

```json
{
  "name": "my-cell",
  "auth": "public",
  "cors": {
    "allow_origins": ["https://example.com"],
    "allow_methods": ["GET", "POST"],
    "allow_headers": ["content-type"],
    "max_age_secs": 600
  },
  "env": {
    "GREETING": "hello",
    "UPSTREAM_BASE_URL": "https://api.example.com"
  }
}
```

Use the console or CLI to set the upstream credential separately. `pack` includes the project defaults, so keep them public. The example domain and variables above are placeholders. The greeting service works without them.

<a id="environment"></a>

### Environment variables and secrets

Inside a request, read the instance's environment with `cell_sdk::config::get`, `cell_sdk::config::require`, or `std::env::var`. `cell dev` selects inputs for the project and keeps the rest of the host environment private.

- For local development, the CLI resolves each `env` key from the process environment, the project’s `.env` file, then its string default. An explicit `cell dev --env-file .env` also imports business keys outside `env`. Use a dedicated file containing only values intended for the application.
- Use [`cell resource config apply`](checkout.md#resources-live) locally or the console and CLI for a hosted Space. Configure each environment separately. A request sees one complete snapshot. A Cell override takes precedence over the shared Space value, followed by the project value and the fallback supplied to `get`. An empty string overrides inherited values. Delete an entry to restore inheritance.
- Variable names must match `[A-Za-z_][A-Za-z0-9_]*`. Reserve `CELL_` for platform use. Local input filtering also excludes platform service credentials. The host supplies the non-sensitive `CELL_SPACE` name. Only the host checks Cell and Space access credentials. Neither `CELL_SECRET` nor `CELL_SPACE_SECRET` is available through the SDK or environment. Configure a separate business credential for upstream services.

`cell dev` adds `/.env` and `/.cell/` to the project's `.gitignore`. Keep `.env`, service credentials, and private curl configuration out of source control. Keep secrets out of packages, error responses, and logs. The CLI manages local invocation credentials separately.

### Execution modes and limits

| Setting | Local default | Meaning |
| --- | --- | --- |
| `limits.max_concurrency` | `64` | Maximum concurrent requests per Cell |
| `limits.cpu_ms` | `200` | Compute budget in milliseconds, excluding waits for outbound network calls |
| `limits.wall_ms` | `10000` | Elapsed milliseconds from admission through request body read, loading, execution and buffered response or stream admission |
| `limits.memory_mib` | `32` | Memory limit in MiB per instance |
| `limits.max_body_bytes` | `4194304` | Maximum bytes per incoming request body or buffered application response |
| `limits.max_stream_bytes` | Follows `max_body_bytes` | Maximum cumulative body bytes per [streamed HTTP response](runtime.md#stream-response) |

Limits must be positive integers. For [hosted HTTP limits](#hosted-http-limits), check the Space Owner's plan. A service that accepts small requests and serves larger downloads can set a separate transfer budget. For example, this local configuration allows 4 MiB requests and buffered responses, and 32 MiB downloads. The handler has 30 seconds to prepare the response. A [forwarded HTTP body](runtime.md#stream-response) has its own time limit.

```json
{
  "limits": {
    "max_body_bytes": 4194304,
    "max_stream_bytes": 33554432,
    "wall_ms": 30000
  }
}
```

For batch processing, measure the serialized request including escaping and encoding. Parsing, transformation and serialization consume memory and compute independently of the byte limits.

<a id="shared-safe"></a>

### Safe instance sharing

Examples · Keep concurrent calls isolated in shared execution (`examples/fanout/README.md#ex-net-04`)

`cell init` generates a stateless asynchronous WASI 0.3 (P3) handler and sets `shared_safe` to `true`.

```json
{
  "name": "city-guide",
  "auth": "public",
  "shared_safe": true
}
```

Every Cell starts with a fresh instance per request (`ephemeral`). With this declaration the runtime may reuse a P3 instance across concurrent requests (`shared`) during slow outbound HTTP or high concurrency. The same rules apply to anonymous, access-secret and signed-in calls. The server manages pool limits, drains instances as load drops, releases idle instances and temporarily disables sharing after repeated faults.

When modifying an existing Cell with a missing or false declaration, review it and refactor it for safe sharing. Move request data, user identity, credentials and stream handles out of globals, including `static`, `OnceLock`, `Mutex` and thread-local storage. Keep them local to the handler. Migrate synchronous P2 handlers to async P3 where possible. Avoid holding global locks across `.await` and waiting on futures that never make progress.

Test overlapping calls with distinct users and Workspaces. Verify that each response and write belongs to the intended caller, then set `shared_safe` to `true`. If P2 is required or mutable request state cannot be isolated, leave the field false or absent and explain why in the project. P2 always uses fresh instances. The host isolates its own identity and resource handles. Your declaration covers the code inside the component.

Child tasks can continue after a client disconnects or receives a response. The concurrency slot stays occupied until the group finishes or the instance is destroyed. Check whether external writes are idempotent before retrying.

<a id="hosted-http-limits"></a>

### Hosted HTTP limits

Examples · Check transfer budgets and usage (`examples/fanout/README.md#ex-net-05`)

The Space Owner's plan applies even when an Editor deploys the Cell. The following allowances apply where the hosting environment has enabled metering and higher limits. Check `clamped_overrides` in the deployment result for any reductions.

| Limit | Free | Pro |
| --- | ---: | ---: |
| CPU budget per invocation | 200 ms | 500 ms |
| Execution time including stream admission | 10 s | 30 s |
| Memory per instance | 32 MiB | 64 MiB |
| Concurrent invocations per Cell per replica | 16 | 64 |
| Concurrent upstream requests per invocation | 16 | 64 |
| Default request or buffered response size | 4 MiB | 8 MiB |
| Maximum declared `limits.max_body_bytes` | 4 MiB | 16 MiB |
| Maximum declared `limits.max_stream_bytes` | 32 MiB | 320 MiB |
| Maximum single file | 4 MiB | 16 MiB |
| Live file storage per Owner account | 256 MiB | 10 GiB |
| Live files per Owner account | 1,000 | 50,000 |
| Monthly file upload bytes per Owner account | 1 GiB | 20 GiB |
| Monthly file upload attempts per Owner account | 1,000 | 10,000 |
| Monthly egress per Owner account | 1 GiB | 50 GiB |
| Concurrent large transfers per Owner account | 1 | 4 |
| Compute units per UTC minute per Owner account | 768,000,000,000 | 7,680,000,000,000 |

In `cell.json`, specify sizes in bytes. If you omit `limits.max_stream_bytes`, each streamed response inherits the effective `limits.max_body_bytes`. For example, a Pro Cell with `max_body_bytes` set to `16777216` and no stream limit can return up to 16 MiB per stream. Set `max_stream_bytes` explicitly for larger downloads.

All Spaces owned by the same account share the monthly egress allowance, large transfer slots and per-minute CPU budget. An Editor deploying to your Space uses your plan. Check `clamped_overrides` after deployment. To raise the limit on an existing Cell, update its declared limits, repack the project and deploy the new artifact.

An invocation uses one large transfer slot if either its response body or the combined request bodies it sends upstream exceed the plan's default buffered size. For a streamed response, Cell checks `Content-Length` when known and the effective stream limit otherwise. On Pro, an 8 MiB stream of known length uses no slot by itself. An unknown-length stream with a 16 MiB limit uses one.

Cell counts application response bodies, request bodies your Cell sends upstream and management downloads of Files and capacity KV. A preview uses the same egress allowance as a download. A management download reserves the exact size from the same read and uses no invocation or guest CPU allowance. Bytes already transferred count even if the request fails or the caller disconnects. Each request counts toward the UTC calendar month in which Cell admitted it. Cell reserves capacity before transfer and releases unused bytes when it settles the request. If the runtime loses contact before reporting the result, the reservation counts in full.

Cell adds the compute units used by an invocation to the CPU budget counter for the UTC minute in which it settles. Once the counter reaches the budget, Cell rejects new invocations for that Owner until the next UTC minute. Each invocation still has its own `limits.cpu_ms` budget.

Run `cell me` to check the signed-in account's usage across the Spaces it owns. For exact values, use `cell me --json`.

- The `usage.egress_bytes` total for `usage.month_utc` already includes `usage.reserved_bytes`. Compare that total with `quotas.monthly_egress_bytes`. The monthly breakdown includes `response_bytes`, `outbound_bytes` and `requests`. Small requests share a prepaid allowance for up to two seconds. Their totals appear after the window closes and its last request finishes. A temporary outage can delay settlement.
- Compare `usage.file_storage_bytes` and `usage.file_count` with `quotas.max_file_storage_bytes` and `quotas.max_file_count`. Check `usage.file_upload_bytes` and `usage.file_uploads` against `quotas.monthly_file_upload_bytes` and `quotas.monthly_file_uploads`. Check `quotas.max_file_bytes` before starting an upload. It can be lower than the maximum in this table. A handler serving files must also declare a sufficient `limits.max_stream_bytes`.
- All regions and data scopes share the Owner's allowance. File totals reflect recent storage reports. Unused reservations can temporarily reduce available space while uploads finish or other Spaces return their allowance. Replacing a file counts its new size once toward live storage. Deleting a file frees space after reconciliation. A recoverable Space retains its files.
- An accepted direct upload counts its declared bytes once, even if canceled or never published. A stream counts its declared length or reserves up to the available single-file limit. Confirmed completion returns unused bytes. Interrupted transfers can consume the reservation. Upload counts and bytes reset at the start of each UTC calendar month. Deleting files does not refund uploads or egress.
- The monthly compute total covers invocations admitted that month. The CPU rate limit uses only the current minute's settlements.
- Compare `usage.active_large_transfers` with `quotas.max_large_transfers`. Transfers still active at the start of a new month keep their slots.
