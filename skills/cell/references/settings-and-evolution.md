<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="config-local-cloud-example"></a>

# 7. Resolve configuration locally and in the cloud

The `checkout` Cell in Space `shop` reads a payment endpoint, a token, a welcome banner, a promotion label and a timeout. Follow the [checkout example](checkout.md#resources-live) to run locally. To reproduce the cloud behavior, use test settings in your own Space.

<a id="checkout-config"></a>

#### Prepare a local project

Once the CLI and build dependencies are available, create a private `.env` file in the project.

```dotenv
PAYMENT_URL=http://127.0.0.1:18090/mock-payment
PAYMENT_TOKEN=local-test-token
WELCOME_BANNER=
TIMEOUT_MS=1000

# Leave PROMO_LABEL unset.
```

This example assumes a local mock on port `18090`. Choose an available port for your test. The token is synthetic. A `.env` file carries no Variable or Secret metadata, so treat the entire file as private. Keep it out of source control and packages. Obtain real secrets from an authorized source. Where configuration includes a kind, preserve it rather than guessing from the key.

The project only needs its settings in `cell.json`. You can omit the configuration keys.

```json
{
  "name": "checkout"
}
```

Check that every value in `.env` is safe for this application to read, then select it explicitly from the project directory.

```sh
cell dev --env-file .env
```

Cell injects the complete local string snapshot into an isolated WASI environment. You can run without a cloud account, Space or credentials. Missing values and local failures never trigger a cloud lookup. The checkout example only validates payment settings. If you want to test a payment request, use the local mock configured above. Without an explicit file selection, older projects retain their existing declaration filters.

#### Configure the Space and the Cell

Use the Cell management interface to save shared settings for the Space and overrides for the Cell.

| Key | Kind | Space `shop` | Cell `checkout` |
| --- | --- | --- | --- |
| `PAYMENT_URL` | Variable | `https://payments.example.com` | Unset |
| `PAYMENT_TOKEN` | Secret | Set, hidden | Override set, hidden |
| `WELCOME_BANNER` | Variable | `Welcome to our store` | Explicit empty string |
| `TIMEOUT_MS` | Variable | `5000` | Unset |
| `PROMO_LABEL` | Variable | Unset | Unset |

The host resolves the configuration before injecting it into the isolated WASI environment for `checkout`. A Cell value wins, even when empty. An absent key inherits its Space value. Only when both sources lack the key does `config::get` use the code default.

Application code can read the effective Secret. The management interface masks it for display. When saving, preserve the existing value or supply a replacement. Never submit the mask itself.

#### Read both environments with one function

The following function reads the current instance's environment. The application requires a nonempty endpoint and token. Errors identify keys without exposing their values.

```rust
use cell_sdk::config;

struct CheckoutConfig {
    payment_url: String,
    payment_token: String,
    banner: String,
    promo_label: String,
    timeout_ms: u64,
}

fn read_config() -> Result<CheckoutConfig, &'static str> {
    let payment_url = config::require("PAYMENT_URL")
        .map_err(|_| "Missing PAYMENT_URL")?;
    let payment_token = config::require("PAYMENT_TOKEN")
        .map_err(|_| "Missing PAYMENT_TOKEN")?;

    // require checks for presence. This application also rejects empty values.
    if payment_url.is_empty() {
        return Err("PAYMENT_URL must not be empty");
    }
    if payment_token.is_empty() {
        return Err("PAYMENT_TOKEN must not be empty");
    }

    let timeout_ms = config::get("TIMEOUT_MS", "3000")
        .parse::<u64>()
        .map_err(|_| "TIMEOUT_MS must be an integer")?;

    Ok(CheckoutConfig {
        payment_url,
        payment_token,
        banner: config::get("WELCOME_BANNER", "Welcome"),
        promo_label: config::get("PROMO_LABEL", "No current offers"),
        timeout_ms,
    })
}
```

Call `read_config` while handling a request. A payment integration would pass the URL and token to its payment client and return only display values to the user. Keep the token out of logs and responses. The same Wasm artifact can run in both environments without embedded Space IDs, Cell IDs or configuration service addresses. `config::get` returns a `String` directly. Handle errors from `require` and numeric parsing in the application.

#### Check the initial results

| Field | Local development | Cloud `checkout` |
| --- | --- | --- |
| `payment_url` | Local mock URL | Space payment URL |
| `payment_token` | Synthetic test value | Cell Secret |
| `banner` | Empty string | Empty string |
| `promo_label` | `No current offers` | `No current offers` |
| `timeout_ms` | `1000` | `5000` |

Defaults apply only to missing keys in a successfully loaded environment. They never write back to `.env`, the Space or the Cell. The host reports authorization, decryption, loading and environment setup failures directly.

#### Test each change independently

Start each row from the initial settings. Read the effective environment after a full refresh. The same missing, empty and default rules apply locally after reloading `.env`.

| Change | Result |
| --- | --- |
| Save an empty Cell banner | `get` returns an empty string, overriding both the shared value and the default. |
| Remove the Cell banner override | `get` inherits `Welcome to our store`. |
| Remove the banner from both sources | `get` returns `Welcome`. |
| Remove only the Cell token override | `require` returns the shared Space Secret. |
| Remove the token from both sources | The function returns `Missing PAYMENT_TOKEN`. |
| Save an empty Cell token | `require` returns an empty string and the application rejects it. |
| Remove the timeout from both sources | `get` returns `"3000"` and the application parses it as the integer `3000`. |
| Save an empty timeout or `abc` | `get` returns the stored string and parsing fails. |
| Save `null` as the banner text | `get` returns the four characters `null`. Configuration values are strings. |
| Set `PROMO_LABEL` to `Weekend offer` | After a full refresh, the application reads the new value without a new key declaration or artifact. |
| Loading, authorization or decryption fails | The host reports the failure even for keys with defaults. |

#### Rotate related settings together

Suppose only `checkout` needs a new payment endpoint and token. Save both overrides atomically in one Cell batch while leaving the shared Space settings intact.

```text
Target: Cell shop/checkout
  PAYMENT_URL:   create the override only if the Cell has no override yet
  PAYMENT_TOKEN: replace the Cell Secret using an authorized input and expected version s1
Result: commit both changes and return the saved versions, or fail the entire batch
```

Use the opaque version returned by the service in place of `s1`. A conflict, denied operation or encryption failure leaves the original settings intact. Supply the Secret through a controlled input. Keep it out of agent context, echoed requests and test evidence. Check which source is effective before changing it. Updating a shared key leaves a Cell override in place.

Request R1 starts with loaded snapshot L1. A successful save confirms persistence. After the full snapshot loads and the host switches to L2, new request R2 uses the new endpoint and token while R1 keeps both old values. In shared mode the host switches pools and drains the old instances. Track saved and loaded versions separately for each instance. No application rebuild is necessary.

Management tools distinguish leaving a setting unchanged, omitting it from an update, saving an empty string and deleting an override. Use an explicit delete to restore inheritance. Submit strings only. JSON null is invalid. Compare `cell resource config list` with the effective values seen by the request, keeping secrets masked.

<a id="evolution"></a>

### 8. Evolve a table while older code still runs

Examples · Plan, apply and recover a schema change (`examples/checkout/README.md#ex-data-09`)

The `tasks` table has a `title` field. New code needs a `summary` field with the same meaning and an optional `priority`.

```text
inspect("tasks") -> current definition S1 and dependencies
plan(source=S1,
     rename title -> summary,
     add optional priority) -> structured plan P
Review compatibility views, constraints, indexes and work on existing data.
apply(P) -> operation E, used to check progress and effective definition S2
Read and write summary through the current view and title through supported older views.
```

Use supported SDK or WIT management operations, or the authorized Cell API. The service assigns field IDs. An explicit rename preserves field identity. Omitting `title` from a model leaves the stored field intact. If someone changes S1 to S1b, the plan conflicts. Inspect the current definition and generate a fresh plan.

A new required field needs a valid default and a backfill for existing data. Account for writes through older views during the compatibility period. To retire `summary`, first end support for affected views, resolve dependencies on indexes, unique keys and references, then remove residual values as planned.

**Retired field IDs and names remain reserved within the same logical table.** After renaming `tasks.title` to `summary`, both names belong to one field. Even after retirement and cleanup you cannot assign either name to another field. Choose a fresh name such as `display_title` for a different meaning. Other tables can still use `title`.

Rolling back application code can cause a structured conflict when an older model tries to reopen `tasks` with a retired field. The error identifies the field. Inspect the current definition and adapt the model. Restarting or clearing a cache cannot restore a retired field or removed data.

If `apply` disconnects, look up operation E or use the supplied recovery identifier before starting another job. Keep definition versions (S1, S2), record versions (d1, d2) and loaded configuration snapshots (L1, L2) separate from SDK, WIT and build versions.

### 9. Use the Cell API during local development

Start `cell dev` in the project, then use `cell resource` in a second terminal to prepare data, inspect models and test conflicts or recovery. These commands use the same local data as the application. They require neither cloud login nor an application request. The [checkout example](checkout.md#resources-live) reads counters and stock through both the CLI and the SDK.

```text
Local tool -> Cell API
  Current development session, resource type Tables, name orders
  Open or create from the model. Use open only for inspection.
Cell API -> tool
  Check the session and permissions.
  Return a resource handle or definition differences, an error category if needed,
  and a correlation ID.
Tool -> write a test order, query it and try a stale version.
Cell -> read the same order through cell_sdk and compare results and error categories.
```

This illustrates the flow. See the [resource reference](checkout.md#resources-live) for actual requests, streams and errors. Local tools use the current development session. Access to a cloud Space requires an authorized Cell identity.

A stale write returns a conflict with available version information. A Viewer who tries to read a document body through the management interface receives a permission error. A commit timeout leaves the outcome unconfirmed until verified. Preserve these distinctions in clients. Streams support backpressure and cancellation so a tool can forward a file without buffering it in full. Coding agents can use the same interface.

### Run the nine checkout scenarios

The scenarios below use the `v0.21.0` source and a matching CLI. For exact calls, use the [SDK, commands and parameters](checkout.md#resources-live) and `examples/checkout/src/` in that kit.

Start a [local session](checkout.md#resources-live) in a fresh copy of the example. Open another terminal in the same directory. Use dedicated test data because changes persist in the project. See `_cell/openapi.json` for the HTTP contract. You can deploy the same source to an isolated Space.

| Scenario | What to run and verify |
| --- | --- |
| 1. Choose resources | `cell invoke -X POST /orders/seed` creates a customer, an order and three line items in one transaction. Repeating the call still leaves one order with three lines. In `tables.rs`, `Ref::<Customer>::from_record(&customer)?` builds a reference from a table record. The service checks the target table, Space and record's existence. |
| 2. Reserve stock | Prepare stock and submit an order with the commands below. Repeating the order number returns 409 and stock stays at three. If stock is insufficient, the inserted order rolls back. `/order` and `/order/transaction` show two ways to commit a document order and its stock change together. |
| 3. Counters and markers | `cell invoke -X POST /views` increments the counter by one. `cell invoke -X POST /offers` uses `SetOptions` to create a marker conditionally. Repeat within 60 seconds to get 412. |
| 4. Capacity KV snapshots | Run `cell invoke -X POST /snapshots` and wait at least one second. Run `cell invoke -X POST /snapshots/next` to get the first page. Pass each non-null `next` value unchanged as `after`, even if `items` is empty. Stop when `next` is null. Try `/stream` for streaming. |
| 5. Document edits | Run `cell invoke -X POST /drafts` and pass the returned `id` and `version` to `/drafts/edit` as `id` and `if_version`. The city becomes null, the postal code stays intact and the `old` field disappears. Reusing the old version returns 412. |
| 6. File receipts | Send `{}` to `/receipts` to stream a sample receipt. For replacements, include `if_version` from the previous result. Reusing a stale version returns 412. |
| 7. Configuration | Use a [dedicated local file](#checkout-config) or the management commands above. `cell invoke /` returns only display values. Test missing keys, explicit empty strings and restoring inheritance. The example validates payment settings without charging anyone. |
| 8. Schema changes | Run `cell invoke -X POST /tasks/plan` and review the proposed rename and field addition. Only if the status is `planned` and you accept the changes, pass the saved `submission_id` and `expected_version` to `/tasks/apply`. Query `/tasks/status` with the original `submission_id`. Planning again returns `ready` and the retained task data. |
| 9. Cross-check results | Run `cell resource` in the same project to access local data. Check stock and both pagination modes with the commands below. For deployed data, use `--cloud --space <SPACE>` and an authorized member session. |

The examples use POST for writes. Supply parameters as a JSON object with `--body-json`. Run the following after scenario 1.

```sh
cell invoke -X POST /inventory
cell resource tables insert --input - <<'JSON'
{"name":"inventory","values":{"sku":"demo","qty":5}}
JSON
cell invoke -X POST /orders/reserve --body-json '{"order_no":"web-0042"}'
cell resource tables get --input - <<'JSON'
{"name":"inventory","key":{"sku":"demo"}}
JSON
cell invoke -X POST /orders/report --body-json '{"page_index":0}'
cell invoke -X POST /orders/report --body-json '{"page_index":1,"no_total":true}'
cell invoke -X POST /orders/report --body-json '{"page_index":0,"no_total":false}'
```

Both `/inventory` and `/orders/report` return `has_more` by default. Pass `"no_total": false` to request `total_items` and `total_pages`. Avoid issuing a separate count on every page or starting the same count again while a request is pending.

In the report, `orders` filters orders using a four-column index and joins customers. The `lines` query joins line items to customers through orders. Standard pagination returns three rows across two pages with a page size of two. Without totals, the second page has one row and `has_more` is false. The service enforces the unique order number and deducts stock. If the response is lost, use the original order number and request details to verify the outcome.
