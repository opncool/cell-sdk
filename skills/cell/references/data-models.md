<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="resource-selection"></a>

# Choose a resource

Examples · Count views and reserve an expiring offer (`examples/checkout/README.md#ex-data-02`)

| Resource | Purpose | Examples | Key behavior |
| --- | --- | --- | --- |
| Variables | Change settings independently of releases | Feature flags, upstream URLs, thresholds | Each request sees a complete snapshot. Best for infrequent changes. |
| Secrets | Control access to sensitive values | Payment keys, external API tokens | Management and value access have separate permissions. Cell manages encryption and key rotation. |
| Standard KV | Update small values by key | Caches, counters, short-lived markers | Atomic operations on one key, conditional writes and TTL. |
| Capacity KV | Store large objects and snapshots | JSON exports, computation results, archives | Whole-value or streaming replacement, second-level expiry and relaxed listings. No conditional writes or increments. |
| Tables | Enforce structure and relationships | Orders, inventory, users, ledger entries | Schemas, unique keys, references, joins, exact values and transactions. |
| Documents | Read and edit flexible JSON by ID | Preferences, drafts, third-party payloads | Literal keys, nested updates and atomic patches. |
| Files | Track files by path through upload and publication | Images, attachments, downloadable reports, direct uploads | Streams, metadata, conditional publication, repeatable confirmation and recovery. |

Use capacity KV for large JSON that you read and write as a whole. Use Documents if you frequently edit internal paths. For filenames, upload sessions and controlled downloads, choose Files. Enforce unique emails, order numbers and referential integrity in Tables. A client-side lookup followed by a write leaves a race.

<a id="config-by-key"></a>

### Read Variables and Secrets by key

Examples · Resolve Variables, Secrets and empty overrides (`examples/checkout/README.md#ex-data-01`)

Configuration suits settings read by many requests and changed infrequently by administrators or authorized tools. Both Variables and Secrets store strings. The host injects a complete snapshot into the Cell's isolated WASI environment. The SDK's `config` module reads standard environment variables. Once you configure a key for a Space or Cell, you can use it without repeating its name or classification in `cell.json`.

Each refresh loads shared and Cell-specific values from one snapshot and switches the merged configuration as a unit. Each request sees a single version. New and dynamically selected keys work after a full refresh without repackaging or redeploying. The host reports authorization, loading, decryption and environment setup failures separately from missing keys. SDK reads use the same values as direct environment access without extra WIT or remote requests.

| SDK call | Behavior |
| --- | --- |
| `config::get(key, default) -> String` | Returns the default only for a missing key. Leaves stored configuration unchanged. |
| `config::require(key) -> Result<String, config::Missing>` | Reports a missing key by name without exposing secret values. |

Both preserve empty strings. `require` checks presence only. Validate format, ranges and nonempty values in your application. `get` returns a `String` directly.

```rust
use cell_sdk::config;

fn payment_endpoint() -> Result<(String, u64), &'static str> {
    let url = config::require("PAYMENT_URL").map_err(|_| "Missing PAYMENT_URL")?;
    let timeout_ms = config::get("TIMEOUT_MS", "3000")
        .parse().map_err(|_| "Invalid TIMEOUT_MS")?;
    Ok((url, timeout_ms))
}
```

Use Variables for ordinary settings and Secrets for sensitive data. Set secrets through Cell management tools. Keep only the key names in source and examples. Encode numbers, booleans and JSON as strings. A malformed `TIMEOUT_MS` fails parsing even when a default exists.

A Cell can override a shared `PAYMENT_URL`. The host merges only that Cell's entries with the Space's shared values. A stored empty string takes precedence. The application gets the complete version for that request.

| Change | Result |
| --- | --- |
| Omit a value in an update | Preserve its value and classification. |
| Save an empty string | Override any inherited value with an empty string. |
| Save the text `"null"` | Store the four characters `null`. |
| Submit JSON null, a number, boolean, object or array | Reject the input. Encode the value explicitly as a string. |
| Delete a configuration entry | Remove it from that source and reevaluate inheritance. |
| Update a URL and secret in one batch | Commit or reject the entire batch. |
| Save successfully | The change is durable. Check separately which version each running instance has loaded. |

