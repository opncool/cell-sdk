<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="application-identity"></a>

# Add user sign-in to a Cell

Examples · Sign in from a web app and save a note (`examples/folio/README.md#ex-id-03`) · Use the Mini Program adapter (`examples/folio/README.md#ex-id-04`) · Link a provider and review sessions (`examples/folio/README.md#ex-id-06`)

Version 0.21.0 includes the web and Mini Program SDK in `crates/cell-sdk/js/identity.mjs` and a bookshelf example in `examples/folio`. You can [test Folio with local accounts](storage.md#user-storage) and package it locally. Live sign-in requires a hosted environment with application identity, a bound Realm and a registered sign-in application. Replace `reader-demo` in the client examples with the name of your Space.

Folio uses public service access and checks the application session for reader data. Only deploy it if the owner has authorized public access and activation. First [check the account and Space, set `REGION` and `SPACE_ID` and prepare private receipt storage](development.md#first-cloud). The following commands run from the kit root. If creation fails, stop and inspect the existing target before any deployment.

```sh
(
  set +x
  set -euC
  umask 077
  cell pack --manifest-dir examples/folio --output "${RECEIPTS:?}/folio.tar.gz"
  cell --region "${REGION:?}" cell create --space "${SPACE_ID:?}" folio --auth public --json > "$RECEIPTS/folio-create.json"
  cell --region "$REGION" deploy --space "$SPACE_ID" --cell folio "$RECEIPTS/folio.tar.gz" \
    --cell-id "$(jq -er '.cell.id' "$RECEIPTS/folio-create.json")" \
    --expected-version "$(jq -er '.cell.config_version' "$RECEIPTS/folio-create.json")" \
    --expected-auth-mode public --json > "$RECEIPTS/folio.json"
  jq -e '.activated == true and .receipt.phase == "done"' "$RECEIPTS/folio.json"
)
```

Sign in to the console with Google. Open **App identity** in your Space, create a Realm for readers, authorize this Space and set the binding as the default. Register a separate sign-in application for each client. Copy the instance UUID into `applicationId`. To select another binding, also supply `bindingId`. Only Realm administrators can change sign-in settings. Check the target, origin and callback before saving. Keep provider secrets, platform credentials and Space access secrets out of clients.

<a id="registration-invitations"></a>

### Registration invitations

Examples · Register an invited reader (`examples/folio/README.md#ex-id-05`)

Before sign-in, call `client.auth("applications")` and read `registration_mode`. Under `invite_only`, show an optional code field for new readers. Existing readers can sign in under all three policies, including `closed`. A Realm owner can change the policy while a reader is signing in. Only a successful new registration under `invite_only` consumes a use.

On the web, call `takeRegistrationInvite()` from `identity.mjs` as the page loads. It reads and removes only the `invite` parameter from the URL fragment. Keep the code in memory. Even if the cached policy says `open` or `closed`, send a supplied code with `client.auth("start", { invite_code })` or, in a Mini Program, `reader.login({ invite_code })`. Keep codes out of redirects, logs, storage and analytics. Serve the login page with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

For `REGISTRATION_INVITE_REQUIRED` or `REGISTRATION_INVITE_INVALID`, let the reader enter another code and start a fresh sign-in. For `REGISTRATION_CLOSED`, explain that new registrations are paused.

### A private bookshelf in a WeChat Mini Program

Register the Mini Program with WeChat, verify its Open Platform ownership and add the authentication and service domains to the allowed request domains. The defaults here are `https://api.cell.cool` and `https://reader-demo.run.cell.cool`. Bundle the SDK module with the Mini Program and reuse one client within the process.

```js
import { miniProgram } from "./identity.mjs"

const reader = miniProgram({ space: "reader-demo", applicationId }, wx)
const user = await reader.login()
const { account } = await reader.auth("account")
if (user.id !== account.id) throw new Error("Reader changed")
const { body: result } = await reader.request("folio", "/shelf", {
  method: "PUT", data: { text: "Night Flight" },
})
const { body: shelf } = await reader.request("folio", "/shelf")
if (!result.saved || shelf.text !== "Night Flight") throw new Error("Shelf mismatch")
await reader.logout()
```

`request()` on both clients accepts JSON values for non-GET requests. Omit `data` on GET. A completed success returns `{status, body, requestId}` with the original HTTP status. HTTP 204 has `body: null`. HTTP 202 rejects with `OPERATION_PENDING` and status 202. Preserve any request ID and use the application's status mechanism. An application error preserves its HTTP status and machine code. Keep pending and unknown writes out of automatic retry loops.

`login()` calls `wx.login()` and keeps the session in memory. If it returns `IDENTITY_LINK_REQUIRED`, ask the reader to use a linked sign-in method to verify and link the new identity. Nicknames, emails and client-supplied OpenIDs are insufficient proof. A reader can sign in again through another verified application. Each Space requires a separate login even within one Realm. Cells share storage only within the same Space.

`/shelf`, `/note` and `/progress` store the current reader’s bookshelf, notes and reading progress. GET returns the current text or null. PUT replaces up to 8192 UTF-8 bytes per item. DELETE removes one entry. Test with two readers. Have each write, sign out and sign back in. Check that each sees only their own data. Before launch, also test in the actual Mini Program on a device.

### Web applications

Mount the Fetch handler on your same-origin HTTPS service. Preserve all `Set-Cookie` headers and disable cross-origin access to this route. Register the site’s exact origin and callback URL with the sign-in application.

```js
import { webHandler } from "./identity.mjs"

export const POST = webHandler({
  origin: "https://reader.example", redirectUri: "https://reader.example/callback",
  space: "reader-demo", applicationId,
})
```

POST JSON to the handler with `X-Cell-Intent: app`. Send `{"action":"start"}` and navigate to the returned `authorization_url`. At the callback, extract `code` and `state`, promptly remove the query string and submit `{action:"complete",data:{code,state}}`. The handler stores sign-in state and the application session in separate Secure, HttpOnly, SameSite=Lax cookies.

Save a note with `{action:"request",cell:"folio",path:"/note",method:"PUT",data:{text:"Excerpt"}}` and read it back with GET. Send `{action:"revoke"}` to sign out. The handler contacts only targets configured at initialization. Exclude authorization codes, cookies, session headers and request bodies from logs.

#### Link another sign-in method

Sign-in applications on one site can share a handler. Add registered instance UUIDs to the trusted handler configuration using `additionalApplicationIds: [googleId]`. Register the same origin and callback for these instances. For multiple bindings, pin a separate `bindingId` per handler. The frontend supplies only the instance ID and intent. The handler checks the allowed instances and retains the original instance, binding and operation through the callback.

1. Within five minutes of a WeChat web sign-in, let the reader choose to link Google. Send `{action:"start",data:{intent:"bind",application_id:googleId}}` and submit `code` and `state` as in the sign-in callback.
2. Check that the user ID stays the same and inspect `identities` in `account`. Successful linking rotates the session. Sign out, send `{action:"start",data:{application_id:googleId}}`, sign in with Google and read the original note.
3. With Google linked, use `intent:"reauthenticate"` for a fresh verification. To replace a sign-in identity, use `intent:"replace"` and include the original identity ID in `replace_id`. Ownership conflicts leave existing links intact.

### Protect private data and share a family workspace

Folio sets `auth: "public"` locally in `cell.json`. Hosted Cells default to private access, so create a public Cell explicitly before the first deployment or verify the existing access mode. Anonymous readers can open the home page. Private data still requires an application session.

In Rust, `req.user()` returns `None` when signed out. Private endpoints should return 401. For signed-in readers, [User scope](storage.md#user-storage) binds private data to the Space, `user.realm_id` and `user.id` automatically. The field `user.application_id` identifies the sign-in instance. Check object-level permissions in your handler. The runtime keeps the raw session private. Responses to calls carrying an application session use `Cache-Control: private, no-store`. For 3xx responses the runtime strips `Location` to avoid forwarding session headers elsewhere. For navigation, return data and let the client make a separate request to an authorized target.

```js
const family = await reader.workspaces.create({ name: "Family" })
const familyId = family.workspace_id
const invite = await reader.workspaces.invite(familyId, {
  role: "editor", expected_version: family.version,
})
// Privately deliver the invitation to another signed-in reader.
await otherReader.workspaces.accept(invite.secret)
await otherReader.request("folio", "/family", {
  workspace: familyId, method: "PUT", data: { text: "Family reading list" },
})
```

The runtime verifies current workspace membership for family requests. Read the verified `(id, role)` from `user.workspace`. Owners and Editors can write. Viewers have read-only access. Check that the next call respects a downgrade or removal. Application Workspace permissions are separate from platform Space roles.

<a id="application-workspaces"></a>
### Application Workspaces

A Space hosts Cells and resources. A Workspace groups application users in a Realm. Users can sign in before they create or join a Workspace. Different Spaces bound to the same Realm can share memberships. Each Space still has its own resources. Realm administration, Space access and Workspace roles are separate permissions.

Both the web client and the Mini Program client expose `workspaces`. To use an existing authenticated transport, pass its `auth(action, body)` function to `workspaceClient`. See the [JavaScript types](https://github.com/opncool/cell-sdk/blob/main/crates/cell-sdk/js/identity.d.mts) and [Team Docs walkthrough](https://github.com/opncool/cell-sdk/tree/main/examples/team-docs).

```js
const ws = reader.workspaces
const team = await ws.create({ name: "Studio", description: "Illustration team" })
const id = team.workspace_id
const edited = await ws.update(id, {
  name: "Studio", description: "Design and illustration", expected_version: team.version,
})
const { secret } = await ws.invite(id, { role: "editor", expected_version: edited.version })

// Deliver the secret privately. Show the preview and ask the recipient to confirm.
const incoming = await otherReader.workspaces.preview(secret)
await otherReader.workspaces.accept(secret)
const current = await ws.get(id)
// In the owner's session, select and confirm the intended member from the roster.
const roster = await ws.members(id)
const recipient = roster.items.find(member => member.account_id === selectedAccountId)
if (!recipient || recipient.role === "owner") throw new Error("Select a team member")
await ws.transfer(id, recipient.account_id, { expected_version: current.version })

// The recipient confirms in their own session.
const pending = await otherReader.workspaces.get(incoming.workspace_id)
await otherReader.workspaces.acceptTransfer(id, pending.transfer.id, {
  expected_version: pending.version,
})
```

For direct clients, POST the action in the JSON body to `/applications/{space}/auth/workspace` using the application session. The URL selects the hosting Space by name. Use `workspace_id` for the team. Names may repeat and change. The UUID remains stable. The SDK generates a new UUID for creation and an `operation_id` for each write. Except for `create`, `accept` and `close`, every write requires the current Workspace `version` as `expected_version`. Members, invitations, transfers and profile changes all advance that version. When retrying the same operation, keep the same IDs and input. Refresh the record on a version conflict and review the change before submitting again.

<a id="workspace-receipts"></a>

#### Confirm a Workspace write

Examples · Invite a member and verify ownership transfer (`examples/team-docs/README.md#ex-id-08`)

A successful application Workspace write carries the server's `operation_id` and `phase: "done"`. The SDK checks the supplied ID, target Workspace, version and the fields specific to the action. A new Workspace starts at version 1, with an active owner, no transfer and the requested profile. A complete Workspace includes the owner UUID, role, timestamps and transfer state. The SDK checks the requested member, invitation or transfer ID on the corresponding changes. A write with `expected_version` must return that version plus one. An invitation also needs the one-time secret and invitation metadata. A deleted Workspace must have `status: "deleted"`. Application account closure confirms the account ID.

- HTTP 202, `pending` or `accepted` yields `OPERATION_PENDING`. A dropped connection, unreadable success, missing confirmation or mismatched result yields `OUTCOME_UNKNOWN`.
- Keep `error.operationId`, `error.workspaceId` and any `error.requestId`. Check the team, membership, transfer offer or invitation history in the same application. An accepted invitation can report `joined=false` for an existing member.
- Avoid automatic retries. Replaying the same authorized command requires the original operation UUID, payload, application and session. A repeated invitation cannot reveal the original secret. Check and revoke an unused invitation before reissuing it.
- The [platform operation lookup](api-and-mcp.md#operation-receipts) is scoped to management writes. Application Workspace IDs, upload IDs and schema submission IDs have their own recovery paths.

| Action | Who and how |
| --- | --- |
| `list`, `get`, `members` | Members can list their teams and read the selected team and its members. Lists use zero-based indexes. Order Workspace lists by `name`, `created_at`, `updated_at` or `workspace_id`. For members use `account_id`, `role` or `joined_at`. Include a direction with each field, e.g. `name.asc`. |
| `create`, `update` | A signed-in user becomes the sole Owner on creation. The Owner edits the name and optional description (up to 1,024 UTF-8 bytes). Supply the current `version` as `expected_version` on update. |
| `invite`, `invite_history`, `revoke` | The Owner issues a one-use Editor or Viewer invitation, valid for 24 hours by default. Only creation returns the secret. History includes pending, used, expired and revoked invitations, recipient and timing when available. |
| `preview`, `accept` | A user in the same Realm reviews and accepts the invitation with its secret. |
| `change`, `remove`, `leave` | The Owner manages other members by `account_id`. Members can leave. |
| `transfer`, `cancel_transfer`, `accept_transfer` | The Owner selects a current member by `account_id`. The Owner can cancel, or the recipient can accept within 24 hours. Use `offer_id` from `transfer.id` for either action. All three require the current `version`. On acceptance the former Owner becomes an Editor. |
| `delete`, `close` | Require explicit confirmation with `confirm: true`. An Owner must transfer or delete each owned team before closing their account, including resolution of frozen teams with the Realm administrator. |

In Rust, read the verified `(id, role)` pair from `user.workspace`. Use [Workspace data scope](storage.md#workspace-storage) for documents, plans and quota lookups. Authorize every operation using the current role. Team Docs lets Viewers read and save their own reading position. Only Editors and Owners can replace the shared text. Your application sets quotas, enforces subscriptions and decides when to erase business data. Leaving or deleting a Workspace does not erase its documents automatically.

In **App identity → Workspaces**, a Realm administrator can inspect membership, invitation history and transfer status. Freezing a Workspace blocks its use, cancels an outstanding transfer and revokes pending invitations. Restoration rechecks membership on the next request. Issue fresh invitations where needed. Both changes require a reason and appear in Audit.

### HTTP clients and failure handling

Custom clients POST JSON to `/applications/{space}/auth/{action}`. SDK clients can pin trusted `api` and `runtime` origins at initialization. Use the Space runtime domain for HTTPS. For local loopback HTTP, the SDK adds the Space name to the path.

**Regional preview.** For a [Space outside the default region](cloud.md#cloud-regions), use the JavaScript SDK in this kit and copy the integration settings from **App identity**. Supply both `region` and the Space's `runtime` origin to `webHandler` or `miniProgram`. Both use the shared management API for authentication and the selected runtime for Cell calls. Custom clients must send `X-Cell-Region` with each application authentication request. Follow the returned authorization URL intact. The original SDK examples use `run` by default.

| Action | Request and result |
| --- | --- |
| `applications`, `start` | List instances using `binding_id` or the default binding. Start with `application_id`. For web sign-in include the registered Origin and `redirect_uri`. Save the returned `binding_id`, `binding` and `state`. |
| `complete` | Use the same target, instance, origin and callback, the three saved fields and the single-use `code`. Read `account` and `session_token` from the result. |
| `account`, `profile`, `sessions` | Send `X-Cell-Session` to fetch your account, update your display profile or page through sessions. Use the same header on service calls and add `X-Cell-Workspace` when membership is required. |
| `workspace` | Body actions include `list`, `members`, `create`, `invite`, `accept`, `change` and `remove`. Role changes take `workspace_id`, `account_id`, `role`, `expected_version` and `operation_id`. Workspace deletion and account closure also require `confirm: true`. |
| `unbind`, `revoke` | Include an operation UUID to unlink an `identity_id`. Revocation targets the current session by default or another session of yours identified by `session_id`. Confirm success only when `status=confirmed` and `revoked=true`. |

After an authentication 401, check the application session. A service 401 may also indicate an invalid private access credential. For 403, check the binding and current membership. For 429, respect the delay before a safe read. For a 503 or a lost reply, [verify the write](#workspace-receipts) before considering resubmission.
