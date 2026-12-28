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

### Call your service

`request()` returns `{ status, body, requestId }` on a completed success. Use `body` for the application JSON. A 204 response has a null body. `requestId` is optional. Omit `data` on GET. Other methods accept JSON, including arrays, strings, numbers, booleans and null.

```js
const { status, body, requestId } = await client.request("books", "/shelf")
if (status !== 204 && Array.isArray(body)) showBooks(body)
```

Use a relative path beginning with `/`. Path segments support ASCII letters,
digits, underscores, hyphens and file extensions. Pass query parameters
separately as strings, finite numbers or booleans. The client encodes each
key and value. A URL, a path containing a query or a fragment, traversal
segments and encoded slashes are rejected. Use only JSON values in `data`.
This includes nested values. Passing binary data, dates, maps or sets throws
before sending a request.

```js
const page = await client.request("books", "/catalog.json", {
  query: { q: "A & B", page: 0, available: true },
})
```

On failure, handle `error.code` and `error.status`. The client preserves
`error.requestId`, `error.operationId`, a valid `Retry-After` header as
`error.retryAfter`, and selected recovery data such as
`error.data?.current_version` and `error.data?.retry_after_secs`.
On a conflict, read the current version and review the change.
HTTP 202 raises `OPERATION_PENDING`. A lost read raises `NETWORK_ERROR`,
and an unreadable read raises `INVALID_API_RESPONSE`. A lost write can
raise `OUTCOME_UNKNOWN`. For a business endpoint, the SDK treats GET and
download as reads. Confirm the outcome of any interrupted non-GET call
before resubmitting it.
Authentication and Workspace methods return their own result objects.

### Upload and download files

Use an authenticated Cell endpoint that implements the file commands below.
The [checkout example](../../../examples/checkout/README.md) stores each
application user's files separately. Its `/files` endpoint accepts one
filename starting with an ASCII letter or digit, followed by letters, digits,
dots, underscores or hyphens, with a maximum length of 100 characters.
The example allows up to 16 MiB per file. The owner’s plan may set a lower limit.
For an endpoint that uses a Workspace, pass the same `workspace` UUID to
each call, including recovery.

The supplied checkout Cell is private. Keep it private. For this example,
configure a trusted server transport that adds the Cell access secret only
to the exact file routes on your verified runtime. Obtain the secret from the
server's protected configuration. Do not send it to a browser, Mini Program,
identity endpoint, unrelated Cell or storage origin.

```js
// Server only. runtime is the exact HTTPS origin for your hosted Space.
const POST = webHandler({ ...config, runtime }, (url, init) => {
  const target = new URL(url)
  const fileRoute = init.method === "POST"
    ? target.pathname === "/checkout/files"
    : init.method === "GET" && /^\/checkout\/files\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(target.pathname)
  if (target.origin !== runtime || !fileRoute) return fetch(url, init)
  const headers = new Headers(init.headers)
  headers.set("X-Cell-Access-Secret", checkoutSecret)
  return fetch(url, { ...init, headers })
})
```

In a browser, `file` can be a File, Blob or ArrayBuffer. Pin the exact
storage origins at initialization when you know them. Without this optional
restriction the Web client accepts HTTPS upload addresses returned by the
authenticated Cell. HTTP is limited to local development on loopback. The
server issues a signed address, and the browser sends the bytes directly
using a PUT with credentials omitted and redirects blocked. Enable PUT from
the application origin in the storage CORS policy. Keep signed addresses
out of logs and analytics.

```js
const browser = webClient("/api/identity", fetch, {
  uploadOrigins: ["https://objects.example.org"],
})
const file = document.querySelector('input[type="file"]').files[0]
const upload_id = crypto.randomUUID()
const { body: saved } = await browser.upload("checkout", "/files", {
  file, path: "photo.jpg", upload_id,
})
const { body: blob, status, contentType } = await browser.download(
  "checkout", "/files/photo.jpg", { query: { if_version: saved.version } }
)
```

Mini Programs use ArrayBuffer for both directions. For direct calls, deploy
a dedicated file service (named `vault` below) that accepts app sessions,
checks permissions on every request and exposes only the file routes.
Do not expose checkout's shared-data routes to enable direct access.
Configure exact trusted `uploadOrigins` and register the required request domains. Use a storage
endpoint that never redirects. The SDK cannot enforce a redirect policy
inside `wx.request`. The storage PUT carries no Cell session or Workspace
header. Supply a secure UUID generator if Web Crypto is unavailable.

```js
const app = miniProgram({
  ...config, randomUUID, uploadOrigins: ["https://objects.example.org"],
}, wx)
await app.login()
const { body: published } = await app.upload("vault", "/files", {
  file: bytes, path: "photo.jpg", content_type: "image/jpeg",
})
const { body: buffer } = await app.download("vault", "/files/photo.jpg", {
  query: { if_version: published.version },
})
```

An upload creates a new path by default (`if_absent: true`). To replace a
reviewed version pass `if_version` instead. Each call uses one `upload_id`.
Generate and save it before calling if recovery must survive an app restart.
The SDK sends a JSON POST with `action: "create_upload"`, the ID, path,
size, content type and condition. It PUTs the bytes once, then sends a POST
with `action: "complete_upload"` and the same ID. A previously published
result skips the PUT. The result contains `status`, `requestId` when supplied,
and `body` with `upload_id`, `path`, `size`, `content_type`, `version`,
`created_at` and `updated_at` in Unix seconds.

After an interruption retain `error.uploadId` and check the ID in the same
account, Cell and Workspace. A missing response cannot establish rollback.
Use `abort_upload` only when you intend to cancel an unfinished upload.
A published result is final. Never repeat the PUT automatically.

```js
const { body: state } = await browser.request("checkout", "/files", {
  method: "POST", data: { action: "status", upload_id },
})
if (state.state === "published") showVersion(state.result.version)
```

`download()` always uses a GET against the chosen Cell. On the Web the
server streams the response through the same-origin handler. The browser
receives a Blob and the Mini Program receives an ArrayBuffer. Both expose
`status`, `contentType` and an optional `requestId`. A Files snapshot also
returns `size`, `version` and the quoted `etag`. The client verifies the
declared byte count and version headers before handing the bytes to your
application. Pass `query: { if_version: saved.version }` to require the
reviewed snapshot. Partial responses, early EOF and inconsistent metadata
raise `INVALID_API_RESPONSE`. Treat downloaded content as untrusted and
keep the application session inside the adapter.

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
  Check the changed profile, role or target as appropriate. Revocation identifies
  the `invite_id`. Removal and leaving identify the `account_id`. Accepting or
  cancelling ownership transfer identifies the `offer_id`.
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
