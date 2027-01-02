# Team Docs

A small multi-tenant Cell with one shared text document per workspace. The
[handler](src/lib.rs) takes membership from the verified request. The
[client](client.mjs) binds each open document to its workspace. An edit in one
tab stays scoped to that team, even if another tab opens a different team.

[All examples](../README.md) · [Workspace storage](../../docs/development.md#workspace-storage) · [Workspace actions](../../docs/development.md#application-workspaces)

<a id="ex-id-07"></a>

## EX-ID-07. Keep drafts, quotas and reading positions separate

Use a fresh kit with the [matching CLI and Rust tools](../../docs/development.md#first-setup).
In two terminals, enter `examples/team-docs` and set these local test IDs in **both**.
Replace them with any five distinct UUIDs to try a different group.

```sh
realm=51733e17-4a58-4755-a6df-73822d84b8cc
alice=6e2712f8-7beb-4ed0-b514-8449cda108c9
bob=ec961727-c8b5-4396-9f40-d853f3a06339
north=b8a468b4-aba4-4ffe-b9ba-0e543807e093
south=4e8931dd-b5a4-4bc7-bdd2-8a1348ffce56
```

In terminal one, start two editors in both Workspaces. The local settings
apply the same role to all members.

```sh
cell dev --realm "$realm" --user "$alice" --user "$bob" \
  --workspace "$north" --workspace "$south" --workspace-role editor
```

In terminal two, write a shared draft and check its scope through a
different reader and the resource CLI. Pick your own text for the draft.

```sh
cell invoke /document --user "$alice" --expect-status 403
cell invoke /document --user "$alice" --workspace "$north" -X PUT --body-json '{"text":"December stock list"}'
cell invoke /document --user "$bob" --workspace "$north"    # December stock list
cell invoke /document --user "$alice" --workspace "$south"  # null
echo '{"key":"team-docs/document"}' | cell resource kv get --realm "$realm" --workspace "$north" --input -
cell invoke /document --user "$alice" --workspace "$north" -X DELETE --expect-status 403
echo '{"key":"team-docs/plan","value":"pro"}' | cell resource kv set --realm "$realm" --workspace "$south" --input -
cell invoke /plan --user "$bob" --workspace "$north"        # starter, 8192 bytes
cell invoke /plan --user "$bob" --workspace "$south"        # pro, 32768 bytes
```

Stop terminal one with Ctrl-C and repeat its command with `--workspace-role viewer`.
Keep the same IDs and directory. The draft persists in `.cell/resources/`.

```sh
cell invoke /document --user "$bob" --workspace "$north" -X PUT --body-json '{"text":"Edit"}' --expect-status 403
cell invoke /document --user "$bob" --workspace "$north"    # December stock list
cell invoke /progress --user "$bob" --workspace "$north" -X PUT --body-json '{"offset":7}'
cell invoke /progress --user "$alice" --workspace "$north"  # 0
cell invoke /progress --user "$bob" --workspace "$south"    # 0
cell invoke /progress --user "$bob" --workspace "$north"    # 7
```

Use offset zero to reset a position. Only an Owner can clear the shared draft.
After a 403, check the selected Workspace and current role. Stop the local
service with Ctrl-C. Keep the project data private.

<a id="ex-id-08"></a>

## EX-ID-08. Invite an editor and hand over ownership

[Membership and transfer rules](../../docs/development.md#application-workspaces) · [Write receipts](../../docs/development.md#workspace-receipts) · [Runnable two-account flow](verify.mjs)

### Deploy to a test Space

From the toolkit root, follow [application sign-in](../../docs/development.md#application-identity) to connect a Realm and register a login application.
Use the [private walkthrough](../../docs/development.md#first-cloud) to verify the account and prepare `REGION`, `SPACE_ID` and a private `RECEIPTS` directory. Obtain approval to create and activate a public Cell. Each request still requires a signed-in Workspace member. Stop if the reservation fails.

```sh
(
  set +x
  set -euC
  umask 077
  cell pack --manifest-dir examples/team-docs --output "${RECEIPTS:?}/team-docs.tar.gz"
  cell --region "${REGION:?}" cell create --space "${SPACE_ID:?}" team-docs --auth public \
    --json > "$RECEIPTS/team-docs-create.json"
  cell --region "$REGION" deploy --space "$SPACE_ID" --cell team-docs "$RECEIPTS/team-docs.tar.gz" \
    --cell-id "$(jq -er '.cell.id' "$RECEIPTS/team-docs-create.json")" \
    --expected-version "$(jq -er '.cell.config_version' "$RECEIPTS/team-docs-create.json")" \
    --expected-auth-mode public --json > "$RECEIPTS/team-docs.json"
  cell receipt "$RECEIPTS/team-docs.json"
)
```

Verify the release and sign-in behavior before sharing the service.

### Share a team document

Use two different accounts in the same Realm. Here `owner` and `editor` each
represent a separate signed-in [client](../../crates/cell-sdk/js/README.md).
Use [Web sign-in](../folio/README.md#ex-id-03) or a [Mini Program](../folio/README.md#ex-id-04)
to obtain the clients. The login flow works without a Folio deployment.
Run each user's steps in their own session. Share the one-time secret over a
private channel and keep it out of URLs, logs and analytics.

```js
import { teamDocs } from "./examples/team-docs/client.mjs"

const studio = await owner.workspaces.create({ name: "Northwind Studio" })
const store = await owner.workspaces.create({ name: "Fieldwork Supply" })
const id = studio.workspace_id
const invite = await owner.workspaces.invite(id, {
  role: "editor", expected_version: studio.version,
})

// On the recipient's device, preview and confirm before accepting.
const preview = await editor.workspaces.preview(invite.secret)
// Show preview.workspace_name and preview.role before asking the user to join.
const { workspace } = await editor.workspaces.accept(invite.secret)
const shared = teamDocs(editor, workspace.workspace_id)
await shared.save("December stock list")

// Back in the owner's session, switching teams selects different documents.
const first = teamDocs(owner, id)
const second = teamDocs(owner, store.workspace_id)
const draft = await first.read()  // { text: "December stock list" }
const empty = await second.read() // { text: null }
```

Select the recipient's `accountId` from `(await owner.workspaces.members(id)).items`
using the `account_id` field.
To check a downgrade, change the editor to a viewer. Verify that their next save
fails with HTTP 403, then restore access and offer them ownership. Confirm the
recipient before sending the offer. On a version conflict, read the team again
and review the proposed change. On a missing or pending receipt, keep the
operation ID and inspect the roster, invitation history or pending offer before
considering a retry.

```js
const before = await owner.workspaces.get(id)
const changed = await owner.workspaces.changeRole(id, accountId, "viewer", {
  expected_version: before.version,
})
// The recipient can still read, but saving now returns HTTP 403.
await owner.workspaces.changeRole(id, accountId, "editor", {
  expected_version: changed.version,
})
const current = await owner.workspaces.get(id)
await owner.workspaces.transfer(id, accountId, { expected_version: current.version })

// After the recipient confirms the offer in their own session
const pending = await editor.workspaces.get(id)
await editor.workspaces.acceptTransfer(id, pending.transfer.id, {
  expected_version: pending.version,
})

// The former owner is now an editor and may leave.
const former = await owner.workspaces.get(id)
await owner.workspaces.leave(id, { expected_version: former.version })
await shared.read()  // still returns the shared draft
```

The [two-account script](verify.mjs) also demonstrates `revokeInvite`, `remove`
and `cancelTransfer`. A withdrawn invitation and a cancelled offer can no longer
be accepted. Removing a member blocks the next read. The owner can still read
the original text. See [Test](#test) for the required local deployment and inputs.

## Data and quotas

The [API](./_cell/openapi.json) uses Standard KV in
[Workspace scope](../../docs/development.md#workspace-storage). The service
selects the tenant from the verified request. Keys are identical across teams.

| Key | Use |
| --- | --- |
| `team-docs/document` | Shared text. A new team has no document. |
| `team-docs/plan` | App-managed plan. An absent key selects `starter`. |
| `team-docs/progress/{user_id}` | A member's reading position, private to this user and team. |

Only the trusted application operator should provision plans. For a test,
open **KV**, choose **Workspace** and select a team. Set its plan key to the JSON
string `"pro"`. Keep the other workspace on the default. Call `first.plan()`
and `second.plan()` while both teams are accessible. Starter allows 8,192
UTF-8 bytes and Pro allows 32,768. Longer writes fail with HTTP 413 and leave
the previous text intact. The plan is an application example and does not
change platform billing.

A member can read the document. Viewers can call `shared.saveProgress(7)`
and read their own `shared.progress()`. Pass zero to clear that position.
Owners and editors can replace the document. Concurrent
saves use the last successful write. Only the owner can clear the document
with `clear()`. Removing a user or transferring ownership leaves team content
intact. To clean up, first clear each test document as its current owner,
reset any saved positions, remove any provisioned plan key and then delete each test workspace. Workspace
deletion alone leaves application data in KV.

When upgrading a demo with keys under `team-docs/{realm_id}/{workspace_id}/`
in Space storage, pause edits and copy each team's `document` and `plan`
values into that team's Workspace keys. Compare the values and test isolation
before switching the deployment. The new handler never reads the old keys.

```js
const latest = await editor.workspaces.get(id) // now the owner
await editor.workspaces.delete(id, { confirm: true, expected_version: latest.version })
```

## Test

```sh
cargo test --locked --manifest-path examples/team-docs/Cargo.toml
node --test examples/team-docs/client.test.mjs
```

[verify.mjs](verify.mjs) also exercises two isolated teams, permissions, quota,
ownership transfer and cleanup against an existing local test deployment. It
reads a JSON object from a private stdin pipe. Supply loopback `api` and
`gateway` origins, the Space name in `space`, `cell` set to `team-docs`,
and temporary application session tokens in `owner` and `editor`. Optionally
supply `otherRealm` with its own `space` and `token` to verify cross-Realm
denial. Use isolated test accounts and never pass credentials on the command line.
