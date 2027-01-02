<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="cloud"></a>

# Deploy to Cell Cloud

Use the same `cell` CLI to develop locally, package a service and deploy it to [Cell Cloud](https://cell.cool/). The public management API defaults to `https://api.cell.cool`. Cell manages accounts, quotas, artifact storage and deployment.

Before uploading code or data, review the [acceptable use policy](https://cell.cool/terms/#acceptable-use) and [restricted workloads](https://cell.cool/terms/#restricted-data). These rules apply to private and public services, including automated deployments. Use synthetic records for demos. Do not put medical records, payment card data, biometrics or other restricted data in requests, files or logs.

If the API returns `CELL_RESTRICTED`, open the Cell details in the console for the case ID. [Request a review or report abuse](https://cell.cool/terms/#report-abuse) with the public hostname and Cell name. Omit credentials, query strings and personal data.

<a id="login"></a>

### Sign in and select a Space

Examples · Select a session, account, region and Space (`examples/cloud/README.md#ex-ops-01`)

Run `cell login` and approve the request in your browser. The CLI gets its own session. You don't need to create a token, copy credentials or select scopes. If the browser doesn't open, run `cell login --no-browser` and follow the link. A canceled, expired or failed request leaves you signed out of that new session.

```sh
cell login
cell me
cell space list
cell space use alpha
cell space current
cell logout
```

The CLI and web console use the same account and Space roles. Owners manage membership, invitations and suspension of the entire Space. Editors manage resources. Viewers can inspect structure, runtime logs and settings metadata. Business records, configuration values, file contents and download URLs are restricted. The server checks role changes, removals and session revocations on each request.

Manage your CLI sessions with `cell sessions list` and `cell sessions revoke <SESSION_ID>` or in the web console under account security. The console lists both browser and CLI sessions. You can revoke one session, revoke by sign-in application or sign out on all devices. Revoking the current browser session signs you out. If a result is pending, keep the operation ID and check it on the security page with a valid session for the same account. `cell logout` revokes the current CLI session and removes local credentials. Browser sessions stay separate. After a connection failure or temporary gateway error, the CLI checks that the original session is still active for the same account before retrying once. Pending operations are never replayed. If revocation remains unconfirmed, local credentials stay cleared and the command exits with an error. Use the session ID in the output to revoke that session from account security or another CLI login. Running logout again after local sign-out cannot revoke the previous session.

| Setting | Flag | Environment variable |
| --- | --- | --- |
| Management API | `--api-url` | `CELL_API_URL` |
| Space for this command | `--space` | `CELL_SPACE` |
| CLI configuration file | `--config` | `CELL_CONFIG` |

The CLI uses the first nonempty API URL from the flag, environment, saved setting or default. For the Space, it checks `--space`, then `CELL_SPACE`, then the selection saved by `cell space use`. Run `cell space current` to see the effective target and its source.

The CLI stores a stable Space ID per account and API endpoint. If the saved Space becomes inaccessible, select another one explicitly. A new Space with the same name has a different ID. When you supply a name, the CLI resolves it to an accessible ID once per command. Each browser tab uses the Space ID in its URL. Browser and CLI selections are independent.

Use `--config` or `CELL_CONFIG` to override `$XDG_CONFIG_HOME/cell/config.json`. When XDG is unset, macOS and Linux use `$HOME/.config/cell/config.json`. Native Windows checks `%APPDATA%/cell/config.json`, then `%USERPROFILE%/.config/cell/config.json` or the corresponding path under `HOME`. Credentials are stored per endpoint and account, with mode `0600` on Unix. Keep them out of project repositories and artifacts.

Local `init`, `dev`, `invoke`, `pack` and `schema` commands run without reading your cloud identity or Space. `CELL_ACCESS_SECRET` authenticates calls to protected services independently of your management session.

<a id="cloud-regions"></a>

### Choose a cloud region (preview)

Examples · Manage Space membership and invitations (`examples/cloud/README.md#ex-ops-02`)

Run `cell regions` to check the directory for this endpoint. Confirm the region, Space UUID and runtime origin before any write. Stop if the directory or target is unavailable.

In a signed-in shell, run these commands from any directory. Replace `alpha` with an accessible Space in the selected region.

```sh
cell regions
cell --region run space list
cell --region run space use alpha
cell --region run space current --json
```

For a cloud command, `--region` takes precedence over `CELL_REGION`. Omitting both selects `run`. An empty, invalid or unavailable region stops the operation. Each account and API endpoint has a separate saved Space per region. A selection saved before this feature applies only to `run`. Login stays shared. Local development needs no region.

In the console, choose a region in the Space menu, then select a Space. Changing regions clears the current target in that tab. Two Spaces may share a name across regions. Before writing or deploying, check the region, Space UUID, name and runtime domain. In automation, pin the UUID with `--space` and supply the same region on every command, including retries. Use the returned HTTP and MCP URLs. If a target doesn't match, stop and check access. Keep invitations in their original region.

### Share and manage a Space

As an Owner, run `cell invite create --space alpha --role editor` and send the single-use link to the intended recipient. Links expire after one day by default. You can set an expiry or revoke an invitation. A signed-in user must confirm acceptance. The first successful join consumes the link. Previews and visits by existing members leave it valid. Use `member list/update/remove/leave` to manage membership or leave. Ownership transfer is unavailable.

The console uses the same API and permissions. From the Space overview, Cell details, Space settings and account settings, you can provision resources, activate previous releases, manage configuration and secrets, and inspect logs, quotas and audits. Build and upload artifacts with the CLI. There is no hosted source editor or build step.

An Owner can rename a Space under **Space Settings → General**. Preview the new runtime address and update HTTP and MCP clients after the rename. The Space ID, members, Cells, releases and credentials stay the same. Routing retries transient synchronization failures. Existing management links and saved CLI selections use the stable ID. No redeployment is needed.

<a id="space-recovery"></a>

#### Delete or restore a Space

Examples · Review suspension, recovery and account closure (`examples/cloud/README.md#ex-ops-11`)

Review the impact under **Space Settings → General** or check the target with `cell space list` and `cell space get <SPACE_ID>`. Deletion stops new calls and writes across the entire Space for all members. Lifecycle commands require a stable ID. Check the current server state from the CLI or console.

| Owner action | Command |
| --- | --- |
| Preview deletion | `cell space delete <SPACE_ID>` |
| Confirm deletion and start the recovery window | `cell space delete <SPACE_ID> --yes` |
| Restore before the deadline | `cell space restore <SPACE_ID> --deletion-id <DELETION_ID>` |
| Preview an early permanent deletion | `cell space purge <SPACE_ID> --deletion-id <DELETION_ID>` |
| Confirm and end the recovery window immediately | `cell space purge <SPACE_ID> --deletion-id <DELETION_ID> --yes` |

You have **168 hours** from the first accepted deletion request. Repeating it keeps the same deadline. Restoration preserves the ID, name, data, current members and prior hosting state, including manual suspension. A later deletion receives a new deletion ID.

Expiry or a confirmed purge starts irreversible cleanup. Cell reserves the name and ownership until cleanup succeeds and retries failed steps. Once released, the name can refer to a new Space with independent data and a new ID. Select it explicitly. Other Spaces and accounts remain available.

<a id="account-closure"></a>

#### Close your account

Check the account and any blockers under account security or with `cell account close`. All Spaces you own must finish cleanup, including any still in recovery. Transfer or delete application Realms you personally own under **Account settings → Realms**. Platform administrators manage platform Realms. Membership in someone else's Space doesn't block closure. If a request fails these checks, submit it again once the blockers are gone.

Review the account ID and consequences, then confirm in the console or run `cell account close --confirm-account <ACCOUNT_ID>`. You must have authenticated within the last ten minutes. If prompted, reauthenticate in the browser and run `cell login` for a fresh CLI session. Closure immediately revokes all sessions, removes profile and sign-in identities, and leaves other Spaces while preserving shared work. Closure is permanent. Signing up again creates a new account ID.

<a id="deploy"></a>

### Deploy a local artifact

Examples · Compare a private release with local package digests (`examples/cloud/README.md#ex-ops-04`) · Stage, activate or roll back a release (`examples/cloud/README.md#ex-ops-05`)

For a first deployment, private storage of receipts and a live test, see [Your first Cell](development.md#first-cell). Before updating a service, run `cell cell get --space "$SPACE" my-cell` with your Cell name and verify the target, access mode and active version.

`cell deploy` checks the Wasm and description digests against the exact package it uploads. It creates an immutable release and activates it by default. Omitting the update flags requires an unused name and creates a private Cell. A pre-created Cell counts as an update. A soft-deleted name requires explicit `cell cell create` before an update can use the restored history.

For an update, review `cell cell get --space "$SPACE_ID" my-cell --json` in your private terminal. Set `CELL_ID` and `CONFIG_VERSION` to the approved `cell.id` and `cell.config_version`. Check `cell.auth_mode` and the active release. A changed target, policy or version stops the write. Repeat the review before making a new decision.

```sh
# An approved update of an existing private Cell, staged without switching traffic.
cell --region "${REGION:?}" deploy --space "${SPACE_ID:?}" --cell my-cell my-cell.tar.gz \
  --no-activate --cell-id "${CELL_ID:?}" --expected-version "${CONFIG_VERSION:?}" \
  --expected-auth-mode private
```

To activate or roll back, also verify `release.id` and `release.version_seq` from `cell releases list`. Supply `--release-id`, `--version`, `--cell-id` and `--expected-version`. For `cell cell delete`, supply the reviewed `--cell-id` and `--expected-version`. These checks also apply to API and MCP clients.

The result includes the version, service URL and MCP endpoint. Use `--no-activate` to upload and validate without switching traffic, `--idempotency-key` to identify retries of the same deployment, and `--source-meta` for JSON metadata free of secrets.

Deployments are independent of managed settings. Add or rotate a Variable or Secret after deployment and verify it with a real request after the snapshot refresh. The handler validates missing or empty inputs. No new build or deployment is required.

Use lowercase, DNS-safe names for Spaces and Cells. Check your permissions and available quota. Creation and explicit rotation reveal the access secret only once. Private Cells, the default, require `X-Cell-Access-Secret` for service calls. Public descriptions and MCP discovery allow anonymous access. Tool execution enforces service authentication. Keep the saved credential for an existing Cell. After rotation, allow up to five seconds for service replicas to refresh their authorization data. Verify that callers use the new credential and that the old one fails. Rotate a Space credential with `cell secret rotate --space "$SPACE"` and update callers.

To reserve a name or set secrets before deployment, create the Cell before the [first deployment](development.md#first-cell). Read `.access_secret` from `cell-create.json` in this case. The deployment receipt won't include it. If the name is taken, choose another and verify that creation succeeded before continuing.

```sh
(umask 077 && set -C && cell cell create --space "${SPACE:?}" my-cell --json > "${RECEIPTS:?}/cell-create.json")

# Only if the service needs API_KEY
printf '%s' "$API_KEY" | cell env set --space "$SPACE" --cell my-cell API_KEY --value-stdin
```

Supply `API_KEY` through your process's secret source. Omit `--cell` for a shared Space setting. A Cell-specific value takes precedence. `env list` hides secret values. Use `--public` for a regular setting and `--change-kind` with a replacement value to change the classification. For an explicit version check, pass the observed version unchanged with `--expected-version`. Use zero only for creation. When omitted, the CLI reads the current version before writing. A confirmed replacement returns a fresh version and the stored classification. Deletion returns the removed version.

<a id="cloud-commands"></a>

### Connect a custom subdomain

Examples · Change visibility, CORS, variables or credentials (`examples/cloud/README.md#ex-ops-06`) · Check a custom domain or rename a Space (`examples/cloud/README.md#ex-ops-10`)

A Space owner can add one HTTPS alias under **Space Settings → General**. Use a dedicated subdomain such as `apps.example.com`. It serves every current and future Cell in the Space at its existing path. For example, `/notes/42` and `/notes/_cell/mcp` work on both hosts. The default address stays available.

1. Enter the subdomain. Copy the generated CNAME target into the DNS record for that name. Use DNS-only mode and keep the CNAME visible. Zone apexes, wildcards and flattened records are unsupported.
2. Wait for DNS verification and certificate issuance. Use **Check** after changing DNS. HTTPS may be unavailable during initial setup, so use a new subdomain when migrating live traffic. If issuance stalls, check your CAA policy and public access on port 80.
3. Once active, copy the URLs from the Cell page. Review allowed browser origins and login callbacks separately. Credentials and quotas are shared with the default address.

Keep the CNAME for automatic renewal. Renaming the Space preserves the alias. To disconnect, remove the binding, wait until removal finishes, then delete the DNS record. Rebinding requires a new target.

With Cell CLI v0.21.0, use the same Space ID for each step. After binding, add the returned CNAME before requesting a check. Repeat `get` until the status is `active`.

```sh
cell space domain bind apps.example.com --space "$SPACE_ID"
# Add the CNAME at your DNS provider.
cell space domain check --space "$SPACE_ID"
cell space domain get --space "$SPACE_ID"
# To remove, use the binding ID shown by get.
cell space domain unbind --binding-id "$BINDING_ID" --space "$SPACE_ID"
```

### Management commands

| Command after `cell` | Purpose |
| --- | --- |
| `login/logout/status/me` | Authorize the CLI, end its session or check your identity |
| `receipt FILE` | Print [selected receipt fields](cli.md#cli-json) offline, with no session or network access |
| `operation --list-intents` / `operation --intent <UUID>` | Find a local record and look up the original management operation after a lost response |
| `operation --idempotency-key <KEY> --kind space-create` or `--kind effect` | Look up the original key in its [management namespace](api-and-mcp.md#operation-receipts) |
| `operation <UUID>` | Check the original operation with a valid session for the same account, including unconfirmed remote revocation during logout |
| `sessions list/revoke` / `account get/close` | Manage your sessions and account |
| `member list/update/remove/leave` / `invite create/list/revoke/preview/accept` | Manage Space membership and invitations |
| `regions` | List the [regions](#cloud-regions) available on this endpoint |
| `space list/create/get/use/current` | Create and select a Space, inspect quotas |
| `space delete/restore/purge` | Delete, restore or permanently remove a Space |
| `space suspend/resume/audit/rotate-secret` | Suspend or resume hosting, review audit events or rotate the Space credential |
| `cell list/create/get/update/delete` | Manage hosted Cells, access, CORS, description visibility and enabled state |
| `deploy` / `releases list/activate` / `rollback` | Publish, list or activate immutable releases |
| `resource <RESOURCE> <ACTION> --cloud --space <SPACE>` | Access [configuration and data](checkout.md#resources-live) in an authorized Space |
| `env list/set/delete` | Manage Space or Cell settings and secrets |
| `secret rotate` | Rotate a Space or Cell access secret |
| `logs` | Query runtime logs by time, `request_id` and cursor when logging is available |

```sh
cell releases list --space "${SPACE_ID:?}" --cell hello
# Only after authorization to reactivate this exact release
cell rollback --space "${SPACE_ID:?}" --cell hello --version 1 \
  --cell-id "${CELL_ID:?}" --expected-version "${CONFIG_VERSION:?}" --release-id "${RELEASE_ID:?}"
cell --json space list --page-index 0 --page-size 20 --order-by name.asc
```

Use the [JSON output contract](cli.md#cli-json) for scripts. [Management lists](api-and-mcp.md#pagination) and storage queries accept different pagination fields. Save the [operation receipt](api-and-mcp.md#operation-receipts) before a follow-up action.

On `RESOURCE_MODIFIED`, reread the setting or Cell before deciding whether to resubmit. Configuration responses hide secrets. Activating an older release keeps the current secrets. Logs have their own time window and cursor. An empty result is distinct from a logging outage. See each command's `--help` for details.

After deployment, test HTTP behavior, `_cell/openapi.json`, `_cell/skill.zip` and `_cell/mcp` at the verified service address. The [platform MCP endpoint](api-and-mcp.md#platform-mcp) manages authorized targets and diagnostics. Use the CLI for artifact uploads and a private terminal for credentials.
