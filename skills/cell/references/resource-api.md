<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="resource-interfaces"></a>

# Resource access through cell_sdk, WIT and the Cell API

Examples · Read a counter via asynchronous WIT and a bounded timer (`examples/wit-counter/README.md#ex-dev-08`)

| Interface | Use it for | What you work with |
| --- | --- | --- |
| `cell_sdk` | Rust application code running in a Cell | Typed models, resource handles, application values and operation results |
| Versioned asynchronous WIT | Component bindings between a guest and its host, including other guest languages | Values, errors, handles, asynchronous results and stream lifetimes |
| Cell API | Local scripts, debugging tools, test data and integration tests | Authorized resource operations without running the application's Wasm entry point |

The SDK and Cell API share models, queries, constraints, transaction rules, TTL behavior and upload recovery semantics. Web, CLI and development tools use the current member's role. For instance, a Viewer can inspect a table definition but cannot read order contents. Deployed code uses resources in its Space. Changing the deployer's role affects that person's subsequent management actions.

### Resource names, versions and operation IDs

Check the handbook and public types for your version to see which queries and transaction combinations are supported. Use the runtime context and resource lists to identify the environment, Space and available resources. Inspect definitions for active views, indexes and dependencies. Look up progress and recovery information by operation ID. Inspection requires the corresponding permissions and leaves missing resources uncreated.

