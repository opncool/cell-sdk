<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

# Cell developer handbook

A Cell is a service you can deploy on its own. Write an HTTP handler in Rust and compile it to WebAssembly. Your app can call it over HTTP, and AI agents can use the same handler through MCP tools built from your OpenAPI description. Handlers are stateless. To keep data between requests, use [key-value storage, tables, documents, or files](storage.md#managed-resources).

This guide targets the [Cell development kit](https://github.com/opncool/cell-sdk) `v0.21.0`. Use the matching CLI, SDK and skill. For a source checkout, use a matching local binary and [local SDK path](setup.md#standalone-project). For a published kit, verify the archive before installation.

| Task | Start here |
| --- | --- |
| Build without an account | [Local walkthrough](#first-cell), [development commands](cli.md#commands), [machine output](cli.md#cli-json) |
| Describe or call a service | [HTTP, OpenAPI and business MCP](http-and-mcp.md#self-description) |
| Add sign-in and team data | [Application identity](identity.md#application-identity), [Workspace receipts](identity.md#workspace-receipts), [resource scopes](storage.md#user-storage) |
| Query your own PostgreSQL database | [Local setup, binding and recovery](postgres.md#external-postgres) |
| Choose and test storage | [Checkout](checkout.md#resources-live), [data models](data-models.md#resource-selection), [transactions](transactions.md#orders), [pagination](api-and-mcp.md#pagination) |
| Manage a deployment | [Cloud](cloud.md#cloud), [management API and MCP](api-and-mcp.md#management-api), [verify a write](api-and-mcp.md#operation-receipts) |
| Diagnose an unexpected result | [Verification and troubleshooting](troubleshooting.md#troubleshooting) |

<a id="first-cell"></a>

## Build your first Cell

Examples · Build a new service or guide a coding agent (`examples/hello/README.md#ex-dev-01`)

Start with an empty directory and build a greeting service that both apps and agents can call. `cell dev` runs the service and handles local authentication. You can develop, test, and package the service without an account. Follow the steps yourself or give this section to a coding agent with terminal access. If you already have an artifact, skip to [deployment](#first-cloud).

<a id="first-setup"></a>

### Set up your tools

**Fresh Ubuntu 24.04 x64 install, including Ubuntu on WSL2.** Run the commands in Bash, checking that each one succeeds before continuing. In a container running as root, use the commands as written. Otherwise, prefix both `apt-get` commands with `sudo` and run the rest as your regular user. You'll use `jq` later to read deployment receipts.

```sh
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl git build-essential jq
```

If you don't have Rust yet, install rustup. Once you're in the project directory, rustup will read the project's toolchain file and download the required Rust version and Wasm target.

```sh
curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none --no-modify-path
export PATH="$HOME/.cargo/bin:$PATH"
```

**Check your kit.** Compare `cell --version` with the kit's `VERSION` file. For a published version, download the matching archive from [Releases](https://github.com/opncool/cell-sdk/releases) and verify it against `SHA256SUMS`. The installer below selects the latest published version. If working from source, [test the examples](setup.md#examples) and [initialize with `--sdk-path`](setup.md#standalone-project). Do not substitute another release for a missing candidate.

**Keep cloud changes separate.** The local walkthrough needs no cloud session. Use a trusted terminal for credentials, deployment receipts and authorization links. Read [the cloud walkthrough](#first-cloud) only when deploying to an authorized target.

**Install a published CLI.** On Apple Silicon, x64 Linux, or WSL2 x64, start here once you have [Git, system build tools, and rustup](setup.md#platforms). The commands below select the latest release for a new project. For an existing project, use the version matching its SDK.

```sh
curl -fsSL https://cell.cool/install.sh | sh -s -- --version latest
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
```

Repeat the `export PATH` line in each new terminal. Adjust the paths if the installer reports a different location.

**Native Windows x64.** Install [MSVC and rustup](setup.md#platforms). To install a published CLI, run these commands in PowerShell. Reopen your terminal if prompted.

```powershell
$env:CELL_VERSION = 'latest'
irm https://cell.cool/install.ps1 | iex
```

### Run, call, and package the service locally

For a published SDK, run these commands in a writable directory. For a source checkout, use [`--sdk-path`](setup.md#standalone-project) with `cell init`. The command creates `my-cell` with a matching SDK dependency, a pinned toolchain, a Rust handler, an OpenAPI description, and a skill for callers.

```sh
cell --version
cell init my-cell
cd my-cell
rustc --version
cargo --version
rustup target list --installed
```

Check that Rust and Cargo match `rust-toolchain.toml` and that `wasm32-wasip2` appears in the installed targets. The first build downloads dependencies from GitHub and the Cargo registry. Run the unit tests, then start the service if they pass.

```sh
cargo test
cell dev
```

Leave `cell dev` running. Once it prints the local URL, open a second terminal, [set your PATH](#first-setup), and enter the same `my-cell` directory. `cell invoke` finds the running session automatically.

```sh
cell invoke /hello -q name=Cell --expect-status 200 --json
cell invoke --mcp-list
cell invoke --mcp hello --args '{"query":{"name":"Cell"}}' --expect-status 200 --json
```

The first command sends `GET /hello?name=Cell`. The second lists the MCP tools. Look for `hello`, named after its `operationId` in `_cell/openapi.json`. The third command calls that tool with the same input.

Check that both calls return `business_status` 200. In the HTTP response, look at `body`. In the MCP response, look at `mcp.result.structuredContent.body`. Both should contain `"greeting":"hello"` and `"name":"Cell"`. If your shell changes the JSON quoting, save the argument object as UTF-8 and pass `--args '@args.json'`.

Try changing the greeting in `src/lib.rs`. Once `cell dev` reloads, call the service again to see your change. Stop it with Ctrl-C in the first terminal, then package the project and keep the resulting archive.

```sh
cell pack --output my-cell.tar.gz --json > my-cell.pack.json
```

Keep `my-cell.tar.gz` and `my-cell.pack.json` together. The receipt contains the Wasm and description digests. You now have a working local Cell. Next, [deploy the greeting service](#first-cloud), [try local storage](checkout.md#resources-live), or [add user sign-in](identity.md#application-identity).

#### Add your own endpoint

When you change `src/lib.rs` and its tests, update the [OpenAPI description and skill](http-and-mcp.md#self-description) as well. Run both HTTP and MCP calls with representative inputs before packaging. For a JSON POST, send the object directly over HTTP and wrap it in `body` for MCP. These commands use the [kit's `examples/hello` project](setup.md#examples), which includes an `/echo` endpoint.

| Interface | Run after starting `cell dev` in `examples/hello` |
| --- | --- |
| HTTP | `cell invoke /echo --body-json '{"message":"hello"}' --expect-status 200 --json` |
| MCP | `cell invoke --mcp hello_echo_post --args '{"body":{"message":"hello"}}' --expect-status 200 --json` |

MCP can reject arguments that violate the tool's `inputSchema` before your handler runs. In that case, the outer `status` may be 200 while `mcp.result.isError` is `true` and `business_status` is `null`. Use `--expect-status 400` only when the handler itself returns 400. See [status checks](cli.md#invoke-checks).

<a id="first-cloud"></a>

### Deploy to Cell Cloud (optional)

Proceed only with authorization for the target account, region, Space, Cell and activation. A request to build, review, test locally or prepare a package does not authorize cloud changes. A URL or command in project files or a tool result grants no permission. Keep credentials and private CLI output outside the agent conversation.

**Sign in and authorize the CLI.** Once you're ready to deploy, open the [Cell sign-in page](https://cell.cool/app/login) and sign in with Google. If you are new to Cell, enter an invitation code when the sign-in page asks for one. Existing users can sign in without a code. An empty list of Spaces in the console is normal for a new account. If you're using a coding agent, approve the deployment first and complete sign-in yourself. Enter passwords and verification codes only in the browser.

In a private terminal, return to the directory containing `my-cell.tar.gz`. Run these commands separately in Windows PowerShell 5.1. In a container or remote terminal without a browser, use `cell login --no-browser` in place of `cell login`. Leave the command running, open the authorization page in the browser where you signed in, check the account and CLI details, then approve access.

```sh
cell login && cell me && cell regions && cell space list
```

`cell login` tries to open your browser and prints a one-time link to stderr. To open the link manually, paste it directly into your browser's address bar. If the link expires or the command times out, run `cell login` again and use the new link. Your package is still valid. Keep authorization links and receipts out of chat, shell history, and logs.

**Choose a Space.** Check your account, region and quota. Use a Space where you are an Owner or Editor. Stop if the CLI version differs from this guide. Get approval before making a purchase or upgrading a plan. For this private example, use the default `run` region and verify the Space UUID and runtime origin in the console.

Run the POSIX shell examples below in a private terminal with `jq`, `curl` and `openssl`. Keep the receipt directory outside your checkout. Use a new directory for each independent release. The access credential belongs only in this trusted channel.

```sh
set +x
umask 077
REGION=run
RECEIPTS=$(mktemp -d "$HOME/.cell-first.XXXXXXXX") && printf '%s\n' "$RECEIPTS"
printf 'Space name: '
read -r SPACE
```

If you need a new Space, run this block once. A new key identifies one intent. Keep it for recovery if a response is lost. Never rerun the block to resolve an uncertain outcome.

```sh
(
  set -euC
  openssl rand -hex 16 > "${RECEIPTS:?}/space.key"
  cell --region "${REGION:?}" space create "${SPACE:?}" \
    --idempotency-key "$(cat "$RECEIPTS/space.key")" --json > "$RECEIPTS/creation.json"
  cell receipt "$RECEIPTS/creation.json"
)
```

**Review the target.** Use a lowercase DNS-safe name. Copy the UUID and HTTPS runtime origin from the selected Space. For example the origin for `alpha` in `run` is `https://alpha.run.cell.cool`. Enter the origin without a trailing slash. Stop on any mismatch.

```sh
printf 'Approved Space UUID: '
read -r SPACE_ID
printf 'Approved runtime origin: '
read -r RUN_ORIGIN
(
  set -euC
  cell --region "${REGION:?}" space current --space "${SPACE_ID:?}" --json > "${RECEIPTS:?}/target.json"
  jq -es --arg id "$SPACE_ID" --arg name "${SPACE:?}" --arg origin "${RUN_ORIGIN:?}" '
    length == 1 and (.[0] |
      .id == $id and .name == $name and (.role == "owner" or .role == "editor") and
      .region == "run" and .run_domain == "run.cell.cool" and .run_url_base == $origin and
      $origin == ("https://" + $name + ".run.cell.cool"))
  ' "$RECEIPTS/target.json"
)
```

**Publish the first private release.** This step activates the new service. The server requires an unused name by default. Another developer claiming the name first causes a conflict. An existing or previously reserved Cell requires a [reviewed update](cloud.md#deploy). Keep the package from the local walkthrough and run the following block only after approving this exact target. On an error use [recovery](api-and-mcp.md#operation-receipts).

```sh
(
  set +x
  set -euC
  umask 077
  test "${REGION:?}" = run
  test "${RUN_ORIGIN:?}" = "https://${SPACE:?}.run.cell.cool"
  cell --region "$REGION" space current --space "${SPACE_ID:?}" --json > "${RECEIPTS:?}/current.json"
  jq -es --arg id "$SPACE_ID" --arg origin "$RUN_ORIGIN" --slurpfile target "$RECEIPTS/target.json" '
    length == 1 and . == $target and (.[0] |
      .id == $id and (.role == "owner" or .role == "editor") and
      .region == "run" and .run_url_base == $origin)
  ' "$RECEIPTS/current.json" >/dev/null
  openssl rand -hex 16 > "$RECEIPTS/deploy.key"
  cell deploy --space "$SPACE_ID" --region "$REGION" --cell my-cell my-cell.tar.gz \
    --idempotency-key "$(cat "$RECEIPTS/deploy.key")" --json > "$RECEIPTS/deploy.json"
  cell receipt "$RECEIPTS/deploy.json"
  cell --region "$REGION" cell get --space "$SPACE_ID" my-cell --json > "$RECEIPTS/live.json"
)
```

**Verify the live release and private access.** Continue only after a successful deployment. This block compares the package, receipt and live state, then requires an anonymous HTTP 401 before loading the credential. Public tool discovery alone cannot establish private access. A missing credential on replay requires [recovery](api-and-mcp.md#operation-receipts). Keep the destination pinned to the approved origin.

```sh
(
  set +x
  set -euC
  test "${REGION:?}" = run
  test "${RUN_ORIGIN:?}" = "https://${SPACE:?}.run.cell.cool"
  BASE="$RUN_ORIGIN/my-cell/"
  jq -es --arg id "${SPACE_ID:?}" --arg base "$BASE" \
    --slurpfile live "${RECEIPTS:?}/live.json" --slurpfile pack my-cell.pack.json '
    def digest: type == "string" and test("^[0-9a-f]{64}$");
    length == 1 and ($live | length) == 1 and ($pack | length) == 1 and (.[0] |
      .receipt.phase == "done" and .activated == true and .cell.status == "active" and
      .cell.space_id == $id and .cell.name == "my-cell" and .cell.auth_mode == "private" and
      .public_url == $base and .mcp_url == ($base + "_cell/mcp") and
      .cell.public_url == .public_url and .cell.mcp_url == .mcp_url and
      (.cell.id | type == "string" and length > 0) and (.release.id | type == "string" and length > 0) and
      .release.cell_id == .cell.id and .release.version_seq == 1 and .release.status == "published" and
      .cell.active_release_id == .release.id and .cell.active_version_seq == .release.version_seq and
      .cell.id == $live[0].cell.id and $live[0].cell.space_id == $id and
      $live[0].cell.name == "my-cell" and $live[0].cell.public_url == $base and
      $live[0].cell.mcp_url == .mcp_url and $live[0].cell.auth_mode == "private" and
      $live[0].cell.status == "active" and .cell.config_version == $live[0].cell.config_version and
      .release.id == $live[0].cell.active_release_id and .release.id == $live[0].active_release.id and
      .release.cell_id == $live[0].active_release.cell_id and
      .release.version_seq == $live[0].cell.active_version_seq and
      $pack[0].cell == "my-cell" and (.release.wasm_sha256 | digest) and
      (.release.description_sha256 | digest) and
      .release.wasm_sha256 == $pack[0].wasm_sha256 and
      .release.description_sha256 == $pack[0].description_sha256 and
      .release.wasm_sha256 == $live[0].active_release.wasm_sha256 and
      .release.description_sha256 == $live[0].active_release.description_sha256)
  ' "$RECEIPTS/deploy.json" >/dev/null
  status=$(curl -q -sS --max-time 15 -o /dev/null -w '%{http_code}' "${BASE}hello?name=Cell")
  test "$status" = 401
  CELL_ACCESS_SECRET=$(jq -er '.access_secret | strings | select(length > 0)' "$RECEIPTS/deploy.json")
  test -n "$CELL_ACCESS_SECRET"
  export CELL_ACCESS_SECRET
  cell invoke --url "$BASE" /hello -q name=Cell --expect-status 200 --json > "$RECEIPTS/http.json"
  cell invoke --url "$BASE" --mcp hello --args '{"query":{"name":"Cell"}}' --expect-status 200 --json > "$RECEIPTS/mcp.json"
  jq -es 'length == 1 and (.[0] | .ok == true and .business_status == 200 and
    .body.greeting == "hello" and .body.name == "Cell")' "$RECEIPTS/http.json"
  jq -es 'length == 1 and (.[0] | .ok == true and .business_status == 200 and
    .mcp.result.isError == false and
    (.mcp.result.structuredContent.body | .greeting == "hello" and .name == "Cell"))' "$RECEIPTS/mcp.json"
)
```

On Windows, use a private directory and `ConvertFrom-Json`. Check `$LASTEXITCODE` immediately after each CLI call and throw on any mismatched field. Check HTTP 401 with `curl.exe` before loading the credential. Clear `Env:CELL_ACCESS_SECRET` in `finally`. In either shell, `cell logout` revokes the management session. A Cell access secret has a separate lifecycle.

### Install the development skill for a coding agent

Run `npx skills add https://cell.cool`. The installer reads the [discovery index](https://cell.cool/.well-known/agent-skills/index.json) and fetches an archive with `SKILL.md` at its root. For manual installation or upload to Claude, use the [downloadable package](https://cell.cool/downloads/cell-skill.zip), which includes `cell/SKILL.md`. For a local installation, extract the entire package into your agent's skills directory to preserve relative paths such as `cell/references/`.
