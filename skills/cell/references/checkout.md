<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="resources-live"></a>

# Run the checkout example locally

`cell dev` includes storage and listens only on loopback. There is no additional service to install or cloud account to set up. Press Ctrl-C to end the session. Your local identity and data persist in the project's `.cell/resources/` directory. Keep it private. Before upgrading, stop the old session and back up that directory.

Install the toolkit, Rust toolchain and project dependencies. From the toolkit root, change to `examples/checkout` and run `cell dev`. In a second terminal in the same directory, run the following shell commands. They use test settings and require no payment service. If the matching CLI isn't on your PATH, replace `cell` with `../../bin/cell` or `..\..\bin\cell.ps1` in PowerShell.

```sh
cell resource config apply --input - <<'JSON'
{"items":[{"key":"PAYMENT_URL","value":"https://pay.example.invalid"},
          {"cell":"checkout","key":"PAYMENT_TOKEN","kind":"secret","value":"local-fixture"},
          {"cell":"checkout","key":"WELCOME_BANNER","value":""}]}
JSON
cell invoke /
cell invoke -X POST /views
cell resource kv get --input - <<'JSON'
{"key":"checkout/views"}
JSON
cell invoke -X POST /inventory
cell invoke -X POST /stream
```

The home page returns display settings only and preserves the empty banner. Calling `/views` increments the shared counter. Supplying a `sku` increments only the counter for that product. `/inventory` opens or creates the inventory table and queries the first page. `/stream` writes and reads 1 MiB of test data in chunks.

Once the session is ready, scripts can populate data without calling the handler. `cell resource <RESOURCE> <ACTION> --input -` reads a JSON object on stdin. You can pass a filename instead. Omitting `--input` sends an empty object. From another directory, use `--manifest-dir` to select the running project. For binary content, use SDK streams or the HTTP endpoints below.

#### Run resource commands in the cloud

