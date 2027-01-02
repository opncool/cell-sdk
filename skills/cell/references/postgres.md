<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="external-postgres"></a>

# Connect to your own PostgreSQL database

Use the matching CLI and Rust SDK with the default `p3` and `json` features. You can run a PostgreSQL application locally without a cloud account. You manage the database, schema, roles, backups and recovery. Choose [managed storage](storage.md#managed-resources) if you want Cell to manage persistence.

**Hosted availability.** Hosted PostgreSQL is off by default and limited to a designated validation Space. Confirm access for the target Space before deploying. In an enabled Space, configure the same key as a Secret in the console and use a permitted public PostgreSQL endpoint on port 5432 with a trusted TLS certificate. A Secret alone does not enable the feature. Never send your local `.env` with the application.

Follow the two-catalog example (`examples/postgres/README.md#ex-pg-01`) or use your own development database. Create a least-privilege role. In the project directory, put the connection URL under `DATABASE_URL` in a dedicated, private `.env` and run `cell dev --env-file .env`. Alternatively configure that key as a local Secret using [local resource commands](resource-api.md#local-resource-development). The key needs no declaration in `cell.json`. Keep connection strings out of project defaults, source code, logs, responses and packages. The application and its dependencies can still read ordinary Secrets through the environment.

Use one PostgreSQL URL with the `postgres` or `postgresql` scheme, a user, optional password, host, optional port (default 5432) and database name. Percent-encode reserved characters in credentials. The only optional query setting is `sslmode`. Both `verify-full` and `require` verify the server certificate and hostname. Only local loopback IPs or `localhost` may use plaintext, which is the default for those local addresses. Other permitted destinations require TLS. Private network destinations, alternate socket paths and multiple hosts are unsupported.

Resolve the key inside the handler. The handle belongs to that invocation. Each operation borrows a connection independently, so a later statement can run on a different session. Keep transaction boundaries within one statement. See the complete handler (`examples/postgres/src/lib.rs`).

```rust
use cell_sdk::postgres;
use serde_json::Value;

async fn item(id: i32) -> postgres::Result<Option<Value>> {
    let db = postgres::connect("DATABASE_URL")?;
    db.query_optional("SELECT id, name, stock FROM product WHERE id = $1", &[&id]).await
}
```

Bind values separately using `$1`, `$2` and so on. For example, pass `&[&quantity, &id]` to the conditional stock update (`examples/postgres/README.md#ex-pg-02`). Use fixed SQL and allowlisted identifiers. A parameter cannot stand for a column name. Use booleans, signed integers up to 64 bits, finite floats, strings, UUID text, JSON objects or arrays. Pass `None::<i32>` for SQL NULL. Give each result column a unique name, map nullable fields to `Option<T>` and cast other types to text when needed.

| Method | Result |
| --- | --- |
| `postgres::connect(key)` | A logical handle. This step opens no socket. Use a different key per connection setting. |
| `query::<T>` | A vector of decoded rows, empty when nothing matches. |
| `query_one::<T>` | Exactly one row. |
| `query_optional::<T>` | One row or `None`. Both single-row methods reject multiple rows. |
| `execute` | The affected row count as `u64`. Zero is valid. A single statement can modify multiple rows. |

The connection URL is limited to 8,192 bytes. Keep at most one database operation in flight per invocation. Await it before starting the next one, including when using different keys. Concurrent operations in one invocation can return `PG_BUSY`. Use these limits to size each statement.

| Boundary | Limit |
| --- | --- |
| Input | 64 KiB of SQL and up to 128 parameters. The encoded JSON parameter array plus `64 + 6 × parameter_count` bytes of protocol overhead must fit in 1 MiB. |
| Output | Up to 1,000 rows and 64 columns. Each database message, including a row with its fields, must fit in 1 MiB. The total result budget per invocation is the smaller of 4 MiB and the effective body limit. |
| JSON complexity | Up to 8,192 opening brackets, opening braces and separator commas in the entire input parameter array. A separate limit of 8,192 applies across all returned JSON and JSONB fields in one operation. Characters inside strings do not count. |

Reduce the projection or split a large read into smaller bounded queries on limit errors. Large results fail without silent truncation.

Check `error.name` and use `error.request_id` when present. A missing, empty or invalid setting, a Variable override or a project default cannot authorize access. Check the effective value's source on `PG_CONFIG`. Delete an unwanted Cell override to restore the shared Secret on the next snapshot. Restart the local session after changing a dedicated input file.

- `PG_PARAM` rejects a parameter in the SDK. `PG_BUSY` signals exhausted capacity. `PG_DATABASE` reports a database error.
- On `PG_UNAVAILABLE`, check feature availability for the Space and service connectivity. On `PG_DENIED`, check the host and port against the allowed destinations.
- `PG_ROW_COUNT`, `PG_DECODE`, `PG_UNSUPPORTED` or `PG_RESULT_TOO_LARGE` can follow execution. An update with a returning clause may already have taken effect.
- On `OUTCOME_UNKNOWN`, a lost response or a timeout, **check the original write before sending another**. Use a unique business key and a durable result in the database. The SDK never replays a statement. See reuse and cancellation (`examples/postgres/README.md#ex-pg-03`).

For direct WIT bindings, the `application` world in `crates/cell-sdk/wit/resources.wit` imports `cell:platform/postgres@1.0.0`. Pass a key to `connect`. Give `run` the invocation handle, one SQL statement, a JSON array of parameters and the execute flag. It returns a JSON string encoding an array of row objects or the affected count. Each failure contains a name, message and request ID.
