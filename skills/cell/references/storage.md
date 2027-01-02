<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="managed-resources"></a>

# Configuration and persistent storage

Cell provides configuration, standard KV, capacity KV, Tables, Documents and Files. Use `cell_sdk` or the versioned WIT interface in a handler. Use `cell resource` or the Cell API for scripts, debugging and integration tests. Cell supplies the Space context and checks permissions. Read Variables and Secrets by key without duplicating names in `cell.json`. The same code works with local project data and a deployed Space.

`v0.21.0` includes `cell_sdk::config`, `cell_sdk::resources`, asynchronous WIT and `cell resource`. Start with the [working example](checkout.md#resources-live). The kit checks each Rust block against this SDK. Run the sample project to verify host operations.

<a id="user-storage"></a>
<a id="workspace-storage"></a>

### Choose Space, User or Workspace for each resource

Examples · Share a family shelf with role checks (`examples/folio/README.md#ex-id-02`) · Switch teams without mixing documents or quotas (`examples/team-docs/README.md#ex-id-07`)

Examples · Keep shelves, notes and progress private (`examples/folio/README.md#ex-id-01`)

Use **Space** for shared data and application-authorized queries across accounts, **User** for one application account’s private data and **Workspace** for a team. A single handler can use all three. A Space holds trusted application code and its resources. A Realm manages application accounts and Workspaces. Each isolated partition belongs to one Space and Realm.

| Resource | Space (default) | User | Workspace |
| --- | --- | --- | --- |
| Standard KV | `resources::kv()` | `resources::user()?.kv()` | `resources::workspace()?.kv()` |
| Capacity KV | `resources::capacity()` | `resources::user()?.capacity()` | `resources::workspace()?.capacity()` |
| Files | `resources::files()` | `resources::user()?.files()` | `resources::workspace()?.files()` |
| Tables and Documents | `"data_scope":"space"` | `"data_scope":"user"` | `"data_scope":"workspace"` |

#### Try private data with Folio

Folio stores `folio/note`, `folio/shelf` and `folio/progress` using User KV. The host verifies the application session and selects the stable account ID. The same account can use different sign-in applications and switch teams without losing its private entries. A personal account works without joining a team. The family shelf uses Workspace KV at `folio/family`.

In `examples/folio`, set `REALM`, `ALICE` and `BOB` to three distinct UUIDs in both terminals. Use a fresh project for this test. The local CLI issues a temporary credential for each configured account. These credentials work only in that development session.

```sh
# Terminal 1
cell dev --realm "$REALM" --user "$ALICE" --user "$BOB"

# Terminal 2
cell invoke /note --user "$ALICE" -X PUT --body-json '{"text":"Night Flight"}'
cell invoke /note --user "$BOB"      # text is null
cell invoke /note --user "$ALICE"    # text is Night Flight
cell resource kv get --realm "$REALM" --user "$ALICE" --input - <<'JSON'
{"key":"folio/note"}
JSON
cell invoke /note --user "$ALICE" -X DELETE
```

To test family access, add `--workspace "$FAMILY"` to `cell dev` with a fourth UUID. Run `cell invoke /family --user "$ALICE" --workspace "$FAMILY"`. All configured test accounts share the configured memberships and role. Always select a local account with `--user` when testing a Workspace.

Disabling an account blocks access. Restoring the same account requires a valid session. Closing an account leaves its business data in place. Registering again creates a different account with its own partition. Plan retention and cleanup in the application. To erase private data while the account is active, delete the entries and files through their scoped handles before closing the account. Permanent deletion of the containing Space removes its resources.

#### Share data with Team Docs

```rust
use cell_sdk::resources::{self, Model, Page};
use serde_json::{json, Value};

async fn load_team() -> resources::Result<(Option<String>, Page<Value>)> {
    let text = resources::workspace()?.kv().get::<String>("team-docs/document").await?;
    // A Workspace-scoped collection must already exist.
    let notes = resources::open(Model::Documents, "team_notes", None).await?;
    let page = notes.browse(json!({"pos":{"page_index":0,"page_size":20}})).await?;
    Ok((text, page))
}
```

The caller sends an application session and chooses a team using `X-Cell-Workspace`. The host verifies membership on each request. Missing, frozen or revoked membership blocks Workspace data access. Never retry an authorization failure using a shared handle. The application decides what each role can do. Restrict edits to authorized users even when storage would accept them.

Select **Data scope** in **New table** or **New collection**, or set `data_scope` on `open_or_create`. Tables and collections have one immutable scope and share one definition across all accounts or teams. Manage the definition with the console or `cell resource` without a User or Workspace target. Open it by name in the handler and inspect `handle.data_scope()`. Records, business keys, indexes, counts, versions and references follow the definition. References, joins and transactions must stay in the same partition. For raw KV, capacity and file calls, add `"data_scope":"user"` or `"data_scope":"workspace"` to each operation's arguments, including each batch item's `body` and stream options. Guest arguments select only the scope. The host supplies the verified identity. Missing identity fails the operation. A User handle cannot select another account.

Use the same file handle scope to create, inspect, complete and cancel an upload. A signed PUT can stay usable for up to 15 minutes after issue, even if membership changes. Publication checks access again. Authorize each [download or image preview](data-models.md#file-access) at the application endpoint.

For a local test, open `examples/team-docs` and choose four distinct UUIDs for `REALM`, `ALICE`, `NORTH` and `SOUTH`. In one terminal start a test member with access to two teams. In another terminal in the same directory, use the same IDs with `cell invoke`. These flags use a temporary local credential. They require no cloud session.

```sh
# Terminal 1
cell dev --realm "$REALM" --user "$ALICE" --workspace "$NORTH" --workspace "$SOUTH" --workspace-role editor

# Terminal 2
cell invoke /document --user "$ALICE" --workspace "$NORTH" -X PUT --body-json '{"text":"North only"}'
cell invoke /document --user "$ALICE" --workspace "$SOUTH"    # text is null in a new team
cell resource documents open_or_create --input - <<'JSON'
{"name":"team_notes","data_scope":"workspace"}
JSON
cell resource kv get --realm "$REALM" --workspace "$NORTH" --input - <<'JSON'
{"key":"team-docs/document"}
JSON
```

#### Manage and migrate scoped data

For cloud management, run `cell resource users list --cloud --space <SPACE>` or `cell resource workspaces list --cloud --space <SPACE>` to find active targets. Use `--input -` with a JSON filter such as `{"query":"Alice","page_index":0,"page_size":10}`. Add `--cloud --space <SPACE>` to the local resource examples above. Select one target with `--realm` plus either `--user` or `--workspace`. The cloud API checks Space data permissions, the Realm binding and the active target on each access and audits scoped operations. Realm administration alone grants no access to business records.

Existing data keeps its original scope. A custom `user_id` or `workspace_id` column or key prefix has no automatic effect. For migration, pause writes, back up the source and create new definitions in the selected scope. Copy each account’s or team’s records and objects to its verified target, preserving a mapping for generated IDs and references. Compare per-target counts, contents and file checksums. Check that another account or team cannot read the same records. Switch the application only after validation. Keep the original data until rollback is no longer needed. Renaming, transferring or deleting a Workspace does not erase its business data.