After [signing in and deploying](cloud.md#cloud), specify `--cloud --space <SPACE>`. For example, with a private `checkout` Cell deployed in the `shop` Space, inspect its settings and list the Space's tables.

```sh
printf '%s' '{"cell":"checkout"}' | cell resource config list --cloud --space shop --input -
cell resource tables list --cloud --space shop
```

You can also create a Cell and set its secrets before the first deployment. Cloud operations check your current membership permissions on each request. Cells in one Space share tables, collections, KV and files by default. Choose [User or Workspace data scope](storage.md#user-storage) for private or team data. Deployment includes project settings from `cell.json` and leaves `.env` and `.cell/resources/` on your machine. Use a dedicated test Space for cloud writes and transactions. Without `--cloud`, resource commands connect only to the local project session.

#### Configure checkout and place orders

See [Environment variables and secrets](configuration.md#environment) for local file selection and precedence. Each request receives one complete configuration snapshot. Cell-specific values override shared values. Call `config list` with `{}` for shared settings or `{"cell":"checkout"}` for Cell-specific entries only. Inspect both sources to determine the effective settings. Cell values win, including empty strings. Secret values are redacted.

`config apply` saves its `items` atomically. Each item can include `if_absent` or `if_version`. Omitting a value preserves it. Use `"delete":true` to remove an entry. To change its classification, supply `change_kind`, the new `kind` and a replacement string. Read settings with `config::get("KEY","default")` and `config::require("KEY")?`. Parse numbers and JSON in your application.

After the first call to `/inventory`, start with an empty inventory and place two orders. Each takes two units, leaving zero in stock. A third call to either order endpoint should roll back, keeping the order count at two. Before repeating the test, check for existing records. Inserting the same SKU twice causes a primary key conflict.

```sh
cell resource tables insert --input - <<'JSON'
{"name":"inventory","values":{"sku":"demo","qty":4,"title":"Sample","shop":"east"}}
JSON
cell invoke -X POST /order
cell invoke -X POST /order/transaction
cell --json resource transaction atomic --input - <<'JSON'
{"items":[{"resource":"tables","action":"get","body":{"name":"inventory","key":{"sku":"demo"}}},
          {"resource":"documents","action":"count","body":{"name":"orders"}}]}
JSON
```

Run `cell resource tables inspect --input -` with `{"name":"inventory"}` to get the schema and its version. `cell resource tables list` and `cell resource documents list_collections` page through the Space's catalogs by name, returning names, IDs and schema versions. `documents list` reads documents in a collection and requires data access.

Older clients can keep using the view returned on open, for example `{"table_id":"<TABLE_ID>","view":"<SCHEMA_VERSION>","key":{"sku":"demo"}}`. The `view` identifies the schema version. Use `if_version` for the record version when changing a row. With `--json`, a failed resource command exits nonzero and writes structured errors to stderr. On HTTP 412, review `data.current_version` if present before resubmitting.

#### Use resources from Rust

Add `cell-sdk` and `serde_json` to your crate. Keep the default `p3` and `json` features enabled. Native unit tests have no Wasm host, so `resources::call` returns `missing_component_host`. Test actual reads and writes in `cell dev` or a deployed Cell.

This function opens a table by name, inserts a row, updates it using the returned version and queries the remaining stock in SKU order. Choose a new SKU on each run or use an explicit upsert to avoid duplicate keys.

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn receive(sku: &str) -> resources::Result<Value> {
    let schema = json!({
        "fields":{"sku":{"type":"string"},"qty":{"type":"integer","required":true}},
        "primary":["sku"]
    });
    let stock = resources::open(Model::Tables, "inventory", Some(&schema)).await?;
    let row = stock.call("insert", json!({"values":{"sku":sku,"qty":2}})).await?;
    stock.call("update", json!({
        "id":row["id"], "if_version":row["version"],
        "changes":{"qty":3}
    })).await?;
    stock.call("query", json!({
        "filter":[{"field":"qty","op":"gte","value":1}],
        "pos":{"page_index":0,"page_size":20,"order_by":["sku.asc"]}
    })).await
}
```

`resources::open(model, name, None)` opens an existing resource. For Tables, pass `Some(&schema)` to create a missing table. For Documents, use `Some(&json!({"description":"Personal notes"}))` or `Some(&json!({}))` to create a missing collection. Implement `resources::TableModel` with `NAME` and `schema()` to call `open_table::<T>()` or `open_or_create_table::<T>()`. See `examples/checkout`.

A handle keeps the resource model and identity. `handle.call(action, json!(...))` supplies the target and, for Tables, the schema view. With `resources::call(Model::Tables, action, &params)` or a tool request, include `name` or the identity from the handle in the parameters. A table and a collection can share a name. Guest code cannot switch Spaces.

In WIT package `cell:platform@1.0.0`, the `application` world imports `resources`. Its asynchronous `call` takes a model, action and JSON text. For direct bindings, call `require-user` before using User handles and `require-workspace` before using Workspace handles. Both calls check the current request and leave the default scope unchanged. Encode arguments as a JSON object. The reply preserves `status`, `request-id` and `json`. SDK storage calls run in the guest instance.

| Resource or operation | Input and result |
| --- | --- |
| `kv` and `capacity` | Use `key` for `get`, `set` and `delete`. Include `value` for `set` and a positive `ttl_seconds` for expiry. For `list`, pass `prefix` and `page_size`, then pass a nonempty `next` unchanged as `after`. Capacity TTL ranges from 1 to 31,536,000 seconds (365 days). Omit it for no expiry. Capacity listings can include expired keys. Use `read_stream` above 2 MiB because a direct `get` returns 413. |
| `kv` | Values can be up to 1 MiB. The SDK exposes `get_entry` for full metadata and `get` for just the value. Both use the same `get` action. Additional actions include `incr` with `delta`, `delete_if_version` and the options `if_absent`, `if_version` and `keep_ttl`. With `resources::kv().get::<Value>(key).await?`, `None` means missing and `Some(Value::Null)` means stored JSON null. |
| `tables` and `documents` | Use `name` with `open`, `open_or_create` and `inspect`. For a table, supply `schema` with fields and a primary key. For a collection, supply an optional `description` directly. Use `id` with `get`, `delete` and `delete_if_version`. The last also requires `if_version`. |
| `tables` | `insert` takes `values`. `get` and `update` can also use a business `key` object. Supply `changes` or `increment` for updates. `filter` supports `eq/ne/lt/lte/gt/gte`. With `required: true`, zero matches roll back the operation. For `upsert`, provide `conflict_target` (such as `primary`), `values` and `changes`. `query` and `count` accept `filter`. Declare a reference with `{"type":"reference","table":"customers"}` and use `"joins":[{"field":"customer","as":"buyer"}]` to follow it. |
| `documents` | `insert` takes `value`. `put` takes `id` and a complete `value`. For `update`, send `id`, `if_version` and `patch`. Put `set` and `remove` alongside `patch`, as in `{"name":"orders","id":"<ID>","if_version":"<VERSION>","patch":{"qty":3},"set":[{"path":["meta","tag"],"value":null}],"remove":[["draft"]]}`. A `set` inside `patch` is a normal property. Use `list` to page by ID and `count` for the total. Neither accepts filters. |
| [Pagination and types](api-and-mcp.md#pagination) | Use `pos` for table queries and document listings. `handle.browse(args).await?` selects `no_total: true`. For exact totals use `query` on a table or `call("list", args)` on a document collection. Use decimal strings for exact decimal fields and RFC 3339 timestamps for time fields. |
| `batch` and `transaction` | `resources::batch(&items)` returns individual results. `resources::atomic(&items)` commits everything or rolls it all back. One item might be `{"resource":"tables","action":"get","body":{"name":"inventory","key":{"sku":"A"}}}`. Atomic and interactive transactions combine CRUD, queries and counts for Tables and Documents. Schema changes, KV and Files are outside their scope. For an interactive transaction, call `resources::Transaction::begin().await?`, use `step(resource,action,body)` and finish with `commit` or `rollback`. |
| `files` | Use `path` for `stat`, `read_stream` and `delete`. Add `if_version` for `delete_if_version`. For `list`, pass `prefix`, `page_size` and an optional `after`. Use `delimiter: "/"` to group directories. For `create_upload` send `path`, a fresh UUID as `upload_id` and the exact byte `size`. Add an optional `content_type` and one write condition. Send `upload_id` to `status`, `complete_upload` or `abort_upload`. You can also bind these requests to the original `path`. |

#### Change a schema without losing data

1. Read the current `version` with `inspect`. Send `name`, `expected_version` and `changes` to `plan`, for example `{"name":"inventory","expected_version":"<VERSION>","changes":{"rename":{"qty":"available"}}}`.
2. Add a field with `"fields":{"note":{"type":"string"}}`. For a required field on existing rows, supply `required` and `default`. Omitting a field preserves it. Use `retire` for explicit retirement. Check affected versions in `view_impact` and include them in `exit_views` only after old callers have stopped. Replan the change. Logical retirement retains data. Back up the data before using `cleanup` to remove it physically.
3. Check `compatible`, `issues` and the expected backfill. Save the plan's `submission_id` and pass the plan to `apply`.
4. If the response is lost, call `status` with the name and original `submission_id`. Use `resume` for `building`. Diagnose `failed` before retrying. Only `ready` confirms activation.
5. On a version conflict, inspect the current schema and review the differences. Reopen the resource for new calls. Existing handles keep their original views until those views exit or become invalid.

#### Stream data and build tools

Use [typed file handles](data-models.md#file-access) for attachments. For capacity KV, call `resources::write_stream(Model::Capacity, json!({"key":"reports/a"}))` and `resources::read_stream(Model::Capacity, json!({"key":"reports/a"}))`. Await `send(&bytes).await` before the next chunk and `finish().await` to commit. Dropping an unfinished writer cancels the stream. A WIT file reader provides `snapshot()` and the P3 `forward-file` operation takes ownership of the unread handle. Capacity readers have no file snapshot.

Management data routes start with `/_cell/resources` locally and `/spaces/{space_id}/resources` in the cloud. Append `/{resource}/{action}` for shared data or structural changes. Append `/users/{realm_id}/{user_id}/{resource}/{action}` or `/workspaces/{realm_id}/{workspace_id}/{resource}/{action}` for one target. The cloud directories at `/users/list` and `/workspaces/list` accept a POST with optional `realm_id`, the matching `user_id` or `workspace_id`, `query` and top-level pagination fields. Append `/config/{action}` for configuration. Prefer the CLI for session access.

- Ordinary operations accept JSON via POST.
- POST `read_stream` with JSON to receive raw bytes.
- PUT `write_stream` with query parameters and a raw byte body. JSON CLI commands don't forward binary streams.

For failures, inspect `status`, `name`, `message`, `data` and the request ID. A `done` receipt only confirms the management step. Verify the action's required result, target, version or upload ID and each batch item. A rejected or malformed result cannot confirm the intended change. Keep the operation ID. Honor `Retry-After` for safe retries. A numeric platform delay is available as `data.retry_after_secs` in CLI and resource errors. HTTP 413 `FILE_TOO_LARGE` requires a smaller file. HTTP 429 `FILE_QUOTA_EXCEEDED` identifies the exhausted allowance in `data.quota`. On `FILE_BUDGET_CHANGED` or `FILE_USAGE_UNAVAILABLE`, check the original operation or upload before making a new request. A 404 can indicate a missing resource. A 409 signals a conflict and a 412 signals a version mismatch. If you receive `OUTCOME_UNKNOWN`, check the original result.

| Task | Guide |
| --- | --- |
| Choose a storage model | [Resource selection](data-models.md#resource-selection) |
| Implement orders, TTL, snapshots, document edits, uploads, configuration and migrations | [Nine examples and expected results](transactions.md#resource-examples) |
| Declare a table name, composite key or index in Rust | [Table models](data-models.md#table-model) |
| Filter by four columns, join three tables or skip totals | [Order and line item queries](data-models.md#tables-query-example) |
| Use WIT, local tools, errors and streams | [SDK, WIT and Cell API](resource-api.md#resource-interfaces) |
| Generate and verify code with a coding agent | [Check the target version](resource-api.md#resource-code-generation) |

**Cells in a Space trust one another and share data by default.** If `checkout` writes orders, KV entries, documents and invoice files, `reports` in the same Space can read and write them by table name, key, collection name or path. Adding a Cell requires no per-resource bindings, storage keys or grants.

Use separate Spaces for mutually untrusted code. Use User data scope for private application accounts and Workspace data scope for teams. The host determines the Space independently of request parameters. The application must still authorize each user to access an order or download an invoice.

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn read_logo_and_profile(id: &str) -> resources::Result<(resources::FileInfo, Value)> {
    let profiles = resources::open(Model::Documents, "profiles", Some(&json!({}))).await?;
    let profile = profiles.get(id).await?;
    let logo = resources::files().stat("branding/logo.svg").await?;
    Ok((logo, profile))
}
```

Use `None` to require an existing table or collection and `Some(&schema)` to create it if missing. A handle carries the resource identity and schema view. Table and collection names occupy separate namespaces, as do standard and capacity KV keys. Row and document IDs identify records. Authorization comes from the verified request context.