Open tables and collections by name. Rust can derive the table name from the [model declaration](data-models.md#table-model). The service reuses compatible resources. It creates a missing resource only when you choose open-or-create and provide a sufficient model definition. On incompatibility, review the structured differences and explicitly plan the change. The service manages internal table, collection and field IDs. If a resource is deleted and recreated under the same name, old handles cannot silently access the replacement.

| Identifier | How to use it |
| --- | --- |
| Current Space and Cell | The SDK uses the trusted runtime context. Tools can select only authorized targets. Supplying an ID grants no access. |
| Table or collection name, key or path | Choose a logical name in your application. Prefixes alone create neither containers nor permission boundaries. |
| Record or document ID | Use the result of a write or an address the model supports. Keep it distinct from the resource ID. |
| Service version | Pass this opaque value back unchanged when specifying an expected version. |
| Definition or view version | Identifies the model and compatibility view, independently of record, code and configuration versions. |
| Upload or schema operation ID | Check the original operation's progress or result separately from the current resource version. |

Cell resolves shared Space configuration and Cell overrides as strings. It injects a complete snapshot into the WASI instance. `config::get(key, default)` and `config::require(key)` read the instance environment without per-key network calls, dedicated WIT configuration operations or duplicate declarations in `cell.json`. A missing key selects the default for `get`. An empty value stays empty. Distinguish an unset key, an omitted update, an explicit empty string and a deletion. The Variable or Secret kind determines sensitivity and permissions.

### WIT and stream lifetimes

Guests using WIT bindings directly follow the same resource rules as the Rust SDK. Represent exact decimals as decimal strings and document paths as segments. The file `crates/cell-sdk/wit/resources.wit` defines the asynchronous calls and stream interfaces for `cell:platform@1.0.0`.

Ordinary resource handles depend on the current host context. To recover an upload or schema change across requests, use its stable operation ID. The service rechecks the Space and ownership. Releasing a stream or transaction at the end of a request is separate from canceling a durable upload. Cancellation affects only the resources owned by that request. For large transfers use the stream interfaces to preserve backpressure, deadlines, close semantics and errors. A whole-body interface must hold the body in memory.

Use structured filters, projections, ordering and joins. Choose the [pagination contract](api-and-mcp.md#pagination) for the operation. A missing value differs from a stored JSON null. A failed read does not establish absence.

<a id="local-resource-development"></a>

### Local configuration and storage with cell dev

The host supplies local or deployed resources to the same `cell_sdk` calls. You can run `cell dev` without a cloud account, Space, Cell or cloud credentials. Application code needs no environment switch or separate storage endpoint.

| Facility | Local default |
| --- | --- |
| Wasm, SDK and WIT | Run locally with the same application interfaces and error semantics. |
| Variables and Secrets | Cell loads a complete snapshot of local string values into WASI. Read by key without duplicate declarations. |
| Standard KV, Tables and Documents | Cell sets up persistent local storage. |
| Capacity KV and Files | Cell uses local directories. Capacity KV checks individual key expiry to the second and lists candidates. Files supports publication and recovery. |
| Cell API | The local development session can access the same resources without invoking the Wasm application. |

For local keys outside `env`, prepare a dedicated `.env` file and select it with `--env-file .env`.

```text
# Example for a fresh development project.
PAYMENT_URL=https://pay.example.com
PAYMENT_TOKEN=<supply-from-a-local-secret-source>
```

Keep `.env` private and exclude it from commits and build artifacts. A key's name alone does not determine sensitivity. For projects with declarations, see the [local filtering and override rules](configuration.md#environment).

The [checkout configuration walkthrough](settings-and-evolution.md#config-local-cloud-example) uses one SDK function locally and in the cloud. It covers inheritance, overrides, restoring inheritance, missing values, defaults, empty strings and parsing errors.

Cell stores project data in `.cell/resources/`. A matching cloud Space or Cell name and a configured cloud CLI profile leave this data isolated. A missing, failed or unsupported local operation never falls back to cloud storage. Cell handles local persistence and recovery without a separate storage service. Deployments do not upload or sync local data automatically.

The first downloads of the CLI, SDK and build dependencies may require network access. After caching them and replacing external HTTP dependencies with local mocks, you can run `cell dev` and local resource commands offline. Verify cloud performance and concurrency separately in the target environment.

### Local Cell API

[`cell resource`](checkout.md#resources-live) discovers the project's loopback development session and uses the identity and data managed by `cell dev`. If the CLI asks you to start a development session, check that `--manifest-dir` points to the running project.

The Cell API lets authorized tools prepare data, inspect and evolve models, run queries, perform supported atomic operations and test upload recovery. Guests use the fixed runtime context. Tools use the caller's authorized context. Supplying a Space ID, Cell ID, arbitrary endpoint or authorization header cannot expand either context's permissions.

Direct upload URLs from the SDK or Cell API authorize only that transfer. Save the upload ID separately so you can check its status and confirm the original result.

### Errors, retries and atomicity

Branch on machine-readable categories. The table describes their meanings. Consult the public types for exact enum names and use message text only for diagnostics.

| Outcome | What to do |
| --- | --- |
| Missing or expired | Distinguish this from a stored null. Decide whether to create a value or report the absence. |
| Access denied | Check the Space, target and resource ownership. For management tools, check the member's current permissions. |
| Incompatible model or invalid view | Inspect the current state. Plan a schema change or adapt the application. |
| Version precondition failed | Read the latest value and decide whether to merge or resubmit. Avoid unconditional overwrites. |
| Unique key or reference conflict | Check the business key and relationships separately from version conflicts. |
| Confirmed rollback or no effect | Retry only if the operation permits it and time remains. |
| Unconfirmed commit | Check the original operation ID or unique business key. The outcome may still be pending. |

The SDK, WIT and Cell API preserve stable error categories, safe explanations, relevant fields or versions and correlation IDs. SDK errors express HTTP precondition semantics directly. Retry reads and safe replays within a shared time budget. A network failure alone cannot justify replaying a create, increment or commit.

Check the supported operations for each atomic boundary. Configuration batches, single-key KV operations, single-document patches, supported Tables and Documents transactions, and file publication each have their own scope. Ordinary bulk operations offer no implicit transaction. External payments and large uploads fall outside a general database transaction. Keep interactive transactions short. Local cancellation alone cannot prove that a remote transaction rolled back.

<a id="versioned-delete"></a>

#### Delete the current value or a specific version

Examples · Inspect partial batch results and delete safely (`examples/checkout/README.md#ex-data-10`)

Both KV types, Tables records, Documents and Files paths support `delete(target)`. This removes the value current at execution time and succeeds if the target is already absent. Capacity KV supports only this form. Standard KV, Tables, Documents and Files also support `delete_if_version(target, version)`. Obtain the version from a read or the target's metadata.

```rust
use cell_sdk::resources;
use serde_json::Value;

async fn delete_job(key: &str) -> resources::Result<()> {
    let state = resources::kv();
    if let Some(entry) = state.get_entry::<Value>(key).await? {
        state.delete_if_version(key, &entry.version).await?;
    }
    Ok(())
}
```

- If the target changed, expired, disappeared or was recreated, the old version conflicts and current data stays intact.
- If a regular delete loses its response, avoid automatic retries. Another job may already have reused `jobs/42`.
- A conditional delete can be retried within a limit using the original version. A conflict on retry does not establish that the first delete failed. If you cannot verify the original outcome, report it as unconfirmed. Deleting a newer version requires a fresh decision.

<a id="resource-code-generation"></a>

### Implement and verify against your release

In the public kit, inspect `crates/cell-sdk/src/config.rs`, `crates/cell-sdk/src/resources.rs` and `crates/cell-sdk/wit/resources.wit`. Compare the [checkout example](checkout.md#resources-live) with the types and arguments for your release. Run `python3 scripts/dev/sync-developer-docs.py --check --check-examples` at the kit root to verify the references, parse JSON, check shell and JavaScript syntax, and compile the Rust blocks in this handbook for Wasm. The check never executes sample commands.

Read configuration strings with `config::get(key, default)` or `config::require(key)`. Treat missing keys and empty strings separately. Parse numbers, booleans and JSON in application code without duplicating key lists in `cell.json`. Follow each data resource's own rules for null and missing values.

Identify the source of truth, unique keys, references, sort order and transaction scope. Translate the examples into tests for successful requests, conflicts and recovery from unknown outcomes. Use the same scenarios across SDK or WIT calls and Cell API tools. Where relevant, test these cases:

- Prepare data locally through the CLI and read it from a Cell.
- Share data within a Space and isolate identically named resources across Spaces.
- Submit a stale version and check that concurrent changes survive.
- Replace a document field and compare the result with a targeted path edit.
- Recover an upload's original receipt after a newer version reaches the same path.

Record the version, entry point and result of each test. Evaluate concurrency and performance against the deployed service as well as the local setup.
