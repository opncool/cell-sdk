# Manage a Cell with reviewed targets

[Example index](../README.md) · [Cloud handbook](../../docs/development.md#cloud) · [Management API](../../docs/development.md#management-api)

Use the matching CLI and a private POSIX shell in `examples/cloud`. Choose **one** task. Read operations require an authorized account. For changes, obtain permission for that exact target and effect and use a disposable Space. A working login alone does not authorize any change. For purely local work use [Hello](../hello/README.md) or run [the package comparison](#ex-ops-04) on saved test inputs.

Use a dedicated shell. Choose the approved region below. Keep both region variables identical. Turn off shell tracing. Use a fresh private directory **outside** the project for each operation. Keep credentials, signed URLs, login links, invitation codes and original receipts out of chat and logs. Guarded variables such as `${SPACE_ID:?}` stop a command when you have not supplied the value.

```sh
set +x
umask 077
OUT=$(mktemp -d) || exit 1
REGION=run
export CELL_REGION="$REGION"
```

<a id="ex-ops-01"></a>
## EX-OPS-01 · Choose an account, session and regional Space

```sh
cell status
# Only when a new session is needed
cell login
cell status
cell account get
cell me
cell sessions list
cell regions
cell --region "$REGION" space list --page-index 0 --page-size 20 --order-by name.asc
```

Check the current account before logging in. A new login selects that account and replaces its local session for this endpoint. Approve the CLI in your browser. Compare the account and quota with the console. Pick a Space ID from this region. Inspect `cell --region "$REGION" space current --space "${SPACE_ID:?}" --json` for its ID, role and runtime origin. For an intentional change to the saved default use `cell --region "$REGION" space use "${SPACE:?}"` and verify `cell --region "$REGION" space current`. If values disagree, inspect profile and environment overrides before doing anything else. Matching names in other regions do not identify the same Space.

To revoke a specific test session, review its ID and use `cell sessions revoke "${SESSION_ID:?}"`. Use `cell logout` to end this CLI session. If remote revocation is uncertain, confirm it in the console. See [login](../../docs/development.md#login) and [regional selection](../../docs/development.md#cloud-regions).

<a id="ex-ops-02"></a>
## EX-OPS-02 · Create or share a Space

For an approved new Space choose an unused lowercase name. Run `cell --region "$REGION" space create "${SPACE:?}"` once. Record the UUID, then check the owner and members.

```sh
cell --region "$REGION" space get "${SPACE_ID:?}"
cell --region "$REGION" member list --space "$SPACE_ID"
cell --region "$REGION" invite list --space "$SPACE_ID"
```

An owner can issue a single-use viewer link using `cell invite create --region "$REGION" --space "${SPACE_ID:?}" --role viewer`. Deliver it privately. The recipient can preview and accept it in the console. For CLI use `cell invite preview --help` and `cell invite accept --help` only in a protected terminal, since the invitation argument is sensitive. Confirm the new role. If the link was misdirected, revoke its ID with `cell invite revoke --space "${SPACE_ID:?}" "${INVITE_ID:?}"` before issuing another.

After reviewing the account ID, an owner may use `cell member update --space "${SPACE_ID:?}" "${ACCOUNT_ID:?}" --role editor` or `cell member remove --space "${SPACE_ID:?}" "${ACCOUNT_ID:?}"`. A member can use `cell member leave --space "${SPACE_ID:?}"`. Recheck the directory and effective permissions. Keep the same selected region for every call. See [Space management](../../docs/development.md#cloud) and [role boundaries](../../docs/development.md#management-api).

<a id="ex-ops-03"></a>
## EX-OPS-03 · Publish privately and recover a missing result

Use [the full first deployment](../../docs/development.md#first-cloud) for the reviewed origin and Space checks. From the project directory, package your service. In this example the Cell is named `my-cell`. Keep the receipt outside the project.

```sh
cell pack --output "${OUT:?}/my-cell.tar.gz" --json > "$OUT/pack.json"
```

After approval and successful packaging, use the following **once** for an unused name. It activates the artifact and can return a one-time credential.

```sh
(
  set -euC
  openssl rand -hex 16 > "${OUT:?}/write.key"
  cell --region "${REGION:?}" deploy --space "${SPACE_ID:?}" --cell my-cell \
    "$OUT/my-cell.tar.gz" --idempotency-key "$(cat "$OUT/write.key")" --json > "$OUT/deploy.json"
  cell receipt "$OUT/deploy.json"
)
```

Look for a completed operation, a release ID and matching digests. On disconnect, check `cell operation --list-intents`, then `cell operation --intent "${INTENT_ID:?}"` or `cell operation "${OPERATION_ID:?}"` on the original account and region. Pending, unknown or missing evidence requires investigation. Do not create a new key or repeat the write. A replay cannot recover a one-time secret. See [write recovery](../../docs/development.md#operation-receipts).

<a id="ex-ops-04"></a>
## EX-OPS-04 · Compare the serving private release with the package

From this directory, use Python 3 and independently reviewed Space and Cell UUIDs. Set `NAME` to the packaged name. Capture a fresh read from the same region and compare it with the file saved at packaging time.

```sh
cell --region "${REGION:?}" cell get --space "${SPACE_ID:?}" "${NAME:?}" --json > "${OUT:?}/live.json" &&
python3 active.py "$SPACE_ID" "${CELL_ID:?}" "$OUT/pack.json" < "$OUT/live.json"
```

[The comparator](active.py) reads only these two local files. Expect the serving version and a zero exit status. The check requires a published release, private access and matching IDs, sequence and code and description digests. Review the account, configuration and intended version separately. Review the mismatch and retest HTTP and MCP at the approved address. A snapshot alone cannot prove availability or the origin of the files. See [deployments](../../docs/development.md#deploy).

<a id="ex-ops-05"></a>
## EX-OPS-05 · Stage, activate or roll back

Use the result of `cell cell get --space "${SPACE_ID:?}" "${NAME:?}" --json` to review the immutable Cell ID, configuration version and access mode. To stage an approved update to a private Cell without changing traffic, use

```sh
cell --region "${REGION:?}" deploy --space "${SPACE_ID:?}" --cell "${NAME:?}" "${PACKAGE:?}" \
  --no-activate --cell-id "${CELL_ID:?}" --expected-version "${CONFIG_VERSION:?}" --expected-auth-mode private
```

Review `cell releases list --space "${SPACE_ID:?}" --cell "${NAME:?}" --json`. The old release should remain active. After approval, refresh the configuration version and select the exact sequence and release UUID.

```sh
cell releases activate --space "${SPACE_ID:?}" --cell "${NAME:?}" --version "${SEQ:?}" \
  --cell-id "${CELL_ID:?}" --expected-version "${CONFIG_VERSION:?}" --release-id "${RELEASE_ID:?}"
```

For an authorized rollback, choose the earlier release, refresh **all** guards and use `cell rollback` with those same options. Verify both the serving release and current settings. A conflict calls for a new review. See [release guards](../../docs/development.md#deploy).

<a id="ex-ops-06"></a>
## EX-OPS-06 · Change access and settings without rebuilding

```sh
cell cell list --space "${SPACE_ID:?}"
cell cell get --space "$SPACE_ID" "${NAME:?}" --json
cell env list --space "$SPACE_ID" --cell "$NAME"
```

For a fresh reservation before first deployment, `cell cell create --space "${SPACE_ID:?}" "${NEW_NAME:?}" --auth private` creates a Cell and can reveal a credential once. Use the guarded update flow for this reserved name. For an existing Cell, check `cell cell update --help` for access, visibility, status and CORS options. To hide descriptions after approval, run `cell cell update --space "${SPACE_ID:?}" "${NAME:?}" --hidden true --expected-version "${CONFIG_VERSION:?}"`. This also disables MCP, so coordinate with callers first. Verify that discovery and MCP are closed. To restore them after approval, reread the version and set --hidden false.

For an approved browser client, first save the current CORS policy privately. Replace the demo origin with the exact reviewed origin, adjust methods and headers to the application, then submit the change with a freshly reviewed version.

```sh
cell cell update --space "${SPACE_ID:?}" "${NAME:?}" --expected-version "${CONFIG_VERSION:?}" \
  --cors '{"allow_origins":["https://app.example.org"],"allow_methods":["GET"],"allow_headers":["content-type"]}'
```

Check that only the intended origin passes preflight. Do not put a private Cell credential into a browser. Restore the saved policy with a fresh version if needed. Object-store PUT permissions for [file uploads](../../docs/development.md#file-access) are separate.

For an unused ordinary key, run `cell env set --space "${SPACE_ID:?}" --cell "${NAME:?}" GREETING kit --public --expected-version 0`. Recheck the handler after the configuration refresh. Delete only your override with `cell env delete --space "${SPACE_ID:?}" --cell "${NAME:?}" GREETING --expected-version "${VALUE_VERSION:?}"`. The inherited value should return. Use [secret input](../../docs/development.md#deploy) for confidential settings.

Rotation invalidates callers. If expressly approved, use `cell secret rotate --space "${SPACE_ID:?}" --cell "${NAME:?}"` for this Cell, or `cell space rotate-secret "${SPACE_ID:?}"` for a reviewed Space-wide change. Update authorized clients through a secret store and check the previous credential fails. See [management commands](../../docs/development.md#cloud-commands).

<a id="ex-ops-07"></a>
## EX-OPS-07 · Trace a request, budget and audit entry

From a controlled HTTP response, copy its request ID. Keep all filters unchanged when following a cursor.

```sh
cell logs --space "${SPACE_ID:?}" --cell "${NAME:?}" --request-id "${REQUEST_ID:?}" --limit 10 --json
cell space audit "$SPACE_ID" --page-index 0 --page-size 20
cell me
```

Compare the version when present, status and time window with the request. Audit rows describe control operations. Account usage may include other applications. An empty page and an unavailable log service need different handling. Retry a read later if unavailable. See [pagination and diagnostics](../../docs/development.md#pagination).

<a id="ex-ops-08"></a>
## EX-OPS-08 · Compare management HTTP and platform MCP

Use an approved management endpoint and a private curl config containing the platform Authorization header. This example requires curl and jq. `API` is the reviewed HTTPS origin, with no trailing slash. [The request](list-spaces.json) lists the first page in name order. It does not call an application's MCP endpoint.

```sh
curl -q --config "${AUTH_FILE:?}" -fsS -H "X-Cell-Region: ${REGION:?}" \
  "${API:?}/spaces?page_index=0&page_size=20&order_by=name.asc" > "${OUT:?}/spaces.json" &&
curl -q --config "$AUTH_FILE" -fsS -H "X-Cell-Region: $REGION" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/call' -H 'Mcp-Name: space_list' \
  --data-binary @list-spaces.json "$API/mcp" > "$OUT/mcp.json" &&
jq -e --slurpfile page "$OUT/spaces.json" '
  .id == "spaces-1" and .result.isError == false and
  .result.structuredContent.status == 200 and
  (.result.structuredContent.body.items | map(.id)) == ($page[0].items | map(.id))
' "$OUT/mcp.json"
```

Expect `true` for a stable directory. If it changes between reads, repeat both reads. For a protocol mismatch align the method, version, tool and metadata. Never assume an HTTP 200 proves the tool succeeded. See [platform MCP](../../docs/development.md#platform-mcp).

<a id="ex-ops-09"></a>
## EX-OPS-09 · Read scoped business data from the control plane

Use an authorized data operator account and an existing test key. Replace `example-key` with your own non-sensitive identifier.

```sh
printf '%s' '{"key":"example-key"}' | cell --region "${REGION:?}" resource kv get \
  --cloud --space "${SPACE_ID:?}" --input - --json
```

Check the selected scope before interpreting a missing value. For authorized account data, look up IDs with `cell resource users list --cloud --space "$SPACE_ID"` and add `--realm "$REALM" --user "$USER_ID"`. For team data, use `cell resource workspaces list --cloud --space "$SPACE_ID"` and `--realm "$REALM" --workspace "$WORKSPACE_ID"`. See [management access](../../docs/development.md#management-api) and [the local equivalent](../checkout/README.md#ex-data-10).

<a id="ex-ops-10"></a>
## EX-OPS-10 · Review a domain or rename

```sh
cell space domain get --space "${SPACE_ID:?}"
cell space get "$SPACE_ID"
```

On an approved test hostname follow [domain setup](../../docs/development.md#cloud-commands). Use `cell space domain bind "${HOSTNAME_TO_BIND:?}" --space "${SPACE_ID:?}"`, set the returned DNS record and run `cell space domain check --space "$SPACE_ID"`. Wait for verified routing and TLS. Inspect DNS on failure. To disconnect, review the binding and use `cell space domain unbind --binding-id "${BINDING_ID:?}" --space "${SPACE_ID:?}"` only after clients have moved.

To rename in the console, open Space Settings → General, review the new origin and confirm the exact name. Look up the original UUID again. Membership must persist and clients must use the new address. See [Space changes](../../docs/development.md#cloud).

<a id="ex-ops-11"></a>
## EX-OPS-11 · Check recovery and closure boundaries

Review the owner, disposable target and impact first. The following commands inspect state or **preview** effects. Run them separately. Both previews intentionally return nonzero. Check for a confirmation prompt or a specific blocker, since an access error is not a preview. Keep confirmation flags off.

```sh
cell space get "${SPACE_ID:?}"
cell space delete "$SPACE_ID"
cell account close
```

For an approved suspension, use `cell space suspend "${SPACE_ID:?}"` and verify invocation stops. After approval to resume, `cell space resume "$SPACE_ID"` restores hosting for an active Space. To remove one test Cell only, review the target and use `cell cell delete --space "${SPACE_ID:?}" "${NAME:?}" --cell-id "${CELL_ID:?}" --expected-version "${CONFIG_VERSION:?}"`. Expect 404 at its previous URL.

For a Space already in recovery, verify the deletion ID and deadline. A separately authorized `cell space restore "${SPACE_ID:?}" --deletion-id "${DELETION_ID:?}"` preserves its UUID and prior hosting state. `cell space purge` and confirmed account closure can permanently destroy data. Review the [recovery procedure](../../docs/development.md#space-recovery) and [account blockers](../../docs/development.md#account-closure) before any further action. Never repeat an uncertain write simply because a response is missing.