To rotate a shared `PAYMENT_URL` together with a Cell-specific `PAYMENT_TOKEN`, update both sources in one batch. After the switch, new requests use both new values and in-flight requests keep both old values.

Hosted replicas cache complete snapshots for two seconds. A failed refresh blocks execution until a complete snapshot is available. Cell handles storage encryption, key wrapping and platform access credentials. If your application needs end-to-end encryption, define its requirements separately and use established encryption libraries.

When `WELCOME_BANNER` is missing, the example returns `Welcome`. Saving an empty string returns an empty string. Deleting a Cell override reveals the shared value if available. With no inherited value, `get` uses its default and `require` reports a missing key. Never save a masked secret placeholder as its value. Local and cloud settings follow the same rules. See the [configuration walkthrough](settings-and-evolution.md#config-local-cloud-example).

### Standard KV

Choose standard KV for independently updated values. A prefix such as `jobs/job-42/` helps list related keys without creating a container or permission boundary. Use atomic `incr` for counters. A read, increment and overwrite can lose concurrent updates.

```rust
use cell_sdk::resources::{self, SetOptions};
use serde_json::Value;

async fn finish_job(key: &str) -> resources::Result<Option<Value>> {
    let state = resources::kv();
    let Some(old) = state.get_entry::<String>(key).await? else {
        return Ok(None);
    };
    let options = SetOptions {
        if_version: Some(&old.version),
        keep_ttl: true,
        ..SetOptions::default()
    };
    state.set_with(key, "finished", options).await.map(Some)
}
```

Use conditional creation to write only when absent and an expected version to update what you read. Ordinary `set` replaces the whole value. Versions are opaque and change even for a write of the same value or a TTL change. On conflict, reevaluate the state before retrying.

For nullable text, `resources::kv().get::<Option<String>>(key).await?` returns `None` for a missing key, `Some(None)` for stored JSON null and `Some(Some(text))` for text. A type mismatch produces a decoding error. Use `get_entry` when you also need the version.

Expired entries disappear from reads and listings even if physical cleanup runs later. TTL provides no event notification. Avoid tying entitlements or inventory changes to physical deletion. Ordinary batches do not provide transactions.

An in-progress marker reduces duplicate work but can expire, and a payment may succeed even if its response is lost. For financial operations, keep an operation ID, use the provider's idempotency support and retain a verifiable record. See [Orders](transactions.md#orders).

### Capacity KV

Store complete results under keys such as `reports/2026-12-12/sales.json`. Ordinary and streaming operations access the same bytes. Each overwrite can specify a TTL in seconds. Omitting it clears any previous deadline. The last complete write to take effect wins. Include a run ID in the key to keep separate results.

**TTL starts when a large upload is initialized.** With `ttl_seconds: Some(3600)`, an upload started at 10:00 and completed at 10:20 expires at 11:00. Pauses and retries count against the hour. Completion at or after 11:00 leaves the key immediately unreadable, even if a listing still shows it.

```rust
use cell_sdk::resources;
use serde_json::Value;

async fn snapshot(key: &str, chunks: impl Iterator<Item = Vec<u8>>) -> resources::Result<Value> {
    let mut writer = resources::capacity().write_stream(key, Some(3600)).await?;
    for bytes in chunks {
        writer.send(&bytes).await?;
    }
    writer.finish().await
}
```

- **Reads respect the expiry second.** From that second, `get`, `read_stream` and `stat` report a missing key. Use `stat` to inspect size and optional expiry without reading the body. Streaming supports backpressure without loading a complete byte array or JSON tree.
- **Listings return candidates.** Cloud cleanup runs asynchronously by day, and local cleanup may also lag. `list` pages through keys and summaries by prefix and can include expired objects. Read each key to confirm availability. Even if all reads fail to find data on a page, check the continuation token.
- **Writes replace whole objects.** Capacity KV has no service version, conditional creation, versioned overwrite or conditional deletion. Use standard KV for conditional updates to small values or Files for concurrent file edits.

If a write disconnects, the outcome can remain unknown. Later absence or a different value doesn't prove the write failed. For durable upload sessions with recoverable results, choose Files.

### Tables

Use Tables for structured data with uniqueness or relationship constraints. Reuse compatible schemas. Review differences and apply explicit changes when the model changes. Routine CRUD leaves the schema intact.

<a id="table-model"></a>

#### Declare table names and constraints in Rust

Several shops can share one order table. The public SDK uses `resources::TableModel`, `NAME` and `schema()`. Here is the customer and order relationship used by `examples/checkout/src/tables.rs`. Choose an explicit, stable table name. The primary key allows one order number per shop.

Each primary key, unique key or index accepts **1 to 16 fields** in declaration order. Encoded keys can occupy up to 1,500 bytes. Each table allows three indexes on Free and six on Pro or locally, including the primary key. Avoid adding an ordinary index whose fields duplicate another key or form its leading prefix. After a downgrade, existing indexes remain usable. Remove excess indexes before adding more.

```rust
use cell_sdk::resources::{self, Ref, TableModel};
use serde_json::{json, Value};

struct Customer;
impl TableModel for Customer {
    const NAME: &'static str = "checkout_demo_customers";
    fn schema() -> Value {
        json!({"primary":["code"],"fields":{
            "code":{"type":"string"},"name":{"type":"string"}
        }})
    }
}

struct Order;
impl TableModel for Order {
    const NAME: &'static str = "checkout_demo_orders";
    fn schema() -> Value {
        json!({"primary":["shop_id","order_no"],"fields":{
            "shop_id":{"type":"string"},"order_no":{"type":"string"},
            "customer":{"type":"reference","table":Customer::NAME},
            "status":{"type":"string"},"created_at":{"type":"timestamp"}
        },"indexes":[{"name":"recent",
            "fields":["shop_id","customer","status","created_at"]}]})
    }
}

async fn insert_order(code: &str, number: &str) -> resources::Result<Value> {
    let customers = resources::open_table::<Customer>().await?;
    let customer = customers.call("get", json!({"key":{"code":code}})).await?;
    let orders = resources::open_table::<Order>().await?;
    orders.insert(json!({
        "shop_id":"shop-1","order_no":number,
        "customer":Ref::<Customer>::from_record(&customer)?,
        "status":"paid","created_at":"2026-12-12T10:00:00Z"
    })).await
}
```

Create the referenced table first during setup with `resources::open_or_create_table::<Customer>().await?`, then create the order table. Use `open_table` when serving a request that requires a prepared model. A missing customer prevents insertion. A duplicate business key raises a conflict. To update selected fields on conflict, use the `upsert` action with `conflict_target: "primary"`, `values` and `changes`. The checkout seed uses this inside a transaction so that rerunning it preserves the example's row count.

An upsert returns `matched_key: null` on insertion. When it updates an existing row, `matched_key` lists the columns of the unique key in your selected view. Check all of them, allowing for explicit edits to a key. On a single-row result, `normalized` identifies any supplied values returned in canonical form, for example `{"price":"decimal","seen":"timestamp"}`. The other possible conversion is `reference` to a canonical UUID. Ordinary strings and JSON must match exactly. In particular, `"0001"` and `"1"` are different product codes.

<a id="tables-query-example"></a>

#### Query customers through orders and orders through line items

Examples · Join tables and compare two pagination modes (`examples/checkout/README.md#ex-data-04`)

Run `POST /orders/seed` from [the checkout example](checkout.md#resources-live) to create a customer, order and three lines. The `recent` index uses equality on shop, customer and status followed by a range on the creation timestamp. The detail query follows two references without doing a separate lookup per line. Use the alias for the joined field in both filters and projections.

```rust
use cell_sdk::resources::{self, Model, Page, Pos};
use serde_json::{json, Value};

async fn lines(page_index: u64) -> resources::Result<Page<Value>> {
    let lines = resources::open(Model::Tables, "checkout_demo_lines", None).await?;
    lines.browse(json!({
        "joins":[{"field":"order_ref","as":"parent"},
                 {"from":"parent","field":"customer","as":"buyer"}],
        "filter":[{"field":"parent.shop_id","op":"eq","value":"shop-1"},
                  {"field":"parent.order_no","op":"eq","value":"web-0042"}],
        "select":["line_no","product","parent.order_no","buyer.name"],
        "pos":Pos { page_index, page_size:2, order_by:vec!["line_no.asc".into()] }
    })).await
}
```

For an exact count, give the same query object to `handle.query(args).await?` on a table. For documents, the equivalent counted operation is `handle.call("list", args).await?`. `handle.browse(args)` works on both. It sets `no_total: true` and returns `Page<Value>`. Read joined values from `item.joins.parent.values` and `item.joins.buyer.values`. In this dataset the first page contains two lines with `has_more=true`. The next contains the last line with `has_more=false`.

[Page indexes](api-and-mcp.md#pagination) start at zero. In counted mode, three line items at two per page yield `total_items=3` and `total_pages=2`. Totals refer to the result rows after joining and filtering.

The server breaks ties consistently. Rows and totals, or rows and the continuation flag, come from the same snapshot within each request. Data can change between requests. Skipping totals still incurs the cost of filtering, joins, sorting and skipping earlier pages.

For changes that must commit together, use a supported atomic batch or transaction. Keep interactive transactions short. Handle user prompts, external payments and large uploads outside the transaction. Check the supported Tables and Documents operations before combining them.

Express a rename explicitly as `old_name -> new_name` to preserve field identity. Removing a field from a model leaves the stored field intact. Check indexes, unique keys, references and compatible views before retirement. A retired field name remains reserved in that table. Rolling back code cannot restore cleaned-up data. See [Schema evolution](settings-and-evolution.md#evolution).

### Documents

Use Documents to store flexible JSON by ID and edit individual paths. Keep documents within 121 levels of objects and arrays, including paths created by an edit, so they fit in a batched list response. Objects preserve their keys and values, including nested arrays. Formatting and key order can change. Use Tables for field filters, custom sorting, indexes and joins.

```json
{
  "status": "draft",
  "customer": {"id": "c-1", "name": "Lin"},
  "total": "199.90",
  "notes": "Call before shipping",
  "vendor.code": "A17"
}
```

Use `["customer", "id"]` for nested `customer.id` and `["vendor.code"]` for the literal key containing a dot. Here `total` is a JSON string. Use Tables for orders that need numeric constraints on amounts.

A `patch` updates top-level properties. Setting `customer` to `{"name":"Qin"}` replaces the entire nested object, including its ID. To keep the ID and other properties, set the path `["customer","name"]` atomically. Null is a value. To remove a field, use an explicit removal. Patching a missing document does not create it.

Different documents can be updated concurrently. Supply the expected version to detect competing edits on the same document. For frequently updated summaries, consider independent documents or a summary you can rebuild. Small patches reduce transfer size, though updating a large JSON body still takes work.

List documents in ID order with `list`. Use `pos.order_by` with `["id.asc"]` or `["id.desc"]`, and `no_total: true` when you only need the next page indicator. Use `count` for the number of documents in the current scope.

<a id="file-access"></a>

### Files

Examples · Read and replace a file conditionally (`examples/checkout/README.md#ex-data-07`)

Use Files for small attachments and images. A path such as `invoices/order-42.pdf` is relative and at most 1,024 UTF-8 bytes. Use nonempty segments. Avoid backslashes, control characters, `.` and `..` segments. A prefix conveys no permission. Verify the current user and the user's right to access the record before returning a body or issuing a PUT.

#### Publish a file

Choose `if_absent: true` to create a new path or `if_version` to replace a version you reviewed. The service checks the condition before transfer and at publication. A conflict returns HTTP 412 with `VERSION_CONFLICT`. Check `data.current_version` before deciding how to proceed. With neither condition, the last successful publication wins and can recreate a deleted path.

```rust
use cell_sdk::resources::{self, FileWriteOptions};

async fn create_note(text: &[u8]) -> resources::Result<resources::FileInfo> {
    let options = FileWriteOptions {
        size: Some(text.len() as u64),
        content_type: Some("text/plain"),
        if_absent: true,
        ..Default::default()
    };
    let mut writer = resources::user()?.files().write_stream("note.txt", options).await?;
    for bytes in text.chunks(64 * 1024) {
        writer.send(bytes).await?;
    }
    writer.finish().await
}
```

A stream has no upload ID. A disconnected write can still have committed. Check the original state before deciding whether to write again. For browser or Mini Program input, prefer a [fixed-length direct upload](transactions.md#file-upload). Keep the chosen ID and use the original scope to check its publication.

#### Serve a download or a private preview

```rust
use cell_sdk::{resources, Response};

async fn download_note(version: &str) -> resources::Result<Response> {
    let file = resources::user()?.files().read_stream("note.txt", Some(version)).await?;
    file.into_response()
}
```

Use `None` to read the current version. The reader's `snapshot()` returns the exact size, content type, ETag and version of the selected bytes. Call `next_chunk().await` to process chunks **or** `into_response()` to forward the unread body once. The P3 host streams it without collecting the whole file in Wasm. It sends `Content-Length`, `Content-Type`, `ETag` and `X-File-Version`. The SDK defaults to a private, non-cacheable attachment with MIME sniffing disabled.

Use a dedicated authenticated GET route. Keep untrusted HTML, SVG and other active content as attachments. For a preview, allow only the raster formats your application accepts. Use an image element, release the object URL when the view closes and treat the uploaded type as untrusted. Downloads and previews pass through your handler. No storage read URL is returned.

#### Connect a browser or Mini Program

The private `examples/checkout` service exposes `POST /files` for the four upload actions and `GET /files/{name}` for a download. These are application routes. Checkout stores each signed-in user's files separately and accepts a single safe filename. Keep the Cell secret on your server and add it only to these exact routes on the trusted runtime. Use the [JavaScript adapter](identity.md#application-identity) and the server example in `crates/cell-sdk/js/README.md`. Never expose the rest of Checkout to make file calls public.

```js
// browser is a signed-in webClient. Store the ID before the first network request.
const upload_id = crypto.randomUUID()
const file = document.querySelector('input[type="file"]').files[0]
const { body: info } = await browser.upload("checkout", "/files", {
  file, path: "photo.png", upload_id, content_type: "image/png"
})
const { body: blob } = await browser.download("checkout", "/files/photo.png", {
  query: { if_version: info.version }
})
const preview = URL.createObjectURL(blob)
const image = document.querySelector("img")
image.onload = image.onerror = () => URL.revokeObjectURL(preview)
image.src = preview
```

`upload()` defaults to create-only and sends the bytes once. Use `if_version` for edits. Allow PUT from your application origin in storage CORS and restrict `uploadOrigins` to trusted origins. Send the raw body without Cell credentials or cookies. The browser receives a Blob. For a versioned download, the client checks HTTP 200, the exact length, the ETag and the selected file version. Read `size`, `version` and `etag` on the download result when the endpoint returns file metadata. Mini Programs use an ArrayBuffer in each direction and require exact, registered upload origins without redirects. Call a dedicated session-protected file service from the Mini Program.

`request()` handles JSON, `download()` handles binary responses. Preserve `status`, `requestId`, `retryAfter` and `uploadId` when available. With a lost reply, inspect the ID using `request()` and `{method:"POST", data:{action:"status",upload_id}}`. Do not automatically repeat the PUT. See [limits and metering](configuration.md#hosted-http-limits).

### Combine resources

Choose one authoritative source for each fact. For example, keep orders in Tables, flexible notes in Documents, PDFs in Files and rebuildable task progress in standard KV. Give each copy a clear purpose and source for rebuilding. Keep the payment status in one place.

File uploads, external payments and database transactions commit independently. Use verifiable operation IDs, explicit intermediate states and recovery paths. Define which steps must be atomic and how your application handles uncertain results.
