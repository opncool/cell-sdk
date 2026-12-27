# Cell identity for JavaScript

Copy [identity.mjs](identity.mjs) with its [TypeScript declarations](identity.d.mts).
The module has no external dependencies. See [application sign-in](https://github.com/opncool/cell-sdk/blob/main/docs/development.md#application-identity)
for Realm binding, provider registration and the full callback flow.

For the [regional preview](https://github.com/opncool/cell-sdk/blob/main/docs/development.md#cloud-regions), copy
`region` and `runtime` together from your Space's integration settings.
Configure both on the server or in the Mini Program. Keep the entire returned
authorization URL, including the region. Omitting `region` selects `run`.

## Choose a client

In a Mini Program, keep one `miniProgram(config, wx)` instance across pages and
call `await client.login()` before accessing account data. In a browser, mount
`webHandler(config)` on a same-origin HTTPS POST endpoint and call it from the
page with `webClient("/api/identity")`. The handler validates the origin and
keeps the session in HttpOnly cookies. Forward every Set-Cookie header.

```js
import { webClient } from "./identity.mjs"
const client = webClient("/api/identity")

// On sign-in, navigate to the URL returned by client.auth("start").
// In the callback, send client.auth("complete", { code, state }) once.
const { account } = await client.auth("account")
const { items } = await client.workspaces.list({ order_by: ["name.asc"] })
```

Both clients expose `auth("workspace", command)` and `request(cell, path, options)`.
If your application already has a trusted transport, pass its authenticated
`(action, data) => Promise<result>` function to `workspaceClient(auth)`. It must
reject failed and pending operations. Use a separate client per signed-in user.

## Registration invitations

Before login, both clients support `const { registration_mode } = await client.auth("applications")`.
Show an optional code field for `invite_only`. Existing users can sign in under
all three modes (`open`, `closed`, `invite_only`). Identity checks the current
policy when creating an account. Workspace membership requires a separate invitation.

On a Web login page, serve `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
Call `takeRegistrationInvite()` before loading analytics. It removes only `invite`
from the URL fragment. Forward a supplied code even if the cached policy says
`open` or `closed`.
Keep the code in memory only. Exclude it from logs, redirects and return URLs.

```js
import { takeRegistrationInvite, webClient } from "./identity.mjs"
const input = document.querySelector("#invite")
input.value = takeRegistrationInvite() ?? ""
const client = webClient("/api/identity")

async function signIn() {
  const invite_code = input.value.trim() || undefined
  const { authorization_url } = await client.auth("start", { invite_code })
  location.assign(authorization_url)
}
```

In a Mini Program, call `await client.login({ invite_code })`. Both clients send
the code only when starting login. If `error.code` is `REGISTRATION_INVITE_REQUIRED`
or `REGISTRATION_INVITE_INVALID`, let the user enter a code and start a fresh
login. Each attempt needs a new provider authorization code. For
`REGISTRATION_CLOSED`, explain that new registrations are paused.

## Workspace methods

An application user can belong to several teams. Each team has one owner. Members
can view the roster. The owner manages invitations and roles. Your Cell decides
which business records a member can access. Always pass the selected
`workspace_id` to each business call, as shown in [Team Docs](../../../examples/team-docs/README.md).

| Method on `client.workspaces` | Behavior |
| --- | --- |
| `create({ name, description? })` | Return the new workspace with the caller as owner. |
| `list(pos?)`, `get(id)` | Read the caller's workspaces or one membership. |
| `update(id, { name, description, expected_version })` | Replace the profile. Pass the existing description to keep it, or null to clear it. |
| `members(id, pos?)` | Read account IDs, roles and join dates. |
| `invite(id, { role, expected_version, expires_in_secs? })` | Issue a single-use invitation to an editor or viewer. The default is one day, with a maximum of seven days. |
| `inviteHistory(id, pos?)` | Read pending, used, expired and revoked invitations. Only creation returns the secret. |
| `preview(secret)`, `accept(secret)` | Show `workspace_name` and role before accepting. Acceptance returns `workspace` and `joined`. |
| `revokeInvite(id, inviteId, { expected_version })` | Revoke an outstanding invitation. |
| `changeRole(id, accountId, role, { expected_version })`, `remove(id, accountId, { expected_version })` | Set a member's role or remove them. |
| `transfer(id, accountId, { expected_version })` | Offer ownership to an existing member. Read the returned `transfer.id`. |
| `acceptTransfer(id, offerId, { expected_version })`, `cancelTransfer(id, offerId, { expected_version })` | The recipient may accept within 24 hours. The current owner may cancel. |
| `leave(id, { expected_version })`, `delete(id, { confirm: true, expected_version })` | A member may leave. Only the owner may delete the workspace. Business data retention is defined by your app. |

`pos` accepts `page_index` (zero-based), `page_size` (1–100, default 20) and an
ordered array of sort keys in `order_by`. Results include `items`, `page_index`,
`page_size`, `total_items` and `total_pages`. See the declarations for sort keys.

## Confirm writes and handle conflicts

- For every change to an existing workspace except accepting an invitation,
  pass the `version` returned by `get(id)` as `expected_version`. Invitation,
  membership, profile and ownership changes advance the same version by one.
  A new Workspace starts at version 1. On a
  conflict, reload the workspace and ask the user to review their change.
- Writes generate a fresh `operation_id`. A confirmed response includes the
  same ID, `phase: "done"`, and the result for the requested Workspace.
  The SDK checks the version and the fields for each action. Creation
  also generates `workspace_id`. You can supply these UUIDs in the method's
  options. For `accept`, pass `{ operation_id }` as the second argument.
  If Web Crypto is unavailable in a Mini Program, inject a secure
  `randomUUID` function in its config or provide IDs yourself.
- A timeout, an unreadable response or a mismatched receipt yields
  `OUTCOME_UNKNOWN`. HTTP 202 or a pending phase yields `OPERATION_PENDING`.
  Keep `error.operationId`, `error.workspaceId` and any `error.requestId`.
  Inspect the Workspace, membership or invitation history in the same
  application before acting. The platform CLI cannot look up these IDs.
  An authorized replay uses the original IDs, session and payload. An
  invitation secret is issued once. Avoid automatic resubmission.
  Review outstanding invitations and revoke the unused one before replacing it.
- On `OWNERSHIP_BLOCKED` during account closure, show `error.workspaces` so
  the user can transfer ownership. Each row has `workspace_id`, `name`, `status`
  and `version`.
  Membership changes do not grant Cell Space administration rights.
