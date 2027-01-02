# Folio

Give each reader a private bookshelf, note and reading position. Let two readers
share a family shelf without sharing their private entries.

[All examples](../README.md) · [Handler](src/lib.rs) · [HTTP API](_cell/openapi.json) · [Web and Mini Program client](client.mjs)

## Try two readers locally

Use a fresh copy of the kit with the [matching CLI and Rust tools](../../docs/development.md#first-setup).
In two terminals, enter `examples/folio` and set these synthetic IDs in **both**.
You can replace them with any five distinct UUIDs.

```sh
realm=51733e17-4a58-4755-a6df-73822d84b8cc
alice=6e2712f8-7beb-4ed0-b514-8449cda108c9
bob=ec961727-c8b5-4396-9f40-d853f3a06339
family=b8a468b4-aba4-4ffe-b9ba-0e543807e093
club=4e8931dd-b5a4-4bc7-bdd2-8a1348ffce56
```

Start the service in the first terminal. Both local readers have the same role
in both teams. Wait for the local URL and use the second terminal for calls.
Ctrl-C ends the session. Data persists in the project's private `.cell/resources/`.

```sh
cell dev --realm "$realm" --user "$alice" --user "$bob" \
  --workspace "$family" --workspace "$club" --workspace-role editor
```

<a id="ex-id-01"></a>

## EX-ID-01. Keep each reader's place

[User storage](../../docs/development.md#user-storage) · [Rust handler](src/lib.rs)

```sh
cell invoke /                          # signed_in is false
cell invoke /note --expect-status 401
cell invoke /shelf --user "$alice" -X PUT --body-json '{"text":"Night Flight"}'
cell invoke /progress --user "$alice" -X PUT --body-json '{"text":"Chapter 2"}'
cell invoke /note --user "$alice" -X PUT --body-json '{"text":"Reread at dawn"}'
cell invoke /note --user "$bob"         # text is null
cell invoke /note --user "$alice"       # text is Reread at dawn
echo '{"key":"folio/note"}' | cell resource kv get --realm "$realm" --user "$alice" --input -
cell invoke /note --user "$alice" -X DELETE
cell invoke /note --user "$alice"       # text is null
```

Read `/shelf` or `/progress` the same way. Each PUT replaces one entry. Try your
own text up to 8,192 UTF-8 bytes. A longer entry returns 400 and leaves the
last saved text intact. After an interrupted write, read the same entry as the
same user before deciding whether to save again.

<a id="ex-id-02"></a>

## EX-ID-02. Share one family shelf

[Application Workspaces](../../docs/development.md#application-workspaces) · [Rust permissions](src/lib.rs)

```sh
cell invoke /family --user "$alice" --expect-status 403
cell invoke /family --user "$alice" --workspace "$family" -X PUT --body-json '{"text":"Read together"}'
cell invoke /family --user "$bob" --workspace "$family"    # Read together
cell invoke /family --user "$bob" --workspace "$club"      # null
echo '{"key":"folio/family"}' | cell resource kv get --realm "$realm" --workspace "$family" --input -
```

Restart the first terminal's command with `--workspace-role viewer` instead
of `editor`. Use the same directory and IDs. Both readers can read the shelf,
but this change must fail and the earlier text must remain.

```sh
cell invoke /family --user "$bob" --workspace "$family" -X DELETE --expect-status 403
cell invoke /family --user "$alice" --workspace "$family"
```

For a real family, invite a second application user as in [Team Docs](../team-docs/README.md#ex-id-08).
Use `readEntry(client, "/family", { workspace: familyId })` with the confirmed
Workspace UUID. A 403 calls for checking membership and the selected team.

## Connect an application

For the next four examples, use a test Space and readers you control. Follow
[application setup](../../docs/development.md#application-identity) to deploy
Folio, connect a Realm and register the clients you need. Local `--user` IDs
work only in `cell dev`. The JavaScript snippets use module imports relative
to this directory. Bundle [client.mjs](client.mjs) with the [SDK](../../crates/cell-sdk/js/README.md).
Copy `space`, `applicationId` and any `bindingId`, `region` and `runtime` from
your Space settings. Use the matching region and runtime together. Keep
provider secrets and platform credentials out of your app.

To inspect the SDK flows offline, run these tests with Node.js 22.12 or newer
from `examples/folio`. They use simulated transports. Check the examples
below against your own registered test clients before release.

```sh
node --test ../../crates/cell-sdk/js/identity.test.mjs
```

<a id="ex-id-03"></a>

## EX-ID-03. Sign in on the web and save a note

[Web flow](../../docs/development.md#application-identity) · [Page code](client.mjs) · [Fetch handler](../../crates/cell-sdk/js/identity.mjs)

Mount this POST handler at `/api/identity` on your own HTTPS site. Replace
the origin, callback and application settings with the registered values.
Forward all Set-Cookie headers. Disable CORS for this route and exclude
request bodies, cookies and callback query strings from logs.

```js
import { webHandler } from "../../crates/cell-sdk/js/identity.mjs"

export const POST = webHandler({
  space: "reader-demo", applicationId: "9e5d945d-d463-4605-85dc-1b4c4e920a89",
  origin: "https://reader.example", redirectUri: "https://reader.example/callback",
})
```

On the sign-in page, call `webReader()` before analytics. Start navigation
only when the reader chooses to sign in.

```js
import { webReader } from "./client.mjs"

const page = webReader()
document.querySelector("#sign-in").onclick = () => page.start({ invite_code: page.inviteCode })
```

On the dedicated callback page, submit the code and state once. The client
removes them from the address bar first. The server keeps the session in an
HttpOnly cookie. In this disposable example the reader saves one note, checks
it and signs out.

```js
import { webReader, saveEntry, readEntry } from "./client.mjs"

const page = webReader()
await page.complete()
await saveEntry(page.client, "/note", "Excerpt")
const note = await readEntry(page.client, "/note") // "Excerpt"
await page.client.logout()
```

An interrupted or rejected callback needs a fresh sign-in. After logout,
reading with the old client returns 401. To keep a session open for the
account example, defer logout until the reader chooses to sign out.

<a id="ex-id-04"></a>

## EX-ID-04. Open a shelf in a WeChat Mini Program

[Mini Program setup](../../docs/development.md#application-identity) · [Login and shelf calls](client.mjs)

Register the authentication and runtime domains with WeChat. In a Mini Program
page, supply the registered Mini Program instance and the platform's `wx`.
Keep one client in memory across pages.

```js
import { openMiniShelf, readEntry, saveEntry } from "./client.mjs"

const config = { space: "reader-demo", applicationId: "0d919717-f0d2-45d1-871e-9a65408e726b" }
Page({
  async onSaveBook() {
    const { client } = await openMiniShelf(config, wx)
    try {
      const previous = await readEntry(client, "/shelf")
      await saveEntry(client, "/shelf", "Night Flight")
      this.setData({ previous, title: await readEntry(client, "/shelf") })
    } finally {
      await client.logout()
    }
  },
})
```

Bind a button to `onSaveBook` and display the `previous` and `title` fields.
This single-action demo signs out after displaying "Night Flight".
A new reader should see `null` before saving. Sign back in with the first
reader to retrieve the saved title. For `IDENTITY_LINK_REQUIRED`, verify the
existing identity and link the login method. Test the real device and
registered domains before release.

<a id="ex-id-05"></a>

## EX-ID-05. Register an invited reader

[Registration policies](../../docs/development.md#registration-invitations) · [Client](client.mjs)

Use a test Realm with invitation-only registration. Serve the login page
with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. On the web,
replace the sign-in page code above with this version. Provide `#invite` as
an optional input and `#sign-in` as a button. Keep any fragment code in
memory. Do not log it or put it in the callback URL.

```js
import { webReader } from "./client.mjs"

const page = webReader() // takes #invite and removes it from the address bar
const input = document.querySelector("#invite")
const { registration_mode } = await page.client.auth("applications")
input.hidden = registration_mode !== "invite_only"
document.querySelector("#sign-in").onclick = () =>
  page.start({ invite_code: input.value.trim() || page.inviteCode })
```

Use the same callback as EX-ID-03. In the Mini Program, pass the supplied
code as the third argument to `openMiniShelf(config, wx, inviteCode)`. Send
a supplied code even if the policy changed during sign-in. A successful
first registration uses one invitation. A returning reader needs no code.

For `REGISTRATION_INVITE_REQUIRED` or `REGISTRATION_INVITE_INVALID`, allow a
new code and start a fresh sign-in. For `REGISTRATION_CLOSED`, explain that
new registrations are paused. Joining a family requires a separate Workspace
invitation.

<a id="ex-id-06"></a>

## EX-ID-06. Link another sign-in method and review sessions

[Linking and reauthentication](../../docs/development.md#application-identity) · [Account and sessions](client.mjs)

Register a second sign-in application for the same site and binding. Include
its UUID in `additionalApplicationIds` on the server in EX-ID-03. After a fresh
Web sign-in, let the reader choose the second provider within five minutes.
Use its registered UUID for `secondId`. Keep the application account ID on
the account page for comparison.

```js
import { webReader, readerSettings } from "./client.mjs"

const page = webReader()
const before = await readerSettings(page.client)
await page.start({ intent: "bind", application_id: secondId })
```

On return, complete the callback without overwriting the note or signing out.
Check that the account ID stayed the same, the second provider appears in
`identities` and the existing note is still present.

```js
import { webReader, readerSettings, readEntry } from "./client.mjs"

const page = webReader()
await page.complete()
const { account, identities, session, sessions } = await readerSettings(page.client)
const note = await readEntry(page.client, "/note")
```

Use `readerSettings(page.client, 1)` for the next page when `sessions.total_pages > 1`.
The binding rotates the session. On a conflict, read the current identities
before offering another action. Use `intent: "reauthenticate"` for a fresh
verification, or `intent: "replace"` with `replace_id` set to the reviewed
identity ID to replace a sign-in method. Each action needs its own callback.

For optional changes to a disposable test account, use the signed-in client
only after confirming the exact action. Read the settings again after each
change. Retain a verified method of signing back in.

```js
await page.client.auth("profile", { display_name: "Ari" })
const updated = await readerSettings(page.client) // updated.account.display_name is Ari
```

To revoke another session, select its ID from the list and call
`page.client.auth("revoke", { session_id: selectedSessionId })`.
To unlink an identity, call `page.client.auth("unbind", { identity_id: selectedIdentityId, operation_id: crypto.randomUUID() })`.
On a pending or unknown result, keep the operation and request IDs, then
inspect account settings before any retry. Sign out with `page.client.logout()`.

To close a disposable application account, first transfer or delete its
Workspaces and handle any private data you intend to erase. Closure leaves
business data in place. After explicit user confirmation, use
`page.client.auth("workspace", { action: "close", operation_id: crypto.randomUUID(), confirm: true })`.
Check that the receipt names the intended account. An `OWNERSHIP_BLOCKED`
error lists the remaining teams in `error.workspaces`.
