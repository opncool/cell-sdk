<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="resource-examples"></a>

# Resource examples and design patterns

Examples · Stream capacity KV and follow a sparse cursor (`examples/checkout/README.md#ex-data-03`) · Edit a nested document under a version guard (`examples/checkout/README.md#ex-data-06`)

These nine scenarios use the public SDK. Run the [checkout example](checkout.md#resources-live) in an isolated project to inspect the results. Each Rust block is checked independently against the SDK for `wasm32-wasip2`. The compiled component in `examples/checkout` also exercises the host calls and recovery paths.

### 1. Choose a resource for each part of an application

Consider a store that takes orders and generates reports.

| Data | Resource | Why |
| --- | --- | --- |
| Payment endpoint and token | Variable and Secret | Read both from one configuration snapshot. Keep the token out of responses and logs. |
| Customers, orders and stock | Tables | Enforce unique order numbers, customer references and conditional stock updates. |
| Customer surveys and preferences | Documents | Preserve nested JSON and update individual paths. |
| Progress of a report job | Standard KV | Rebuild progress if needed. Use a TTL to expire it. |
| Complete report snapshots | Capacity KV | Read a result by key, either in full or as a stream. |
| Invoices in PDF format | Files | Publish and download files by path and recover interrupted uploads. |

All of these resources belong to the current Space. The application defines its own keys, such as `order-42`, independently of any internal Space, table or collection ID. Cells in the same Space can share order data. Each application checks whether the user may access a particular order.

<a id="orders"></a>

### 2. Prevent duplicate orders and overselling

Examples · Reserve once and roll back incomplete orders (`examples/checkout/README.md#ex-data-05`)

In the single-shop checkout example, `checkout_orders` has a unique `order_no`. The [multi-shop model](data-models.md#table-model) uses a composite key instead. Seed the customer and insert an inventory row with `sku="demo"` and `qty=5` before reserving two units. The caller supplies a customer record ID obtained from the authorized customer lookup.

```rust
use cell_sdk::resources;
use serde_json::{Value, json};

async fn reserve(order_no: &str, customer_id: &str) -> resources::Result<Value> {
    resources::atomic(&[
        json!({"resource":"tables","action":"insert","body":{
            "name":"checkout_orders","values":{
                "order_no":order_no,"customer":customer_id,"sku":"demo"}}}),
        json!({"resource":"tables","action":"update","body":{
            "name":"inventory","key":{"sku":"demo"},
            "increment":{"qty":-2},"required":true,
            "filter":[{"field":"qty","op":"gte","value":2}]}})
    ]).await
}
```

The conditional update must affect a row. If the SKU is missing or fewer than two units remain, `required: true` aborts the batch, including the earlier insert. `POST /orders/reserve` performs the same transaction with typed table handles.

| Test | Expected result |
| --- | --- |
| Submit one valid order | Three units remain and one order exists. |
| Repeat the same order number | The unique constraint fails and the second stock change rolls back. |
| Request more than the remaining stock | The entire batch fails. No order succeeds without a stock deduction. |
| Reset stock to two. Submit two concurrent orders for two units each with different order numbers. | One order succeeds and stock reaches zero. The failed order leaves no record, index entry, unique key or reference. |
| Insert the order first, then require a deduction for a missing SKU | The update matches zero rows. The entire batch rolls back, including the insert. |
| Reference a missing customer | The batch fails without leaving a dangling reference. |
| Lose the commit response | Keep the outcome unconfirmed and look up the order number before retrying. |

When an order exists, compare its customer, items and other key request fields with the original request. A single lookup that finds nothing can race with a commit still in progress. A safe retry here reuses the same order number, relies on the unique constraint and rolls back the whole batch on conflict. If the application can delete or reuse order numbers, provide another way to verify the original operation. Only APIs that explicitly support replay can return the original result.

Call the payment provider outside the transaction. Use the order or payment operation ID as the provider's idempotency key and store a verifiable payment state in Tables. A short-lived standard KV marker can save work. After expiry or a disconnect, reconcile the order and payment records with the provider's result. A local transaction cannot make the external charge atomic.

### 3. Count events and create expiring markers

```rust
use cell_sdk::resources::{self, SetOptions};
use serde_json::Value;

async fn count_start() -> resources::Result<Value> {
    resources::kv().incr("metrics/export_started", 1).await
}

async fn claim_job(worker_id: &str) -> resources::Result<Value> {
    let options = SetOptions {
        if_absent: true,
        ttl_seconds: Some(300),
        ..SetOptions::default()
    };
    resources::kv().set_with("jobs/run-42/worker", worker_id, options).await
}
```

Independent counters can use separate keys. In the checkout example, `cell invoke -X POST /views --body-json '{"sku":"book"}'` increments only the book's counter. Omit `sku` to increment the shared counter. Keep a single atomic operation for a balance, a stock check or any other invariant that must hold across writers.

If two requests each add one to a missing counter, the final count is two. The service performs the increment atomically. If two workers try to create the same marker, only one succeeds. A worker can create it again after it expires. This example chooses 300 seconds for the job.

A worker can outlive its marker. A TTL alone cannot prevent that worker from acting after a new worker takes over. For effects that must happen only once, check the current operation ID and state before acting.

| Operation | Result |
| --- | --- |
| Store JSON `null` | `get_entry` returns an entry with `value=null` and a version. |
| Read a missing or expired key | `get_entry` reports no entry. |
| Update version `a` successfully | The service returns version `b`. |
| Write again using `a` | The condition fails and `b` remains current. |
| Write the same value or change the TTL | The service returns a new version. |

### 4. Stream large snapshots and follow pagination

Save the full JSON output of a computation, then process the reports still available under `reports/`.

```rust
use cell_sdk::resources;
use serde_json::Value;

async fn report_page(after: Option<&str>) -> resources::Result<Value> {
    resources::capacity().list("reports/", after, 20).await
}

async fn report_size(key: &str) -> resources::Result<usize> {
    let mut reader = resources::capacity().read_stream(key).await?;
    let mut bytes = 0;
    while let Some(chunk) = reader.next_chunk().await? {
        bytes += chunk.len();
    }
    Ok(bytes)
}
```

Take `next` from the listing and pass it unchanged as `after`. Listing returns candidate keys without downloading their values. A candidate can expire before its read. Skip only a confirmed missing entry. Propagate permission, transfer and service failures. See `examples/checkout/src/recipes.rs` for the full loop across requests.

Suppose both keys on the first page have expired and still appear in the list. Both reads report missing entries. Follow the cursor anyway to reach valid reports on the second page. Stop only at the explicit end signal. Pages may reflect changes made while you iterate.

If a write disconnects, a subsequent missing key is inconclusive. The write may have succeeded before the key expired or someone deleted it. Keep the outcome unconfirmed or provide application-level verification. Use Files when you need to recover the original publication receipt.

### 5. Edit JSON documents by path

Start with this document in the `drafts` collection.

```json
{"status":"draft","customer":{"id":"c-1","name":"Lin"},"total":199.9,"notes":"first","vendor.code":"A17"}
```

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn change_notes(id: &str, version: &str) -> resources::Result<Value> {
    let drafts = resources::open(Model::Documents, "drafts", None).await?;
    drafts.call("update", json!({
        "id":id, "if_version":version, "patch":{"notes":"approved"}
    })).await
}
```

The service returns a new version with updated notes and preserves the other top-level fields.

| Operation | Result |
| --- | --- |
| Set `notes=null` | The field exists with a null value. |
| Remove `notes` | The field is absent. |
| Set `customer={"name":"Qin"}` | The entire object is replaced, so `id` disappears. |
| Set `["customer","name"]` to `"Qin"` using `set` | Only the name changes. The ID stays intact. |
| Include `["customer","name"]` in `remove` | Only the name disappears. The ID stays intact. |
| Patch a missing document ID | The service reports a missing document without creating one. |
| Supply a stale version | The entire patch fails with a conflict. |

To edit only the nested name, specify the path. Include the expected version if the edit depends on what you last saw.

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn change_customer(id: &str, saved_version: &str) -> resources::Result<Value> {
    let drafts = resources::open(Model::Documents, "drafts", None).await?;
    drafts.call("update", json!({
        "id":id, "if_version":saved_version,
        "set":[{"path":["customer","name"],"value":"Qin"}]
    })).await
}
```

On conflict, compare the current document with the intended change before deciding how to proceed.

Use `["vendor.code"]` for the literal key containing a dot and `["customer","id"]` for a nested key. A string such as `"199.90"` has a different type from the number `199.9`.

<a id="file-upload"></a>

### 6. Recover concurrent uploads to the same path

Examples · Upload directly and check a private receipt (`examples/checkout/README.md#ex-data-08`)

Assume `branding/logo.svg` is at version `v10`. The version numbers below are labels for this example. Real versions are opaque.

```rust
use cell_sdk::resources::{self, UploadOptions, UploadReceipt, UploadTicket};

async fn start(upload_id: &str, version: &str, size: u64) -> resources::Result<UploadTicket> {
    let mut options = UploadOptions::new(size);
    options.if_version = Some(version);
    resources::files().create_upload("branding/logo.svg", upload_id, options).await
}

async fn complete(upload_id: &str) -> resources::Result<UploadReceipt> {
    resources::files().complete_upload(upload_id, Some("branding/logo.svg")).await
}
```

Match `UploadTicket::Ready` for a temporary upload address and Unix `expires_at`. PUT exactly the specified bytes, including zero for an empty file. Call `complete_upload` after the PUT succeeds. If you receive `UploadTicket::Published`, use `result` and skip the PUT. In Rust, `UploadReceipt` contains `upload_id` and `file`. In JSON the fields of `file` appear at the top level. Use `status(upload_id)` to inspect `uploading`, `published`, `aborted` or `expired`. A published status includes `result`. To cancel an unfinished transfer, use `abort_upload(upload_id, Some(path))`. The PUT expires within 15 minutes. Repeating confirmation within one hour of publication returns the original receipt even after a replacement.

Generate and retain a fresh UUID for `upload_id` before starting. Give the signed URL only to the authorized transfer client. Keep the URL out of logs and agent tool output.

```mermaid
sequenceDiagram
    participant A as Upload A
    participant B as Upload B
    participant P as Cell Files
    A->>P: Start A against v10
    B->>P: Start B against v10
    B->>P: Complete B after transferring bytes
    Note over P: Publish v11 and record B's result
    P--xB: Success response lost
    A->>P: Complete A
    P-->>A: Conflict, current version v11
    B->>P: Confirm B using the original ID
    P-->>B: Original success at v11
    Note over P: A separate upload publishes v12
    B->>P: Confirm B again
    P-->>B: Original result v11, path stays at v12
```

| Status of the original upload | Action |
| --- | --- |
| Confirmed success | Accept the original receipt. Use `stat` separately to check the current path version. |
| In progress or unconfirmed | Keep the ID, show the current status and check again. |
| Confirmed uncommitted and resumable | Continue using the same ID and conditions. |
| Conflict | Report it. If you decide to overwrite, inspect the current state and explicitly start a new operation. |
| Canceled or expired | Start a new upload only if the user still wants to publish. |

A completed byte transfer, a visible object or a single missing result cannot establish the outcome of publication. The original operation may still be committing. Keep the upload ID until you can verify the outcome. An aborted upload can be inspected for five minutes. Reuse it only for the original target and intent.

Store the durable ID separately from credentials. Each status or completion request checks the Space and operation ownership. A WIT handle can expire at the end of a request, so use the stable operation ID for recovery across requests. If cancellation wins the race, publication stops. Canceling after publication leaves the result intact. Keep temporary URLs out of logs. Resume interrupted transfers only while the returned capability is valid and the storage service supports resumption at that point.
