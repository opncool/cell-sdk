# Cell developer handbook

A Cell is a service you can deploy on its own. Write an HTTP handler in Rust and compile it to WebAssembly. Your app can call it over HTTP, and AI agents can use the same handler through MCP tools built from your OpenAPI description. Handlers are stateless. To keep data between requests, use [key-value storage, tables, documents, or files](#managed-resources).

This guide targets the [Cell development kit](https://github.com/opncool/cell-sdk) `v0.21.0`. Use the matching CLI, SDK and skill. For a source checkout, use a matching local binary and [local SDK path](#standalone-project). For a published kit, verify the archive before installation.

| Task | Start here |
| --- | --- |
| Build without an account | [Local walkthrough](#first-cell), [development commands](#commands), [machine output](#cli-json) |
| Describe or call a service | [HTTP, OpenAPI and business MCP](#self-description) |
| Add sign-in and team data | [Application identity](#application-identity), [Workspace receipts](#workspace-receipts), [resource scopes](#user-storage) |
| Query your own PostgreSQL database | [Local setup, binding and recovery](#external-postgres) |
| Choose and test storage | [Checkout](#resources-live), [data models](#resource-selection), [transactions](#orders), [pagination](#pagination) |
| Manage a deployment | [Cloud](#cloud), [management API and MCP](#management-api), [verify a write](#operation-receipts) |
| Diagnose an unexpected result | [Verification and troubleshooting](#troubleshooting) |

<a id="first-cell"></a>

## Build your first Cell

Examples · [Build a new service or guide a coding agent](../examples/hello/README.md#ex-dev-01)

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

**Check your kit.** Compare `cell --version` with the kit's `VERSION` file. For a published version, download the matching archive from [Releases](https://github.com/opncool/cell-sdk/releases) and verify it against `SHA256SUMS`. The installer below selects the latest published version. If working from source, [test the examples](#examples) and [initialize with `--sdk-path`](#standalone-project). Do not substitute another release for a missing candidate.

**Keep cloud changes separate.** The local walkthrough needs no cloud session. Use a trusted terminal for credentials, deployment receipts and authorization links. Read [the cloud walkthrough](#first-cloud) only when deploying to an authorized target.

**Install a published CLI.** On Apple Silicon, x64 Linux, or WSL2 x64, start here once you have [Git, system build tools, and rustup](#platforms). The commands below select the latest release for a new project. For an existing project, use the version matching its SDK.

```sh
curl -fsSL https://cell.cool/install.sh | sh -s -- --version latest
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
```

Repeat the `export PATH` line in each new terminal. Adjust the paths if the installer reports a different location.

**Native Windows x64.** Install [MSVC and rustup](#platforms). To install a published CLI, run these commands in PowerShell. Reopen your terminal if prompted.

```powershell
$env:CELL_VERSION = 'latest'
irm https://cell.cool/install.ps1 | iex
```

### Run, call, and package the service locally

For a published SDK, run these commands in a writable directory. For a source checkout, use [`--sdk-path`](#standalone-project) with `cell init`. The command creates `my-cell` with a matching SDK dependency, a pinned toolchain, a Rust handler, an OpenAPI description, and a skill for callers.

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

Keep `my-cell.tar.gz` and `my-cell.pack.json` together. The receipt contains the Wasm and description digests. You now have a working local Cell. Next, [deploy the greeting service](#first-cloud), [try local storage](#resources-live), or [add user sign-in](#application-identity).

#### Add your own endpoint

When you change `src/lib.rs` and its tests, update the [OpenAPI description and skill](#self-description) as well. Run both HTTP and MCP calls with representative inputs before packaging. For a JSON POST, send the object directly over HTTP and wrap it in `body` for MCP. These commands use the [kit's `examples/hello` project](#examples), which includes an `/echo` endpoint.

| Interface | Run after starting `cell dev` in `examples/hello` |
| --- | --- |
| HTTP | `cell invoke /echo --body-json '{"message":"hello"}' --expect-status 200 --json` |
| MCP | `cell invoke --mcp hello_echo_post --args '{"body":{"message":"hello"}}' --expect-status 200 --json` |

MCP can reject arguments that violate the tool's `inputSchema` before your handler runs. In that case, the outer `status` may be 200 while `mcp.result.isError` is `true` and `business_status` is `null`. Use `--expect-status 400` only when the handler itself returns 400. See [status checks](#invoke-checks).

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

**Publish the first private release.** This step activates the new service. The server requires an unused name by default. Another developer claiming the name first causes a conflict. An existing or previously reserved Cell requires a [reviewed update](#deploy). Keep the package from the local walkthrough and run the following block only after approving this exact target. On an error use [recovery](#operation-receipts).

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

**Verify the live release and private access.** Continue only after a successful deployment. This block compares the package, receipt and live state, then requires an anonymous HTTP 401 before loading the credential. Public tool discovery alone cannot establish private access. A missing credential on replay requires [recovery](#operation-receipts). Keep the destination pinned to the approved origin.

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

<a id="platforms"></a>

## Supported platforms and tools

Developers and coding agents use the same projects, SDK, and tests. Check your OS, CPU architecture, and installed tools before choosing a setup path. Verify the setup with a build and a real HTTP call.
If a step requires manual installation, a restart, or approval, explain why and how to check that it worked.

| Platform | CLI wrapper and release target | Host build tools |
| --- | --- | --- |
| macOS on Apple Silicon | `bin/cell`, `darwin-aarch64` | [Xcode Command Line Tools](https://developer.apple.com/xcode/resources/) |
| Linux x64 | `bin/cell`, `linux-x86_64` | Your distribution's C/C++ compiler and linker |
| Native Windows x64 | `bin/cell.ps1`, `windows-x86_64` | Rust MSVC toolchain, [Microsoft C++ Build Tools](https://learn.microsoft.com/windows/dev-environment/rust/setup) with the Desktop development with C++ workload and Windows SDK |
| Windows with WSL2 x64 | `bin/cell` inside WSL2, `linux-x86_64` | Linux Rust toolchain and your distribution's build tools |

Choose a binary for your architecture. Check the release notes for platform test coverage and `SHA256SUMS` for the exact list of available archives.

### Prerequisites

- [Git](https://git-scm.com/downloads) fetches the kit and the SDK dependency. On Linux, install build tools and shell utilities through your distribution's package manager.
- [rustup, Rust, and Cargo](https://www.rust-lang.org/tools/install) use `rust-toolchain.toml` to select Rust `1.100.0` and `wasm32-wasip2`. Host-side macros and tests need the build tools listed above.
- On macOS, Linux, and WSL2, the wrapper uses a POSIX shell, `curl`, `tar`, and either `shasum` or `sha256sum`. Install Make for `make setup`.
- On native Windows, use Windows PowerShell 5.1 or PowerShell 7 with the system .NET libraries. Make and Bash are optional. Use `curl.exe` for HTTP requests in the terminal.
- The initial downloads require access to GitHub and GitHub Releases, Rust distribution servers, and the Cargo registry. To work offline, have the matching CLI, toolchain, and dependencies cached locally.

To verify the kit from source with `make verify`, use a POSIX shell, Python 3 and Node.js with the built-in test runner. You can run `cell init`, `dev`, `invoke`, and `pack` without them once the CLI and Rust toolchain are installed. Pass upstream API credentials through [environment variables and secrets](#environment) and [read them by key](#config-by-key) in the handler.

### Native Windows with PowerShell

Install the [Windows MSVC toolchain for Rust](https://www.rust-lang.org/tools/install) and the C++ tools and Windows SDK listed above. With a published Windows archive listed in `SHA256SUMS` or a matching `$env:CELL_BIN`, run these commands from the kit's root directory.

```powershell
rustup component add rustfmt clippy
rustup target add wasm32-wasip2
.\bin\cell.ps1 --ensure
.\bin\cell.ps1 dev --manifest-dir examples/hello
```

The PowerShell wrapper verifies the ZIP's SHA-256 digest, executable identity, and version. It caches the executable and license notices by digest and preserves command arguments, output, and exit codes.
Both wrappers accept `CELL_BIN`, `CELL_VERSION`, `CELL_CACHE_DIR`, and `CELL_DOWNLOAD_BASE_URL`.
To use an existing `cell.exe`, set `$env:CELL_BIN` to its path and check that its version matches. If no matching artifact exists, the wrapper reports an error.

If the current PowerShell execution policy blocks the wrapper, review the script first. Where permitted, you can set a policy for this process only.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\bin\cell.ps1 dev --manifest-dir examples/hello
```

This leaves machine and user policies unchanged. Follow your organization's rules for any enforced policies.
In PowerShell, set environment variables with `$env:NAME = 'value'` and use `& 'path'` for executable paths that contain spaces.

### Windows WSL2

Install a Linux distribution using [Microsoft's WSL instructions](https://learn.microsoft.com/windows/wsl/install).
From PowerShell, check for version 2 with `wsl --list --verbose`, then run `wsl` to start a Linux shell.
Install the Linux Rust toolchain inside WSL2 and clone the kit under your Linux home directory using the [example commands](#examples).
Keep the project files, Cargo dependencies, build tools, and CLI in the same environment. Run Linux programs inside WSL2 and Windows programs in native PowerShell.
Once `cell dev` starts in WSL2, try `http://localhost:<port>` from Windows using the port printed by the CLI. Check forwarding on your system and verify that a protected endpoint returns `401` without credentials.

### Verify the setup

Build `hello`, call the local URL printed by the CLI, then edit the handler and check that the response changes.
Check that you can diagnose a configuration error and resume after fixing it. Run `pack` and verify that the archive contains matching code, project settings, and `_cell/` files. Stop the session with Ctrl-C and check that its temporary files are gone.
Record which steps you verified on each platform.

<a id="examples"></a>

## Run the examples

Choose an outcome in the [example index](../examples/README.md). Every recipe shows what to change, how to check the result and where to recover. Start from a fresh kit for stateful exercises. Use the supplied loopback fixtures for offline network tests.

| Area | Complete application sources |
| --- | --- |
| Requests and bindings | [hello](../examples/hello/src/lib.rs), [portable](../examples/portable/src/lib.rs), [wit-counter](../examples/wit-counter/src/lib.rs) |
| Outbound requests and partial results | [fanout](../examples/fanout/src/lib.rs), [city-guide](../examples/city-guide/src/lib.rs) |
| Event streams | [sse-usage](../examples/sse-usage/src/lib.rs) and its [observer](../examples/sse-usage/observer/src/lib.rs), [sse-transform](../examples/sse-transform/src/lib.rs) and its [transformer](../examples/sse-transform/transform/src/lib.rs) |
| Configuration and data | [checkout](../examples/checkout/src/lib.rs), [upload client](../examples/checkout/upload.py) |
| Application-owned PostgreSQL | [pg-shop](../examples/postgres/src/lib.rs) |
| Sign-in and teams | [folio](../examples/folio/src/lib.rs), [reader client](../examples/folio/client.mjs), [team-docs](../examples/team-docs/src/lib.rs), [team client](../examples/team-docs/client.mjs) |
| Authorized management | [Cloud tasks](../examples/cloud/README.md), [release comparison](../examples/cloud/active.py), [MCP request](../examples/cloud/list-spaces.json) |

With [Git, rustup and build tools](#platforms), clone the repository and run the SDK and `hello` tests. The example depends on `crates/cell-sdk` in your checkout. These tests work before any CLI or Git tag is published.

```sh
git clone https://github.com/opncool/cell-sdk.git
cd cell-sdk
cargo test -p cell-sdk
cargo test --manifest-path examples/hello/Cargo.toml
```

The next steps run the service with the CLI. The wrappers require a [published archive](https://github.com/opncool/cell-sdk/releases) listed in `SHA256SUMS` for your platform or `CELL_BIN` set to the absolute path of a local executable matching `VERSION`. On macOS, Linux, or WSL2, run these commands from the kit's root directory.

```sh
make setup
./bin/cell dev --manifest-dir examples/hello
```

The CLI builds the example, starts it on an available loopback port, and prints the URL and a ready-to-run curl command. The default Space is `local`. The Cell name comes from project settings or the Cargo package name.

`hello` requires authentication by default. Copy the printed `curl --config '…/curl.conf' 'http://…/local/hello/'` command. To try other routes, change the URL's path to `/local/hello/hello` or `/local/hello/echo`. The CLI writes the local test secret to a private curl config so it stays out of the terminal. Requests without credentials return `401`.

The CLI watches source files, Cargo settings, `cell.json`, `.env`, and the `_cell/` directory. It reloads the handler and its descriptions together. If a rebuild fails, it keeps serving the last working version and its descriptions until you fix the error. A configuration or build error on first startup stops the command. Press Ctrl-C to stop the session and clean up its temporary files.

For automation, read events from `cell dev --json` one line at a time and wait for `ready` before calling the service. You can also [wait for the local session and assert the handler's status](#invoke-checks) in one command.

The kit's `examples/hello` and the project generated by `cell init` have different interfaces. In `examples/hello`, `GET /hello` maps to `hello_message` and returns `"message":"hello from cell"`. Check each project's OpenAPI file or run `cell invoke --mcp-list` for the actual tool names.

| Project | What to try | Requests |
| --- | --- | --- |
| `examples/hello` | Async routes, request context, and non-sensitive environment settings | `/hello`, `/echo`, `/status/418` |
| `examples/fanout` | Concurrent outbound HTTP and [streaming downloads](#stream-response) | `POST /fanout` with `{"urls":["https://example.com"]}` or `GET /download?url=...` |
| `examples/checkout` | [Configuration, KV, inventory, and order transactions](#resources-live) | `POST /views`, `POST /inventory`, `POST /stream` |
| `examples/folio` | [Private bookshelves](#user-storage) and [hosted sign-in](#application-identity) | `/shelf`, `/note`, `/progress`, `/family` |
| `examples/city-guide` | Combining public API results and handling upstream failures | `/search?city=Tokyo&sort=distance_asc&limit=5` |

Change `--manifest-dir` to switch projects. Use the [local providers](../examples/city-guide/providers.py) for predictable results. If you choose public providers, review their terms, cost and connectivity first.

<a id="standalone-project"></a>

## Create a standalone project

Run `cell init` from any writable directory. It generates `Cargo.toml`, `rust-toolchain.toml`, `cell.json`, `src/lib.rs` with unit tests, `_cell/openapi.json`, `_cell/SKILL.md`, and `.gitignore`. It runs without a model and protects conflicting files by default.

```sh
export CELL_REPO="/path/to/cell-sdk"
"$CELL_REPO/bin/cell" init my-cell --sdk-path "$CELL_REPO/crates/cell-sdk"
cd my-cell
cargo test
"$CELL_REPO/bin/cell" dev
```

The `--sdk-path` option points Cargo at the checked-out SDK. Once a matching Git tag is published, omit this option to use the tagged dependency. If you already have a matching `cell` on your `PATH`, you can use it directly.

The wrapper reads `VERSION` and `SHA256SUMS` to download and verify the archive for your platform, including licenses and third-party notices. Set `CELL_BIN` to use an existing executable of the same version, or `CELL_CACHE_DIR` to choose a cache directory. If downloading or verification fails, the wrapper stops before running the program.

In PowerShell, start in the kit's root directory.

```powershell
$env:CELL_REPO = (Get-Location).Path
$Cell = Join-Path $env:CELL_REPO 'bin/cell.ps1'
& $Cell init ..\my-cell --sdk-path (Join-Path $env:CELL_REPO 'crates/cell-sdk')
Set-Location ..\my-cell
cargo test
& $Cell dev
```

To create or adjust a project manually, use this `Cargo.toml` for a project next to the cloned `cell-sdk` directory. Adjust the relative path if your checkout is elsewhere.

```toml
[package]
name = "my-cell"
version = "0.1.0"
edition = "2024"

[lib]
crate-type = ["cdylib"]

[dependencies]
cell-sdk = { path = "../cell-sdk/crates/cell-sdk" }
serde = { version = "1", features = ["derive"] }
serde_json = "1"

[dev-dependencies]
futures = "0.3"

[profile.release]
opt-level = "z"
lto = true
codegen-units = 1
panic = "abort"
strip = true
```

Add `rust-toolchain.toml` to your project.

```toml
[toolchain]
channel = "1.100.0"
targets = ["wasm32-wasip2"]
```

Implement your handler in `src/lib.rs`.

```rust
use cell_sdk::{Request, Response};

async fn handle(req: Request) -> Response {
    match req.path() {
        "/" | "/hello" => {
            let greeting = std::env::var("GREETING")
                .unwrap_or_else(|_| "hello".to_owned());
            Response::json(200, &serde_json::json!({ "greeting": greeting }))
        }
        _ => Response::json(404, &serde_json::json!({ "error": "not found" })),
    }
}

cell_sdk::export!(handle);
```

Create `cell.json` next to `Cargo.toml`.

```json
{
  "env": {
    "GREETING": "hello"
  }
}
```

Start the local development session.

```sh
"$CELL_REPO/bin/cell" dev
```

The CLI handles compilation and local authentication. In another terminal, set `CELL_REPO` and run `"$CELL_REPO/bin/cell" invoke /hello` from the project directory, or use the printed curl command. You should see the configured greeting.

You can debug the handler before writing its descriptions. Before shipping, have your coding agent prepare and check the OpenAPI file and skill as described below. Commit them with your source code.

<a id="self-description"></a>

## Describe a Cell for callers

Examples · [Verify a caller skill and its discovery digest](../examples/hello/README.md#ex-dev-04)

Each Cell ships its own interface description. Your code stays in an ordinary HTTP handler. The runtime handles discovery and MCP, so you don't need a routing DSL or a separate MCP service. Have your coding agent maintain these files alongside the handler.

```text
_cell/
  openapi.json
  SKILL.md
  references/                   # Optional supporting files
  scripts/                      # Optional scripts
```

Commit and ship the entire `_cell/` directory. It is the only source for the Cell's descriptions. Builds, packaging, and the runtime ignore the older `api/` and `skills/<skill-name>/` layouts for this purpose. Treat everything under `_cell/` as public and keep secrets out of it.

The skill entry point is `_cell/SKILL.md`. Its Markdown front matter must include `name` and `description`. The `name` identifies the skill independently of the directory name. Show callers what the service does, how to prepare inputs, how to call it, and how to interpret results. Use safe example data. The kit's separate `skills/cell/` skill helps developers build and deploy Cells.

The runtime creates a deterministic ZIP from `_cell/` and keeps relative paths and script execute permissions intact. The discovery index lists the skill name, description, relative archive URL, and SHA-256 digest. Install the skill with `npx skills add <cell-base>` or `npx skills add <cell-base>/_cell/skill.zip`.

### URLs and access

Append these paths to the Cell's base URL, including its `/{space}/{cell}` prefix where applicable.

| Path | Contents |
| --- | --- |
| `/_cell/SKILL.md` | The caller skill from `_cell/SKILL.md` |
| `/_cell/openapi.json` | The API description from `_cell/openapi.json` |
| `/_cell/skill.zip` | Generated archive with `SKILL.md`, `openapi.json`, and supporting files at its root |
| `/_cell/mcp` | MCP Streamable HTTP endpoint provided by the runtime |
| `/_cell/<relative-path>` | Any other public file under `_cell/`, such as `_cell/references/usage.md` |
| `/.well-known/agent-skills/index.json` | Generated Agent Skills Discovery v0.2.0 index with a link to `../../_cell/skill.zip` and its SHA-256 digest |

Use relative links within the skill so they work both online and in the extracted archive. Callers supply the target base URL. Keep ports, deployment domains, and URLs for other environments out of the description.

`SKILL.md` and `openapi.json` must each pass format checks. Leave `_cell/mcp` and `_cell/skill.zip` to the runtime. Static files with those names are invalid. The platform reserves `/_cell` and `/.well-known/agent-skills` and all paths beneath them. Unknown paths and unsupported methods in these subtrees never reach the handler. Other `/.well-known/` paths remain available to your application.

By default, descriptions, skill downloads, discovery, MCP initialization, and tool listings are public even on private Cells. These requests run without a Wasm instance or application secrets.

Every `tools/call` uses the same identity scope, authentication, resource limits, and execution rules as the corresponding HTTP request. Public Cells accept anonymous calls. For a private Cell, supply `X-Cell-Access-Secret` in the MCP HTTP request headers on every call. Keep credentials out of tool arguments, descriptions, and examples.

To hide the descriptions and disable MCP access, set `self_description.hidden` in `cell.json`.

```json
{
  "self_description": {
    "hidden": true
  }
}
```

The default is `false`. When set to `true`, all new requests to the two reserved subtrees return 404, including MCP requests with valid credentials. Your HTTP endpoints keep their original access rules. The descriptions still belong in source control and in the package.

### How OpenAPI operations map to MCP tools

Write `_cell/openapi.json` as OpenAPI 3.1.2 JSON. Set `"servers": [{"url":".."}]` at the top level so clients resolve the service root relative to `/_cell/openapi.json`. Validation rejects a missing `servers` entry because clients could otherwise use the domain root. The adapter reports unsupported server URLs and operation-level overrides that cannot resolve to this Cell. Use JSON Pointers within the same file (`#/...`). Validation and runtime resolution never fetch external references.

Give each operation a nonempty `operationId` unique within the Cell. It becomes the MCP tool name by default. Set `"x-cell-mcp": false` on an individual OpenAPI operation to keep it HTTP-only. Use a JSON boolean. The operation stays documented and routable over HTTP. The runtime omits it from discovery and rejects direct tool calls or calls through an overlapping parameterized route. Keep binary transfers, signed URLs and credential delivery out of tool results. Enforce authorization inside the HTTP handler as well.

Document accepted parameters, defaults, empty values, enums, units, normalization, responses, and errors. Describe dynamic behavior explicitly. For instance, if the handler accepts `limit=51` and lowers it to 50, setting `maximum: 50` would incorrectly reject a valid input.

The adapter derives the tool definition and request mapping from the same OpenAPI file. It groups arguments by source to avoid collisions.

| Tool argument | HTTP input |
| --- | --- |
| `path` | Object containing path parameters |
| `query` | Object containing query parameters |
| `headers` | Object containing application request headers |
| `body` | Request body, preserving JSON value types or using a string for text |
| `contentType` | Media type when several are available. JSON takes precedence by default. Set `text/plain` explicitly for text. |

For `POST /search` with a JSON body of `{"city":"Tokyo"}`, pass `{"body":{"city":"Tokyo"}}` as the tool arguments. For `GET /search?city=Tokyo`, pass `{"query":{"city":"Tokyo"}}`. Arguments cannot declare or override platform credentials or trusted context.

The initial mapping supports path, query, and header parameters plus JSON and text request bodies. It preserves the meaning of each HTTP parameter. The `structuredContent` result contains the application response `status`, `headers` (each name maps to an array of values), and `body`. JSON retains its value types. Text is a string and binary data uses `{"encoding":"base64","data":"..."}`.

`tools/list` names each unmappable operation in `unsupported`, with `operationId`, `method`, `path`, and `reason`. Other tools remain usable. An invalid OpenAPI document produces an explicit error.

<a id="mcp-transport"></a>

### MCP protocol and clients

Examples · [Compare HTTP and MCP and distinguish business errors](../examples/hello/README.md#ex-dev-03)

The endpoint uses [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). Each request is a separate POST with a JSON response. There is no MCP session across requests. Cell supports [protocol version `2026-07-28`](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) and the `2025-11-25` initialization flow.

For `2026-07-28`, call `server/discover` to read the server's version, capabilities, and identity without initialization.

- Include `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` in `params._meta` on every request. Optional `io.modelcontextprotocol/clientInfo` must include `name` and `version` if present.
- Set `MCP-Protocol-Version` and `Mcp-Method` to match the version and method in the body.
- For `tools/call`, set `Mcp-Name` to `params.name`. For `resources/read`, use `params.uri`. If the name or URI contains non-ASCII characters, leading or trailing whitespace, or the Base64 sentinel, encode the header value as `=?base64?<UTF-8 Base64>?=`.
- When a tool schema uses `x-mcp-header`, mirror the corresponding inputs in `Mcp-Param-*` headers and check them against the request body.

For example, use the following headers and JSON body for public discovery.

```http
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: server/discover
```

```json
{
  "jsonrpc": "2.0",
  "id": "discover-1",
  "method": "server/discover",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}
```

For `2025-11-25`, send `initialize` with `protocolVersion`, `capabilities`, and `clientInfo`. Once you receive the negotiated version, send the initialized notification. Include `MCP-Protocol-Version: 2025-11-25` on subsequent requests and supply credentials on each protected tool call.

Use a string or integer request ID. A null ID is invalid. Under the current protocol, missing or mismatched required headers return HTTP 400 with `-32020`. An unsupported version returns HTTP 400 with `-32022` and the supported and requested versions. An unimplemented method returns HTTP 404 with `-32601`. Check both MCP protocol errors and tool results marked `isError` when diagnosing invalid inputs or application failures.

### Keep code and descriptions in sync

When an endpoint is added, changed, or removed, update its description and check it against the handler. Source code, types, tests, and real calls can all help. Keep tests with side effects within the authorized environment and scope. Builds, `pack`, and runtime requests require no model or model credentials.

`dev` lets you debug handlers with missing or invalid OpenAPI or skill files. The affected discovery features return 503. `pack` requires complete resources and checks JSON, skill format, references, and operation IDs. On failure, it identifies the affected file or location. A valid OpenAPI operation may still be unsupported by MCP. Check actual HTTP behavior and each supported MCP mapping against the description.

The runtime switches code, configuration, and descriptions together. Editing the descriptions alone triggers a reload. If a rebuild fails, the previous code and its saved descriptions stay active. Rollback restores the entire selected version. If an active resource is missing, corrupt, or unusable, the endpoint returns 503. It never substitutes an earlier description, reads unactivated working files, or forwards the request to the application handler.

<a id="project-config"></a>

## Project configuration

Examples · [Check the configuration schema and package contents](../examples/hello/README.md#ex-dev-06)

Configure a project in `cell.json` next to `Cargo.toml`. This file is optional. An empty object `{}` selects all defaults. Check `schema/cell.schema.json` in the kit or run `cell schema` for the full JSON Schema.

Read managed [Variables and Secrets](#config-by-key) by key. You can use them without repeating their names in the project. Use `env` for non-sensitive defaults and validate required inputs in the handler.

| Field | Behavior and defaults |
| --- | --- |
| `name` | Cell name. Defaults to the Cargo package name. |
| `auth` | Defaults to `private`. Set `public` to allow anonymous calls. |
| `cors` | Defaults to `false`. Set `true` or provide an object listing allowed origins, methods, and headers. |
| `env` | Non-sensitive environment variables and their string defaults. |
| `limits` | Optional request resource limits. |
| `shared_safe` | Boolean. Defaults to `false`. Set to `true` for a stateless P3 handler that safely serves concurrent requests in one instance. |
| `self_description` | Defaults to `{"hidden":false}`. Set `hidden` to `true` to return 404 on the reserved description paths. |
| `$schema` | Optional schema reference for editors. |

Local Cell and Space names use 1 to 128 characters from `[A-Za-z0-9._-]`. The names `.` and `..` are invalid. Validation rejects unknown fields and invalid variable names. Errors identify the field while keeping secret values private.

This example configures a public Cell with CORS and an upstream service.

```json
{
  "name": "my-cell",
  "auth": "public",
  "cors": {
    "allow_origins": ["https://example.com"],
    "allow_methods": ["GET", "POST"],
    "allow_headers": ["content-type"],
    "max_age_secs": 600
  },
  "env": {
    "GREETING": "hello",
    "UPSTREAM_BASE_URL": "https://api.example.com"
  }
}
```

Use the console or CLI to set the upstream credential separately. `pack` includes the project defaults, so keep them public. The example domain and variables above are placeholders. The greeting service works without them.

<a id="environment"></a>

### Environment variables and secrets

Inside a request, read the instance's environment with `cell_sdk::config::get`, `cell_sdk::config::require`, or `std::env::var`. `cell dev` selects inputs for the project and keeps the rest of the host environment private.

- For local development, the CLI resolves each `env` key from the process environment, the project’s `.env` file, then its string default. An explicit `cell dev --env-file .env` also imports business keys outside `env`. Use a dedicated file containing only values intended for the application.
- Use [`cell resource config apply`](#resources-live) locally or the console and CLI for a hosted Space. Configure each environment separately. A request sees one complete snapshot. A Cell override takes precedence over the shared Space value, followed by the project value and the fallback supplied to `get`. An empty string overrides inherited values. Delete an entry to restore inheritance.
- Variable names must match `[A-Za-z_][A-Za-z0-9_]*`. Reserve `CELL_` for platform use. Local input filtering also excludes platform service credentials. The host supplies the non-sensitive `CELL_SPACE` name. Only the host checks Cell and Space access credentials. Neither `CELL_SECRET` nor `CELL_SPACE_SECRET` is available through the SDK or environment. Configure a separate business credential for upstream services.

`cell dev` adds `/.env` and `/.cell/` to the project's `.gitignore`. Keep `.env`, service credentials, and private curl configuration out of source control. Keep secrets out of packages, error responses, and logs. The CLI manages local invocation credentials separately.

### Execution modes and limits

| Setting | Local default | Meaning |
| --- | --- | --- |
| `limits.max_concurrency` | `64` | Maximum concurrent requests per Cell |
| `limits.cpu_ms` | `200` | Compute budget in milliseconds, excluding waits for outbound network calls |
| `limits.wall_ms` | `10000` | Elapsed milliseconds from admission through request body read, loading, execution and buffered response or stream admission |
| `limits.memory_mib` | `32` | Memory limit in MiB per instance |
| `limits.max_body_bytes` | `4194304` | Maximum bytes per incoming request body or buffered application response |
| `limits.max_stream_bytes` | Follows `max_body_bytes` | Maximum cumulative body bytes per [streamed HTTP response](#stream-response) |

Limits must be positive integers. For [hosted HTTP limits](#hosted-http-limits), check the Space Owner's plan. A service that accepts small requests and serves larger downloads can set a separate transfer budget. For example, this local configuration allows 4 MiB requests and buffered responses, and 32 MiB downloads. The handler has 30 seconds to prepare the response. A [forwarded HTTP body](#stream-response) has its own time limit.

```json
{
  "limits": {
    "max_body_bytes": 4194304,
    "max_stream_bytes": 33554432,
    "wall_ms": 30000
  }
}
```

For batch processing, measure the serialized request including escaping and encoding. Parsing, transformation and serialization consume memory and compute independently of the byte limits.

<a id="shared-safe"></a>

### Safe instance sharing

Examples · [Keep concurrent calls isolated in shared execution](../examples/fanout/README.md#ex-net-04)

`cell init` generates a stateless asynchronous WASI 0.3 (P3) handler and sets `shared_safe` to `true`.

```json
{
  "name": "city-guide",
  "auth": "public",
  "shared_safe": true
}
```

Every Cell starts with a fresh instance per request (`ephemeral`). With this declaration the runtime may reuse a P3 instance across concurrent requests (`shared`) during slow outbound HTTP or high concurrency. The same rules apply to anonymous, access-secret and signed-in calls. The server manages pool limits, drains instances as load drops, releases idle instances and temporarily disables sharing after repeated faults.

When modifying an existing Cell with a missing or false declaration, review it and refactor it for safe sharing. Move request data, user identity, credentials and stream handles out of globals, including `static`, `OnceLock`, `Mutex` and thread-local storage. Keep them local to the handler. Migrate synchronous P2 handlers to async P3 where possible. Avoid holding global locks across `.await` and waiting on futures that never make progress.

Test overlapping calls with distinct users and Workspaces. Verify that each response and write belongs to the intended caller, then set `shared_safe` to `true`. If P2 is required or mutable request state cannot be isolated, leave the field false or absent and explain why in the project. P2 always uses fresh instances. The host isolates its own identity and resource handles. Your declaration covers the code inside the component.

Child tasks can continue after a client disconnects or receives a response. The concurrency slot stays occupied until the group finishes or the instance is destroyed. Check whether external writes are idempotent before retrying.

<a id="hosted-http-limits"></a>

### Hosted HTTP limits

Examples · [Check transfer budgets and usage](../examples/fanout/README.md#ex-net-05)

The Space Owner's plan applies even when an Editor deploys the Cell. The following allowances apply where the hosting environment has enabled metering and higher limits. Check `clamped_overrides` in the deployment result for any reductions.

| Limit | Free | Pro |
| --- | ---: | ---: |
| CPU budget per invocation | 200 ms | 500 ms |
| Execution time including stream admission | 10 s | 30 s |
| Memory per instance | 32 MiB | 64 MiB |
| Concurrent invocations per Cell per replica | 16 | 64 |
| Concurrent upstream requests per invocation | 16 | 64 |
| Default request or buffered response size | 4 MiB | 8 MiB |
| Maximum declared `limits.max_body_bytes` | 4 MiB | 16 MiB |
| Maximum declared `limits.max_stream_bytes` | 32 MiB | 320 MiB |
| Maximum single file | 4 MiB | 16 MiB |
| Live file storage per Owner account | 256 MiB | 10 GiB |
| Live files per Owner account | 1,000 | 50,000 |
| Monthly file upload bytes per Owner account | 1 GiB | 20 GiB |
| Monthly file upload attempts per Owner account | 1,000 | 10,000 |
| Monthly egress per Owner account | 1 GiB | 50 GiB |
| Concurrent large transfers per Owner account | 1 | 4 |
| Compute units per UTC minute per Owner account | 768,000,000,000 | 7,680,000,000,000 |

In `cell.json`, specify sizes in bytes. If you omit `limits.max_stream_bytes`, each streamed response inherits the effective `limits.max_body_bytes`. For example, a Pro Cell with `max_body_bytes` set to `16777216` and no stream limit can return up to 16 MiB per stream. Set `max_stream_bytes` explicitly for larger downloads.

All Spaces owned by the same account share the monthly egress allowance, large transfer slots and per-minute CPU budget. An Editor deploying to your Space uses your plan. Check `clamped_overrides` after deployment. To raise the limit on an existing Cell, update its declared limits, repack the project and deploy the new artifact.

An invocation uses one large transfer slot if either its response body or the combined request bodies it sends upstream exceed the plan's default buffered size. For a streamed response, Cell checks `Content-Length` when known and the effective stream limit otherwise. On Pro, an 8 MiB stream of known length uses no slot by itself. An unknown-length stream with a 16 MiB limit uses one.

Cell counts application response bodies, request bodies your Cell sends upstream and management downloads of Files and capacity KV. A preview uses the same egress allowance as a download. A management download reserves the exact size from the same read and uses no invocation or guest CPU allowance. Bytes already transferred count even if the request fails or the caller disconnects. Each request counts toward the UTC calendar month in which Cell admitted it. Cell reserves capacity before transfer and releases unused bytes when it settles the request. If the runtime loses contact before reporting the result, the reservation counts in full.

Cell adds the compute units used by an invocation to the CPU budget counter for the UTC minute in which it settles. Once the counter reaches the budget, Cell rejects new invocations for that Owner until the next UTC minute. Each invocation still has its own `limits.cpu_ms` budget.

Run `cell me` to check the signed-in account's usage across the Spaces it owns. For exact values, use `cell me --json`.

- The `usage.egress_bytes` total for `usage.month_utc` already includes `usage.reserved_bytes`. Compare that total with `quotas.monthly_egress_bytes`. The monthly breakdown includes `response_bytes`, `outbound_bytes` and `requests`. Small requests share a prepaid allowance for up to two seconds. Their totals appear after the window closes and its last request finishes. A temporary outage can delay settlement.
- Compare `usage.file_storage_bytes` and `usage.file_count` with `quotas.max_file_storage_bytes` and `quotas.max_file_count`. Check `usage.file_upload_bytes` and `usage.file_uploads` against `quotas.monthly_file_upload_bytes` and `quotas.monthly_file_uploads`. Check `quotas.max_file_bytes` before starting an upload. It can be lower than the maximum in this table. A handler serving files must also declare a sufficient `limits.max_stream_bytes`.
- All regions and data scopes share the Owner's allowance. File totals reflect recent storage reports. Unused reservations can temporarily reduce available space while uploads finish or other Spaces return their allowance. Replacing a file counts its new size once toward live storage. Deleting a file frees space after reconciliation. A recoverable Space retains its files.
- An accepted direct upload counts its declared bytes once, even if canceled or never published. A stream counts its declared length or reserves up to the available single-file limit. Confirmed completion returns unused bytes. Interrupted transfers can consume the reservation. Upload counts and bytes reset at the start of each UTC calendar month. Deleting files does not refund uploads or egress.
- The monthly compute total covers invocations admitted that month. The CPU rate limit uses only the current minute's settlements.
- Compare `usage.active_large_transfers` with `quotas.max_large_transfers`. Transfers still active at the start of a new month keep their slots.

<a id="commands"></a>

## Development commands

Examples · [Call a private route and inspect request settings](../examples/hello/README.md#ex-dev-02)

Choose the commands you need. For a complete walkthrough, see [Build your first Cell](#first-cell).

```sh
# Choose one. The default is private. Public access allows anonymous local calls.
cell init my-cell
cell init my-cell --auth public

# Build and watch for changes from the root of the application crate.
cell dev

# Select a project from a different working directory.
cell dev --manifest-dir /path/to/my-cell

# Set the local route and loopback address.
cell dev --space local --cell my-cell --bind 127.0.0.1:8080

# Build once and run without watching for changes.
cell dev --no-watch

# Select a local environment file.
cell dev --env-file /path/to/local.env

# Allow outbound calls to a mock service on loopback.
cell dev --outbound-allow-cidr 127.0.0.1/32

# Call the local session over HTTP. The CLI handles authentication privately.
cell invoke /hello -q name=Cell
cell invoke /hello --json

# Send a POST request to the kit's examples/hello project.
cell invoke /echo --body-json '{"message":"hello"}'

# Supply an explicit base URL. Use CELL_ACCESS_SECRET or --secret-env for credentials.
cell invoke /hello --url http://127.0.0.1:18080/local/my-cell

# Discover and call tools through _cell/mcp.
cell invoke --mcp-discover
cell invoke --mcp-list
cell invoke --mcp hello --args '{"query":{"name":"Cell"}}'

# Build and package the project.
cell pack
cell pack --manifest-dir /path/to/my-cell --output /path/to/my-cell.tar.gz

# Print or save the project configuration schema.
cell schema
cell schema --output cell.schema.json
```

If `cell` is missing from `PATH`, use `"$CELL_REPO/bin/cell"`. `--manifest-dir` defaults to the working directory. Use `--cell` to override the name for one command. `dev` listens on loopback by default. Use `--bind` to choose a different address for a LAN preview.

The default `.env` is optional. An explicitly selected environment file must exist. Relative `--env-file` paths start at the project directory. Relative `--output` paths start at the directory where you ran the command.

Set `CELL_ACCESS_SECRET` for authenticated remote `invoke` calls.

`pack` writes `.cell/artifacts/<name>.tar.gz` under the project directory by default. It includes `cell.json`, `module.wasm`, and the full public `_cell/` directory. Keep business credentials in managed settings or a private development file. Packaging runs independently of the current `dev` session and uses existing descriptions without calling a model. A directory named after the skill's front matter is only used for a separate installable skill export.

<a id="invoke-checks"></a>

### Wait for a session and check the handler's status

Examples · [Reload a handler and recover from a bad edit](../examples/hello/README.md#ex-dev-05)

Check `cell invoke --help` for `--wait-ready-ms` and `--expect-status`. After an upgrade, restart `cell dev` with the new version to enable session liveness checks. From the kit root, run `cell dev --manifest-dir examples/hello --json`, then run the following command in a second terminal. The local session supplies the platform credentials. The `/status/401` handler deliberately returns 401.

```sh
cell invoke --manifest-dir examples/hello --wait-ready-ms 120000 --json \
  --mcp hello_status --args '{"path":{"code":"401"}}' --expect-status 401
```

By default, `invoke` and local `resource` commands wait up to 120 seconds for a starting session. They report a missing session immediately. A positive `--wait-ready-ms` also waits for a session to appear, which helps when both processes start together. Set it to `0` to check once. This wait is independent of `--timeout-ms` and never sends a test request or replays the actual call. Explicit `--url` calls and `resource --cloud` skip the local session.

On a first build failure, `dev --json` reports `build_failed` with `previous_generation_serving=false`. On a failed reload, the flag is `true`. If waiting fails, the calling command exits with a nonzero code. In `--json` mode, inspect `name` on stderr. Only parse stdout when a response arrives.

| Error | Meaning |
| --- | --- |
| `DEV_NOT_RUNNING` | No session is running. |
| `DEV_STARTING` | The session is still starting. |
| `DEV_START_FAILED` | Startup failed while waiting. |
| `DEV_READY_TIMEOUT` | The session failed to become ready in time. |
| `DEV_SESSION_STALE` | The session is stale. |

In `invoke --json`, `status` is the outer HTTP status, `business_status` is the handler's status or `null` if no valid handler response arrived, and `ok` records whether the command succeeded. In the example, `status` is 200, `business_status` is 401, and `mcp.is_error` is `true`. The expected status matches, so `ok` is `true` and the exit code is 0. A handler response of 200 would fail this assertion.

- By default, a non-2xx HTTP handler response still yields exit code 0. An MCP tool reporting `isError` yields a nonzero exit code. Use `--fail` to exit with a nonzero code on non-2xx handler responses over either protocol.
- `--expect-status` works with HTTP requests and MCP tool calls. Choose either `--expect-status` or `--fail`. Network failures, platform errors (`x-cell-error`), MCP protocol errors, and tool errors with no handler response always fail. Use `request_id` to correlate diagnostics.

<a id="cli-json"></a>

### Automate with `--json`

Check the process exit code, then parse the appropriate stream. A JSON document can span multiple lines. Keep stderr separate. A script should branch on `name` and fields in `data`. Diagnostic text can change.

| Command | stdout | stderr and exit |
| --- | --- | --- |
| Management and `resource` | A successful result is one JSON document. Some writes include `receipt`. | Exit 0 on success, 1 for an execution error. Read the final JSON error on stderr. |
| `invoke` | A completed call prints one result, including failed status assertions. Check `ok`, `business_status`, `cell_error` and the body. | Exit 1 on a failed assertion or transport/protocol failure. A failure before a response can leave stdout empty. |
| `replay-sse` | A [local callback summary](#sse-observer). Check observer `failure` even on exit 0. | Invalid inputs, incompatible modules and [transformation failures](#sse-transform) return an error. |
| `dev` | JSON Lines with lifecycle events and optional `sse_finished` observations. Wait for `ready` and check reload outcomes. | Build diagnostics can precede a final error. Stopping a healthy session normally returns 0. |
| `init`, `pack`, `schema` | The project receipt, artifact receipt or schema. `schema --output` writes to a file. | Build diagnostics can precede a final error. |
| `login`, `logout` | Account/session metadata or the local and remote logout results. | Login prints a private approval URL on stderr. Logout can clear local credentials but exit 1 when remote revocation is unconfirmed. |
| Invalid options with `--json` | Empty. | Exit 2 with `INVALID_ARGUMENTS`. Use `--help` or `--version` for human-readable output. |

A full JSON result can include an access secret, invitation link or private metadata. Redirect it to a private file in a trusted terminal, check that the command succeeded, then use `cell receipt FILE --json` to share only selected fields. This offline command reads one JSON document with a management receipt. It can print the phase, status, UUIDs, version numbers, access mode, activation flag and Wasm and description digests. It omits arbitrary request strings, URLs, source metadata, credentials, values and error text. It summarizes a file. Verify the live target separately.

A management error has `name`, `message`, `data`, `status` and `request_id`. The last two are null without an HTTP response. `request_id` is the value of the HTTP `x-request-id` header. The optional `receipt` links [a write to its operation](#operation-receipts). A local usage error and a server rejection are different from an uncertain write.

```json
{
  "name": "OPERATION_PENDING",
  "message": "Confirmation is pending.",
  "status": 503,
  "request_id": "example-attempt-2",
  "data": {"operation_id": "e20d6921-2c40-4974-b48b-5017dbfa1445", "phase": "pending"},
  "receipt": {
    "operation_id": "e20d6921-2c40-4974-b48b-5017dbfa1445",
    "phase": "pending", "request_id": "example-attempt-2", "status": 503
  }
}
```

Never print a full management success document to a shared log. First creation, deployment and explicit credential rotation can return a one-time credential. Keep those receipts private and report only the approved target, release and verification outcome.

<a id="application-identity"></a>

## Add user sign-in to a Cell

Examples · [Sign in from a web app and save a note](../examples/folio/README.md#ex-id-03) · [Use the Mini Program adapter](../examples/folio/README.md#ex-id-04) · [Link a provider and review sessions](../examples/folio/README.md#ex-id-06)

Version 0.21.0 includes the web and Mini Program SDK in `crates/cell-sdk/js/identity.mjs` and a bookshelf example in `examples/folio`. You can [test Folio with local accounts](#user-storage) and package it locally. Live sign-in requires a hosted environment with application identity, a bound Realm and a registered sign-in application. Replace `reader-demo` in the client examples with the name of your Space.

Folio uses public service access and checks the application session for reader data. Only deploy it if the owner has authorized public access and activation. First [check the account and Space, set `REGION` and `SPACE_ID` and prepare private receipt storage](#first-cloud). The following commands run from the kit root. If creation fails, stop and inspect the existing target before any deployment.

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

Examples · [Register an invited reader](../examples/folio/README.md#ex-id-05)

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

In Rust, `req.user()` returns `None` when signed out. Private endpoints should return 401. For signed-in readers, [User scope](#user-storage) binds private data to the Space, `user.realm_id` and `user.id` automatically. The field `user.application_id` identifies the sign-in instance. Check object-level permissions in your handler. The runtime keeps the raw session private. Responses to calls carrying an application session use `Cache-Control: private, no-store`. For 3xx responses the runtime strips `Location` to avoid forwarding session headers elsewhere. For navigation, return data and let the client make a separate request to an authorized target.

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

Examples · [Invite a member and verify ownership transfer](../examples/team-docs/README.md#ex-id-08)

A successful application Workspace write carries the server's `operation_id` and `phase: "done"`. The SDK checks the supplied ID, target Workspace, version and the fields specific to the action. A new Workspace starts at version 1, with an active owner, no transfer and the requested profile. A complete Workspace includes the owner UUID, role, timestamps and transfer state. The SDK checks the requested member, invitation or transfer ID on the corresponding changes. A write with `expected_version` must return that version plus one. An invitation also needs the one-time secret and invitation metadata. A deleted Workspace must have `status: "deleted"`. Application account closure confirms the account ID.

- HTTP 202, `pending` or `accepted` yields `OPERATION_PENDING`. A dropped connection, unreadable success, missing confirmation or mismatched result yields `OUTCOME_UNKNOWN`.
- Keep `error.operationId`, `error.workspaceId` and any `error.requestId`. Check the team, membership, transfer offer or invitation history in the same application. An accepted invitation can report `joined=false` for an existing member.
- Avoid automatic retries. Replaying the same authorized command requires the original operation UUID, payload, application and session. A repeated invitation cannot reveal the original secret. Check and revoke an unused invitation before reissuing it.
- The [platform operation lookup](#operation-receipts) is scoped to management writes. Application Workspace IDs, upload IDs and schema submission IDs have their own recovery paths.

| Action | Who and how |
| --- | --- |
| `list`, `get`, `members` | Members can list their teams and read the selected team and its members. Lists use zero-based indexes. Order Workspace lists by `name`, `created_at`, `updated_at` or `workspace_id`. For members use `account_id`, `role` or `joined_at`. Include a direction with each field, e.g. `name.asc`. |
| `create`, `update` | A signed-in user becomes the sole Owner on creation. The Owner edits the name and optional description (up to 1,024 UTF-8 bytes). Supply the current `version` as `expected_version` on update. |
| `invite`, `invite_history`, `revoke` | The Owner issues a one-use Editor or Viewer invitation, valid for 24 hours by default. Only creation returns the secret. History includes pending, used, expired and revoked invitations, recipient and timing when available. |
| `preview`, `accept` | A user in the same Realm reviews and accepts the invitation with its secret. |
| `change`, `remove`, `leave` | The Owner manages other members by `account_id`. Members can leave. |
| `transfer`, `cancel_transfer`, `accept_transfer` | The Owner selects a current member by `account_id`. The Owner can cancel, or the recipient can accept within 24 hours. Use `offer_id` from `transfer.id` for either action. All three require the current `version`. On acceptance the former Owner becomes an Editor. |
| `delete`, `close` | Require explicit confirmation with `confirm: true`. An Owner must transfer or delete each owned team before closing their account, including resolution of frozen teams with the Realm administrator. |

In Rust, read the verified `(id, role)` pair from `user.workspace`. Use [Workspace data scope](#workspace-storage) for documents, plans and quota lookups. Authorize every operation using the current role. Team Docs lets Viewers read and save their own reading position. Only Editors and Owners can replace the shared text. Your application sets quotas, enforces subscriptions and decides when to erase business data. Leaving or deleting a Workspace does not erase its documents automatically.

In **App identity → Workspaces**, a Realm administrator can inspect membership, invitation history and transfer status. Freezing a Workspace blocks its use, cancels an outstanding transfer and revokes pending invitations. Restoration rechecks membership on the next request. Issue fresh invitations where needed. Both changes require a reason and appear in Audit.

### HTTP clients and failure handling

Custom clients POST JSON to `/applications/{space}/auth/{action}`. SDK clients can pin trusted `api` and `runtime` origins at initialization. Use the Space runtime domain for HTTPS. For local loopback HTTP, the SDK adds the Space name to the path.

**Regional preview.** For a [Space outside the default region](#cloud-regions), use the JavaScript SDK in this kit and copy the integration settings from **App identity**. Supply both `region` and the Space's `runtime` origin to `webHandler` or `miniProgram`. Both use the shared management API for authentication and the selected runtime for Cell calls. Custom clients must send `X-Cell-Region` with each application authentication request. Follow the returned authorization URL intact. The original SDK examples use `run` by default.

| Action | Request and result |
| --- | --- |
| `applications`, `start` | List instances using `binding_id` or the default binding. Start with `application_id`. For web sign-in include the registered Origin and `redirect_uri`. Save the returned `binding_id`, `binding` and `state`. |
| `complete` | Use the same target, instance, origin and callback, the three saved fields and the single-use `code`. Read `account` and `session_token` from the result. |
| `account`, `profile`, `sessions` | Send `X-Cell-Session` to fetch your account, update your display profile or page through sessions. Use the same header on service calls and add `X-Cell-Workspace` when membership is required. |
| `workspace` | Body actions include `list`, `members`, `create`, `invite`, `accept`, `change` and `remove`. Role changes take `workspace_id`, `account_id`, `role`, `expected_version` and `operation_id`. Workspace deletion and account closure also require `confirm: true`. |
| `unbind`, `revoke` | Include an operation UUID to unlink an `identity_id`. Revocation targets the current session by default or another session of yours identified by `session_id`. Confirm success only when `status=confirmed` and `revoked=true`. |

After an authentication 401, check the application session. A service 401 may also indicate an invalid private access credential. For 403, check the binding and current membership. For 429, respect the delay before a safe read. For a 503 or a lost reply, [verify the write](#workspace-receipts) before considering resubmission.

<a id="cloud"></a>

## Deploy to Cell Cloud

Use the same `cell` CLI to develop locally, package a service and deploy it to [Cell Cloud](https://cell.cool/). The public management API defaults to `https://api.cell.cool`. Cell manages accounts, quotas, artifact storage and deployment.

Before uploading code or data, review the [acceptable use policy](https://cell.cool/terms/#acceptable-use) and [restricted workloads](https://cell.cool/terms/#restricted-data). These rules apply to private and public services, including automated deployments. Use synthetic records for demos. Do not put medical records, payment card data, biometrics or other restricted data in requests, files or logs.

If the API returns `CELL_RESTRICTED`, open the Cell details in the console for the case ID. [Request a review or report abuse](https://cell.cool/terms/#report-abuse) with the public hostname and Cell name. Omit credentials, query strings and personal data.

<a id="login"></a>

### Sign in and select a Space

Examples · [Select a session, account, region and Space](../examples/cloud/README.md#ex-ops-01)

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

Examples · [Manage Space membership and invitations](../examples/cloud/README.md#ex-ops-02)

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

Examples · [Review suspension, recovery and account closure](../examples/cloud/README.md#ex-ops-11)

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

Examples · [Compare a private release with local package digests](../examples/cloud/README.md#ex-ops-04) · [Stage, activate or roll back a release](../examples/cloud/README.md#ex-ops-05)

For a first deployment, private storage of receipts and a live test, see [Your first Cell](#first-cell). Before updating a service, run `cell cell get --space "$SPACE" my-cell` with your Cell name and verify the target, access mode and active version.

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

To reserve a name or set secrets before deployment, create the Cell before the [first deployment](#first-cell). Read `.access_secret` from `cell-create.json` in this case. The deployment receipt won't include it. If the name is taken, choose another and verify that creation succeeded before continuing.

```sh
(umask 077 && set -C && cell cell create --space "${SPACE:?}" my-cell --json > "${RECEIPTS:?}/cell-create.json")

# Only if the service needs API_KEY
printf '%s' "$API_KEY" | cell env set --space "$SPACE" --cell my-cell API_KEY --value-stdin
```

Supply `API_KEY` through your process's secret source. Omit `--cell` for a shared Space setting. A Cell-specific value takes precedence. `env list` hides secret values. Use `--public` for a regular setting and `--change-kind` with a replacement value to change the classification. For an explicit version check, pass the observed version unchanged with `--expected-version`. Use zero only for creation. When omitted, the CLI reads the current version before writing. A confirmed replacement returns a fresh version and the stored classification. Deletion returns the removed version.

<a id="cloud-commands"></a>

### Connect a custom subdomain

Examples · [Change visibility, CORS, variables or credentials](../examples/cloud/README.md#ex-ops-06) · [Check a custom domain or rename a Space](../examples/cloud/README.md#ex-ops-10)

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
| `receipt FILE` | Print [selected receipt fields](#cli-json) offline, with no session or network access |
| `operation --list-intents` / `operation --intent <UUID>` | Find a local record and look up the original management operation after a lost response |
| `operation --idempotency-key <KEY> --kind space-create` or `--kind effect` | Look up the original key in its [management namespace](#operation-receipts) |
| `operation <UUID>` | Check the original operation with a valid session for the same account, including unconfirmed remote revocation during logout |
| `sessions list/revoke` / `account get/close` | Manage your sessions and account |
| `member list/update/remove/leave` / `invite create/list/revoke/preview/accept` | Manage Space membership and invitations |
| `regions` | List the [regions](#cloud-regions) available on this endpoint |
| `space list/create/get/use/current` | Create and select a Space, inspect quotas |
| `space delete/restore/purge` | Delete, restore or permanently remove a Space |
| `space suspend/resume/audit/rotate-secret` | Suspend or resume hosting, review audit events or rotate the Space credential |
| `cell list/create/get/update/delete` | Manage hosted Cells, access, CORS, description visibility and enabled state |
| `deploy` / `releases list/activate` / `rollback` | Publish, list or activate immutable releases |
| `resource <RESOURCE> <ACTION> --cloud --space <SPACE>` | Access [configuration and data](#resources-live) in an authorized Space |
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

Use the [JSON output contract](#cli-json) for scripts. [Management lists](#pagination) and storage queries accept different pagination fields. Save the [operation receipt](#operation-receipts) before a follow-up action.

On `RESOURCE_MODIFIED`, reread the setting or Cell before deciding whether to resubmit. Configuration responses hide secrets. Activating an older release keeps the current secrets. Logs have their own time window and cursor. An empty result is distinct from a logging outage. See each command's `--help` for details.

After deployment, test HTTP behavior, `_cell/openapi.json`, `_cell/skill.zip` and `_cell/mcp` at the verified service address. The [platform MCP endpoint](#platform-mcp) manages authorized targets and diagnostics. Use the CLI for artifact uploads and a private terminal for credentials.

<a id="runtime"></a>

## Runtime behavior

Examples · [Return buffered JSON with synchronous WASI 0.2](../examples/portable/README.md#ex-dev-07) · [Call multiple origins and keep partial results in order](../examples/fanout/README.md#ex-net-01) · [Combine city data when one provider fails](../examples/city-guide/README.md#ex-net-03)

- Export `async fn handle(req: Request) -> Response` with `cell_sdk::export!(handle)`. Other return types implementing `IntoResponse` also work. Build a `cdylib` for `wasm32-wasip2`.
- Requests use `/{space}/{cell}/{path}`. `req.path()` removes the Space and Cell prefix and normalizes an empty path to `/`. Query values are preserved. `req.space()`, `req.cell()` and `req.request_id()` provide trusted routing context.
- Reserve `/_cell` and its subtree for the platform's [service description](#self-description).
- Keep user data, secrets and request state local to each request. Read settings and credentials per request to keep both execution modes consistent. Avoid mutable global state shared across requests.
- Use the SDK's asynchronous outbound and timer APIs. Native thread and socket libraries can't run directly on this Wasm target. Blocking sleeps and futures with no way to wake up can stall the handler.
- Public outbound HTTP and HTTPS are allowed by default. Loopback, private networks and cloud metadata endpoints are restricted. The HTTP SDK reports blocked destinations as `DESTINATION_PROHIBITED`. Set upstream timeouts and handle failures. Opt in to loopback access for local mocks when needed.
- The platform checks and strips `X-Cell-Access-Secret` before invoking your handler. Space and Cell names identify the route, not the caller. Return application errors with your own HTTP status and body. The platform reserves `x-cell-error` and `x-cell-stream`.

The default `json` and `p3` SDK features provide asynchronous handlers in `ephemeral` and `shared` modes. The Rust target name `wasm32-wasip2` doesn't select the SDK's `p2` feature. For standard WASI 0.2, set `default-features = false, features = ["json", "p2"]`, use synchronous handler and outbound signatures, and leave `shared_safe` false. Choose only one of `p2` and `p3`.

Read the request's environment snapshot with `cell_sdk::config` and access persistent data with `cell_sdk::resources`. The host determines the running Space. See the [working example](#resources-live).

### SDK quick reference

| API | Methods or behavior |
| --- | --- |
| `Request` | `method()`, `path()`, `query()`, `query_param()`, `headers()`, `body()`, `into_body()`, `text()`, `json::<T>()` |
| `Response` | `new()`, `text()`, `bytes()`, `json()`, `with_status()`, `with_header()`, `with_body()` |
| `http::OutboundRequest` | `get/post/put/patch/delete(url)`, `header()`, `body()`, `json()`, `timeout_ms()` |
| `http::send(req).await` | Buffer the response for `body()`, `into_body()`, `text()` or `json::<T>()` |
| `http::send_stream(req).await` | Inspect the upstream status and headers, then [forward the body](#stream-response) once (P3) |
| `http::send_all(reqs).await` | Send requests concurrently and return results in input order |
| `sleep_ms(ms).await` | Wait asynchronously |

```rust
use cell_sdk::http::{self, HttpError, OutboundRequest, OutboundResponse};

async fn load_both() -> Vec<Result<OutboundResponse, HttpError>> {
    let requests = vec![
        OutboundRequest::get("https://example.com/a").timeout_ms(3000),
        OutboundRequest::get("https://example.com/b").timeout_ms(3000),
    ];
    http::send_all(requests).await
}
```

In native unit tests, drive the handler with `futures::executor::block_on` to check routes, validation and failure handling. Outbound calls on non-Wasm targets return `unsupported_target`. Test real outbound traffic under `cell dev`.

<a id="stream-response"></a>

### Forward an HTTP response without buffering the body

Examples · [Forward and compare a binary attachment](../examples/fanout/README.md#ex-net-02)

Use `http::send_stream` for a proxy or file download that can decide what to return from the upstream status and headers. It delivers a `StreamResponse` as soon as those are available. Check authorization before contacting the upstream. The example below uses a service-configured source and accepts a complete binary download.

```rust
use cell_sdk::http::{self, OutboundRequest};
use cell_sdk::{Request, Response};

async fn handle(_req: Request) -> Response {
    let Ok(url) = cell_sdk::config::require("DOWNLOAD_URL") else {
        return Response::text(503, "download not configured");
    };
    let upstream = match http::send_stream(OutboundRequest::get(url).timeout_ms(5000)).await {
        Ok(response) => response,
        Err(http::HttpError::Timeout(_)) => return Response::text(504, "upstream timed out"),
        Err(_) => return Response::text(502, "download unavailable"),
    };
    if upstream.status() != 200
        || upstream.headers().get("content-type") != Some("application/octet-stream")
    {
        return Response::text(502, "unexpected download");
    }
    upstream
        .forward(&["content-type", "content-length", "content-encoding", "etag"])
        .with_header("content-disposition", "attachment")
}

cell_sdk::export!(handle);
```

`forward` keeps the upstream status and only the named header fields. Names match case-insensitively and repeated values survive. Pass `&[]` to start with no upstream headers. Use `with_status`, `with_header` or `append_header` on the result. Select fields appropriate to the representation, especially its encoding. Keep cookies, credentials and private upstream errors out of the response. A selected `content-length` lets Cell reject a known oversized body before transmission. Cell controls downstream framing and omits upstream trailers.

A P3 `Response` owns a single-use body and no longer implements `Clone`. For a forwarded response, `is_streaming()` is true and `body()` has no buffered bytes. Dropping the response or replacing the body with `with_body` discards the stream. Inbound requests and outbound uploads still use buffered bytes. Use `request.into_body()` to move a request's bytes into an `OutboundRequest` without another allocation.

Use HTTP/1.1 or newer for streaming. Cell returns 505 for an HTTP/1.0 stream because a connection close alone cannot signal truncation reliably. A slow reader applies backpressure to the upstream.

On runtimes with separate transfer timing, `wall_ms` covers request preparation, Wasm execution, upstream headers and stream admission. A forwarded HTTP body then has up to 30 minutes by default. Waiting for data or for the client to read can time out sooner (10 seconds of inactivity by default). Progress does not reset the total transfer timer. The download keeps its concurrency slot until it completes or stops. Finish application work before returning the response. The transfer gives your handler no additional execution time or compute budget.

Earlier runtimes, including 0.8.0, apply `wall_ms` to the entire download. Check the runtime serving your Cell. Clients and proxies can also impose shorter timeouts. The local `cell invoke` command collects the response and defaults to a 30-second client timeout. Set `--timeout-ms` for a longer test or use a streaming HTTP client for large downloads.

An interruption, timeout, size violation or loss of usage authorization after headers terminates the transfer. Check for a clean end of the HTTP body and verify a digest when available before using or publishing the result. An initial 200 alone cannot prove completion. Use HTTP for large downloads. MCP collects a single tool result under the original `wall_ms` and `max_body_bytes` limits.

To exercise the kit example with a local fixture, start `cell dev --manifest-dir examples/fanout --outbound-allow-cidr 127.0.0.1/32`. Set `CURL_CONFIG` and `CELL_BASE` from the printed curl command, with no trailing slash on the base URL. Set `SOURCE_URL` to a loopback HTTP endpoint serving your fixture. Use a matching SDK, CLI and runtime with streaming support.

```sh
curl --config "$CURL_CONFIG" --fail --get "$CELL_BASE/download" \
  --data-urlencode "url=$SOURCE_URL" --output download.bin
```

<a id="sse-observer"></a>

### Read usage from a forwarded event stream

Examples · [Observe a stream without changing the wire bytes](../examples/sse-usage/README.md#ex-net-06)

Local and hosted P3 applications choose how to handle each response. No per-Cell enrollment or server setting is required on a runtime that supports these interfaces. For plain forwarding, omit both callback features and callback modules. A component can bind one callback kind and still use `forward` for other responses. Packaging a callback adds work when the runtime loads the component. Forwarding does not invoke it.

Use `forward` when the application only needs to relay bytes. For best-effort usage statistics, a P3 application with the `sse` SDK feature can choose `stream.observe_sse(&["cache-control"])` after checking the upstream headers. This consumes a single unread response and keeps the original content type, selected headers and wire bytes. It accepts HTTP 200 with a single `text/event-stream` content type and no `Content-Encoding`. Handle other statuses explicitly. A refused handoff returns an SDK error before transmission. Use direct HTTP for streaming.

**Try it offline.** Start in `examples/sse-usage` in the SDK checkout. Use a CLI with `cell replay-sse` and Rust toolchains with the `wasm32-wasip2` application and `wasm32-unknown-unknown` callback targets. The second target is only needed to build the callback. Run the build from the observer directory so Cargo uses its memory and export settings.

```sh
(cd observer && cargo build --locked --release --target wasm32-unknown-unknown --target-dir ../.cell/observer)
cp .cell/observer/wasm32-unknown-unknown/release/usage_observer.wasm sse-observer.wasm
cell replay-sse --observer sse-observer.wasm --input sample.sse
cell pack
```

Expect three data events. The final snapshot replaces the earlier increment and reports 3 input tokens, 4 output tokens and 7 total. Replay reads a local, uncompressed body without HTTP headers. It has its own 30-second processing deadline, 320 MiB input limit and computation budget. Live requests run within the Cell's actual budgets.

**Compare both HTTP paths.** In one terminal run `python3 feed.py` in the same example. In a second, set `SSE_SOURCE` to the printed loopback URL and run `cell --json dev --outbound-allow-cidr 127.0.0.1/32`. Use `curl_config` and `url` from the `ready` event as `CURL_CONFIG` and `CELL_BASE`. Keep the access file private. In another terminal run these commands in the example directory.

```sh
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/observe" > .cell/observed.sse
curl --fail --no-buffer --config "$CURL_CONFIG" "${CELL_BASE%/}/forward" > .cell/forwarded.sse
cmp sample.sse .cell/observed.sse
cmp .cell/forwarded.sse .cell/observed.sse
```

Only `/observe` produces a best-effort `sse_finished` development event. Match `request_id` to `X-Request-Id`. Check the transfer `outcome` separately from `observation.quality`. A confirmed final count is `reported`, an unconfirmed count is `partial` and a missing count is `unknown`. Absent numbers are null. A refusal without usage remains unknown. Inspect `failure` and `incomplete_event` even if HTTP completed. The development event queue is bounded. Reconcile important counts against the provider.

**Adapt the example.** Use `cell-sdk` with `default-features = false` and only `sse-callback` in the separate observer crate. Export a synchronous `fn(Event<'_>, &mut State) -> bool` with `cell_sdk::export_sse_observer!`. Each call receives one complete data event. Read `Event::block()` for the normalized block or iterate `Event::fields()` before consuming the event with `Event::data()`. This joins data lines with LF, reusing the callback input even for large events. Comment-only blocks and a final unterminated block do not trigger calls. Interpret snapshots, increments, refusals and end markers in your callback. The sample treats `[DONE]` as confirmation. Other protocols can use different rules.

Use the three optional token counts, `final_usage` and 32 scratch bytes for state between events. Counts range from zero through 2^53 - 1 and become immutable after confirmation. Keep the callback import-free. The CLI validates the module (up to 512 KiB, at most three 64 KiB memory pages) and binds `sse-observer.wasm` to the HTTP component. Rebuild and copy it after editing the callback, before running `dev` or `pack`. The CLI consumes the compiled callback. Existing projects without this import keep their original workflow.

An event block including normalized line endings must fit 96 KiB. Each callback has a short computation limit. Only a successful handoff takes a share of the existing execution budget, up to half the unused amount. If the callback returns false, traps or runs out of resources, observation stops and the original response can continue. A client disconnect may leave the last delivered block unobserved. The callback cannot edit, veto or replay output. Hosted observation does not add usage fields to the HTTP response.

<a id="sse-transform"></a>

### Transform one event at a time

Examples · [Replace events without leaking the originals](../examples/sse-transform/README.md#ex-net-07)

Use this path when the client must receive selected fields from each completed block. The `examples/sse-transform` application publishes only synthetic usage counts and an end marker. It needs the `sse-transform` SDK feature and its own `sse-transform.wasm`. Build the callback before `cell dev` or `cell pack`. For a hosted release, set `SSE_SOURCE` to an allowed upstream address reachable from the Cell. The loopback fixture below is for local testing.

**Try the same input.** Start in `examples/sse-transform`. Build the separate callback with the same Rust targets as the [usage example](#sse-observer). The output path must be new. The CLI publishes it only after successful replay.

```sh
(cd transform && cargo build --locked --release --target wasm32-unknown-unknown --target-dir ../.cell/transform)
cp .cell/transform/wasm32-unknown-unknown/release/usage_transform.wasm sse-transform.wasm
cell replay-sse --transformer sse-transform.wasm --input ../sse-usage/sample.sse --output .cell/counts.sse
cat .cell/counts.sse
```

Expect two count events with totals 2 and 7, followed by `[DONE]`. The summary counts all four input blocks, including the dropped heartbeat. To test HTTP, run `python3 ../sse-usage/feed.py` and start `cell --json dev --outbound-allow-cidr 127.0.0.1/32` in the transform example with the printed `SSE_SOURCE`. Use the new access file and base URL from this process. Fetch `/transform` and compare the completed response with the replay output.

**Decide before delivery.** Call `stream.transform_sse(&[])` only on an eligible unread response. Handle status and handoff errors without sending an unchecked upstream body. The `sse-callback` crate exports `fn(Event<'_>, &mut State, &mut Output) -> Action` with `cell_sdk::export_sse_transformer!`. Count upstream usage before replacement. A decision covers the entire block, including comments, empty blocks and metadata.

| Action | Result |
| --- | --- |
| `Pass` | Send the original block byte for byte. Check the entire block before passing it. |
| `Replace` | Discard all original fields. Emit the UTF-8 payload in `Output` as one `data: ` field per line. LF separates lines. CR is rejected. |
| `Drop` | Send nothing for this block. Silent input cannot extend the output idle timeout. |
| `Abort` | Terminate this stream. No fallback sends the original block. |

Use `std::fmt::Write` and `write!(out, ...)` to format directly into `Output`, or call `out.append(bytes)` and check its boolean result. Edit pending bytes with `out.as_bytes_mut()`. Each call starts with empty output. A failed write aborts the block, even if the handler attempts to pass it through.

For small replacements the first 2 KiB fit in the callback's existing memory. Larger results can allocate a temporary buffer. Keep other allocations small. Growing Wasm memory makes that instance ineligible for reuse and can increase processing cost on every event. Input, code data, stack and temporary allocations must fit the same three pages.

Input and output each have a byte limit. A replacement with framing must fit 96 KiB. The host removes stale length, range, validator and digest headers and sets `Cache-Control: no-store`. Invalid output, a truncated block at EOF, a trap or an exhausted budget interrupts the stream. The connection can close before headers or after an HTTP success status. Completed earlier blocks cannot be withdrawn. Never retry automatically after output begins. Check the client read result and the final event. Buffer a response when approval depends on its entire contents.

<a id="external-postgres"></a>

## Connect to your own PostgreSQL database

Use the matching CLI and Rust SDK with the default `p3` and `json` features. You can run a PostgreSQL application locally without a cloud account. You manage the database, schema, roles, backups and recovery. Choose [managed storage](#managed-resources) if you want Cell to manage persistence.

**Hosted availability.** Hosted PostgreSQL is off by default and limited to a designated validation Space. Confirm access for the target Space before deploying. In an enabled Space, configure the same key as a Secret in the console and use a permitted public PostgreSQL endpoint on port 5432 with a trusted TLS certificate. A Secret alone does not enable the feature. Never send your local `.env` with the application.

Follow the [two-catalog example](../examples/postgres/README.md#ex-pg-01) or use your own development database. Create a least-privilege role. In the project directory, put the connection URL under `DATABASE_URL` in a dedicated, private `.env` and run `cell dev --env-file .env`. Alternatively configure that key as a local Secret using [local resource commands](#local-resource-development). The key needs no declaration in `cell.json`. Keep connection strings out of project defaults, source code, logs, responses and packages. The application and its dependencies can still read ordinary Secrets through the environment.

Use one PostgreSQL URL with the `postgres` or `postgresql` scheme, a user, optional password, host, optional port (default 5432) and database name. Percent-encode reserved characters in credentials. The only optional query setting is `sslmode`. Both `verify-full` and `require` verify the server certificate and hostname. Only local loopback IPs or `localhost` may use plaintext, which is the default for those local addresses. Other permitted destinations require TLS. Private network destinations, alternate socket paths and multiple hosts are unsupported.

Resolve the key inside the handler. The handle belongs to that invocation. Each operation borrows a connection independently, so a later statement can run on a different session. Keep transaction boundaries within one statement. See [the complete handler](../examples/postgres/src/lib.rs).

```rust
use cell_sdk::postgres;
use serde_json::Value;

async fn item(id: i32) -> postgres::Result<Option<Value>> {
    let db = postgres::connect("DATABASE_URL")?;
    db.query_optional("SELECT id, name, stock FROM product WHERE id = $1", &[&id]).await
}
```

Bind values separately using `$1`, `$2` and so on. For example, pass `&[&quantity, &id]` to the [conditional stock update](../examples/postgres/README.md#ex-pg-02). Use fixed SQL and allowlisted identifiers. A parameter cannot stand for a column name. Use booleans, signed integers up to 64 bits, finite floats, strings, UUID text, JSON objects or arrays. Pass `None::<i32>` for SQL NULL. Give each result column a unique name, map nullable fields to `Option<T>` and cast other types to text when needed.

| Method | Result |
| --- | --- |
| `postgres::connect(key)` | A logical handle. This step opens no socket. Use a different key per connection setting. |
| `query::<T>` | A vector of decoded rows, empty when nothing matches. |
| `query_one::<T>` | Exactly one row. |
| `query_optional::<T>` | One row or `None`. Both single-row methods reject multiple rows. |
| `execute` | The affected row count as `u64`. Zero is valid. A single statement can modify multiple rows. |

The connection URL is limited to 8,192 bytes. Keep at most one database operation in flight per invocation. Await it before starting the next one, including when using different keys. Concurrent operations in one invocation can return `PG_BUSY`. Use these limits to size each statement.

| Boundary | Limit |
| --- | --- |
| Input | 64 KiB of SQL and up to 128 parameters. The encoded JSON parameter array plus `64 + 6 × parameter_count` bytes of protocol overhead must fit in 1 MiB. |
| Output | Up to 1,000 rows and 64 columns. Each database message, including a row with its fields, must fit in 1 MiB. The total result budget per invocation is the smaller of 4 MiB and the effective body limit. |
| JSON complexity | Up to 8,192 opening brackets, opening braces and separator commas in the entire input parameter array. A separate limit of 8,192 applies across all returned JSON and JSONB fields in one operation. Characters inside strings do not count. |

Reduce the projection or split a large read into smaller bounded queries on limit errors. Large results fail without silent truncation.

Check `error.name` and use `error.request_id` when present. A missing, empty or invalid setting, a Variable override or a project default cannot authorize access. Check the effective value's source on `PG_CONFIG`. Delete an unwanted Cell override to restore the shared Secret on the next snapshot. Restart the local session after changing a dedicated input file.

- `PG_PARAM` rejects a parameter in the SDK. `PG_BUSY` signals exhausted capacity. `PG_DATABASE` reports a database error.
- On `PG_UNAVAILABLE`, check feature availability for the Space and service connectivity. On `PG_DENIED`, check the host and port against the allowed destinations.
- `PG_ROW_COUNT`, `PG_DECODE`, `PG_UNSUPPORTED` or `PG_RESULT_TOO_LARGE` can follow execution. An update with a returning clause may already have taken effect.
- On `OUTCOME_UNKNOWN`, a lost response or a timeout, **check the original write before sending another**. Use a unique business key and a durable result in the database. The SDK never replays a statement. See [reuse and cancellation](../examples/postgres/README.md#ex-pg-03).

For direct WIT bindings, the `application` world in `crates/cell-sdk/wit/resources.wit` imports `cell:platform/postgres@1.0.0`. Pass a key to `connect`. Give `run` the invocation handle, one SQL statement, a JSON array of parameters and the execute flag. It returns a JSON string encoding an array of row objects or the affected count. Each failure contains a name, message and request ID.

<a id="managed-resources"></a>

## Configuration and persistent storage

Cell provides configuration, standard KV, capacity KV, Tables, Documents and Files. Use `cell_sdk` or the versioned WIT interface in a handler. Use `cell resource` or the Cell API for scripts, debugging and integration tests. Cell supplies the Space context and checks permissions. Read Variables and Secrets by key without duplicating names in `cell.json`. The same code works with local project data and a deployed Space.

`v0.21.0` includes `cell_sdk::config`, `cell_sdk::resources`, asynchronous WIT and `cell resource`. Start with the [working example](#resources-live). The kit checks each Rust block against this SDK. Run the sample project to verify host operations.

<a id="user-storage"></a>
<a id="workspace-storage"></a>

### Choose Space, User or Workspace for each resource

Examples · [Share a family shelf with role checks](../examples/folio/README.md#ex-id-02) · [Switch teams without mixing documents or quotas](../examples/team-docs/README.md#ex-id-07)

Examples · [Keep shelves, notes and progress private](../examples/folio/README.md#ex-id-01)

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

Use the same file handle scope to create, inspect, complete and cancel an upload. A signed PUT can stay usable for up to 15 minutes after issue, even if membership changes. Publication checks access again. Authorize each [download or image preview](#file-access) at the application endpoint.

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

<a id="resources-live"></a>

### Run the checkout example locally

`cell dev` includes storage and listens only on loopback. There is no additional service to install or cloud account to set up. Press Ctrl-C to end the session. Your local identity and data persist in the project's `.cell/resources/` directory. Keep it private. Before upgrading, stop the old session and back up that directory.

Install the toolkit, Rust toolchain and project dependencies. From the toolkit root, change to `examples/checkout` and run `cell dev`. In a second terminal in the same directory, run the following shell commands. They use test settings and require no payment service. If the matching CLI isn't on your PATH, replace `cell` with `../../bin/cell` or `..\..\bin\cell.ps1` in PowerShell.

```sh
cell resource config apply --input - <<'JSON'
{"items":[{"key":"PAYMENT_URL","value":"https://pay.example.invalid"},
          {"cell":"checkout","key":"PAYMENT_TOKEN","kind":"secret","value":"local-fixture"},
          {"cell":"checkout","key":"WELCOME_BANNER","value":""}]}
JSON
cell invoke /
cell invoke -X POST /views
cell resource kv get --input - <<'JSON'
{"key":"checkout/views"}
JSON
cell invoke -X POST /inventory
cell invoke -X POST /stream
```

The home page returns display settings only and preserves the empty banner. Calling `/views` increments the shared counter. Supplying a `sku` increments only the counter for that product. `/inventory` opens or creates the inventory table and queries the first page. `/stream` writes and reads 1 MiB of test data in chunks.

Once the session is ready, scripts can populate data without calling the handler. `cell resource <RESOURCE> <ACTION> --input -` reads a JSON object on stdin. You can pass a filename instead. Omitting `--input` sends an empty object. From another directory, use `--manifest-dir` to select the running project. For binary content, use SDK streams or the HTTP endpoints below.

#### Run resource commands in the cloud

After [signing in and deploying](#cloud), specify `--cloud --space <SPACE>`. For example, with a private `checkout` Cell deployed in the `shop` Space, inspect its settings and list the Space's tables.

```sh
printf '%s' '{"cell":"checkout"}' | cell resource config list --cloud --space shop --input -
cell resource tables list --cloud --space shop
```

You can also create a Cell and set its secrets before the first deployment. Cloud operations check your current membership permissions on each request. Cells in one Space share tables, collections, KV and files by default. Choose [User or Workspace data scope](#user-storage) for private or team data. Deployment includes project settings from `cell.json` and leaves `.env` and `.cell/resources/` on your machine. Use a dedicated test Space for cloud writes and transactions. Without `--cloud`, resource commands connect only to the local project session.

#### Configure checkout and place orders

See [Environment variables and secrets](#environment) for local file selection and precedence. Each request receives one complete configuration snapshot. Cell-specific values override shared values. Call `config list` with `{}` for shared settings or `{"cell":"checkout"}` for Cell-specific entries only. Inspect both sources to determine the effective settings. Cell values win, including empty strings. Secret values are redacted.

`config apply` saves its `items` atomically. Each item can include `if_absent` or `if_version`. Omitting a value preserves it. Use `"delete":true` to remove an entry. To change its classification, supply `change_kind`, the new `kind` and a replacement string. Read settings with `config::get("KEY","default")` and `config::require("KEY")?`. Parse numbers and JSON in your application.

After the first call to `/inventory`, start with an empty inventory and place two orders. Each takes two units, leaving zero in stock. A third call to either order endpoint should roll back, keeping the order count at two. Before repeating the test, check for existing records. Inserting the same SKU twice causes a primary key conflict.

```sh
cell resource tables insert --input - <<'JSON'
{"name":"inventory","values":{"sku":"demo","qty":4,"title":"Sample","shop":"east"}}
JSON
cell invoke -X POST /order
cell invoke -X POST /order/transaction
cell --json resource transaction atomic --input - <<'JSON'
{"items":[{"resource":"tables","action":"get","body":{"name":"inventory","key":{"sku":"demo"}}},
          {"resource":"documents","action":"count","body":{"name":"orders"}}]}
JSON
```

Run `cell resource tables inspect --input -` with `{"name":"inventory"}` to get the schema and its version. `cell resource tables list` and `cell resource documents list_collections` page through the Space's catalogs by name, returning names, IDs and schema versions. `documents list` reads documents in a collection and requires data access.

Older clients can keep using the view returned on open, for example `{"table_id":"<TABLE_ID>","view":"<SCHEMA_VERSION>","key":{"sku":"demo"}}`. The `view` identifies the schema version. Use `if_version` for the record version when changing a row. With `--json`, a failed resource command exits nonzero and writes structured errors to stderr. On HTTP 412, review `data.current_version` if present before resubmitting.

#### Use resources from Rust

Add `cell-sdk` and `serde_json` to your crate. Keep the default `p3` and `json` features enabled. Native unit tests have no Wasm host, so `resources::call` returns `missing_component_host`. Test actual reads and writes in `cell dev` or a deployed Cell.

This function opens a table by name, inserts a row, updates it using the returned version and queries the remaining stock in SKU order. Choose a new SKU on each run or use an explicit upsert to avoid duplicate keys.

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn receive(sku: &str) -> resources::Result<Value> {
    let schema = json!({
        "fields":{"sku":{"type":"string"},"qty":{"type":"integer","required":true}},
        "primary":["sku"]
    });
    let stock = resources::open(Model::Tables, "inventory", Some(&schema)).await?;
    let row = stock.call("insert", json!({"values":{"sku":sku,"qty":2}})).await?;
    stock.call("update", json!({
        "id":row["id"], "if_version":row["version"],
        "changes":{"qty":3}
    })).await?;
    stock.call("query", json!({
        "filter":[{"field":"qty","op":"gte","value":1}],
        "pos":{"page_index":0,"page_size":20,"order_by":["sku.asc"]}
    })).await
}
```

`resources::open(model, name, None)` opens an existing resource. For Tables, pass `Some(&schema)` to create a missing table. For Documents, use `Some(&json!({"description":"Personal notes"}))` or `Some(&json!({}))` to create a missing collection. Implement `resources::TableModel` with `NAME` and `schema()` to call `open_table::<T>()` or `open_or_create_table::<T>()`. See `examples/checkout`.

A handle keeps the resource model and identity. `handle.call(action, json!(...))` supplies the target and, for Tables, the schema view. With `resources::call(Model::Tables, action, &params)` or a tool request, include `name` or the identity from the handle in the parameters. A table and a collection can share a name. Guest code cannot switch Spaces.

In WIT package `cell:platform@1.0.0`, the `application` world imports `resources`. Its asynchronous `call` takes a model, action and JSON text. For direct bindings, call `require-user` before using User handles and `require-workspace` before using Workspace handles. Both calls check the current request and leave the default scope unchanged. Encode arguments as a JSON object. The reply preserves `status`, `request-id` and `json`. SDK storage calls run in the guest instance.

| Resource or operation | Input and result |
| --- | --- |
| `kv` and `capacity` | Use `key` for `get`, `set` and `delete`. Include `value` for `set` and a positive `ttl_seconds` for expiry. For `list`, pass `prefix` and `page_size`, then pass a nonempty `next` unchanged as `after`. Capacity TTL ranges from 1 to 31,536,000 seconds (365 days). Omit it for no expiry. Capacity listings can include expired keys. Use `read_stream` above 2 MiB because a direct `get` returns 413. |
| `kv` | Values can be up to 1 MiB. The SDK exposes `get_entry` for full metadata and `get` for just the value. Both use the same `get` action. Additional actions include `incr` with `delta`, `delete_if_version` and the options `if_absent`, `if_version` and `keep_ttl`. With `resources::kv().get::<Value>(key).await?`, `None` means missing and `Some(Value::Null)` means stored JSON null. |
| `tables` and `documents` | Use `name` with `open`, `open_or_create` and `inspect`. For a table, supply `schema` with fields and a primary key. For a collection, supply an optional `description` directly. Use `id` with `get`, `delete` and `delete_if_version`. The last also requires `if_version`. |
| `tables` | `insert` takes `values`. `get` and `update` can also use a business `key` object. Supply `changes` or `increment` for updates. `filter` supports `eq/ne/lt/lte/gt/gte`. With `required: true`, zero matches roll back the operation. For `upsert`, provide `conflict_target` (such as `primary`), `values` and `changes`. `query` and `count` accept `filter`. Declare a reference with `{"type":"reference","table":"customers"}` and use `"joins":[{"field":"customer","as":"buyer"}]` to follow it. |
| `documents` | `insert` takes `value`. `put` takes `id` and a complete `value`. For `update`, send `id`, `if_version` and `patch`. Put `set` and `remove` alongside `patch`, as in `{"name":"orders","id":"<ID>","if_version":"<VERSION>","patch":{"qty":3},"set":[{"path":["meta","tag"],"value":null}],"remove":[["draft"]]}`. A `set` inside `patch` is a normal property. Use `list` to page by ID and `count` for the total. Neither accepts filters. |
| [Pagination and types](#pagination) | Use `pos` for table queries and document listings. `handle.browse(args).await?` selects `no_total: true`. For exact totals use `query` on a table or `call("list", args)` on a document collection. Use decimal strings for exact decimal fields and RFC 3339 timestamps for time fields. |
| `batch` and `transaction` | `resources::batch(&items)` returns individual results. `resources::atomic(&items)` commits everything or rolls it all back. One item might be `{"resource":"tables","action":"get","body":{"name":"inventory","key":{"sku":"A"}}}`. Atomic and interactive transactions combine CRUD, queries and counts for Tables and Documents. Schema changes, KV and Files are outside their scope. For an interactive transaction, call `resources::Transaction::begin().await?`, use `step(resource,action,body)` and finish with `commit` or `rollback`. |
| `files` | Use `path` for `stat`, `read_stream` and `delete`. Add `if_version` for `delete_if_version`. For `list`, pass `prefix`, `page_size` and an optional `after`. Use `delimiter: "/"` to group directories. For `create_upload` send `path`, a fresh UUID as `upload_id` and the exact byte `size`. Add an optional `content_type` and one write condition. Send `upload_id` to `status`, `complete_upload` or `abort_upload`. You can also bind these requests to the original `path`. |

#### Change a schema without losing data

1. Read the current `version` with `inspect`. Send `name`, `expected_version` and `changes` to `plan`, for example `{"name":"inventory","expected_version":"<VERSION>","changes":{"rename":{"qty":"available"}}}`.
2. Add a field with `"fields":{"note":{"type":"string"}}`. For a required field on existing rows, supply `required` and `default`. Omitting a field preserves it. Use `retire` for explicit retirement. Check affected versions in `view_impact` and include them in `exit_views` only after old callers have stopped. Replan the change. Logical retirement retains data. Back up the data before using `cleanup` to remove it physically.
3. Check `compatible`, `issues` and the expected backfill. Save the plan's `submission_id` and pass the plan to `apply`.
4. If the response is lost, call `status` with the name and original `submission_id`. Use `resume` for `building`. Diagnose `failed` before retrying. Only `ready` confirms activation.
5. On a version conflict, inspect the current schema and review the differences. Reopen the resource for new calls. Existing handles keep their original views until those views exit or become invalid.

#### Stream data and build tools

Use [typed file handles](#file-access) for attachments. For capacity KV, call `resources::write_stream(Model::Capacity, json!({"key":"reports/a"}))` and `resources::read_stream(Model::Capacity, json!({"key":"reports/a"}))`. Await `send(&bytes).await` before the next chunk and `finish().await` to commit. Dropping an unfinished writer cancels the stream. A WIT file reader provides `snapshot()` and the P3 `forward-file` operation takes ownership of the unread handle. Capacity readers have no file snapshot.

Management data routes start with `/_cell/resources` locally and `/spaces/{space_id}/resources` in the cloud. Append `/{resource}/{action}` for shared data or structural changes. Append `/users/{realm_id}/{user_id}/{resource}/{action}` or `/workspaces/{realm_id}/{workspace_id}/{resource}/{action}` for one target. The cloud directories at `/users/list` and `/workspaces/list` accept a POST with optional `realm_id`, the matching `user_id` or `workspace_id`, `query` and top-level pagination fields. Append `/config/{action}` for configuration. Prefer the CLI for session access.

- Ordinary operations accept JSON via POST.
- POST `read_stream` with JSON to receive raw bytes.
- PUT `write_stream` with query parameters and a raw byte body. JSON CLI commands don't forward binary streams.

For failures, inspect `status`, `name`, `message`, `data` and the request ID. A `done` receipt only confirms the management step. Verify the action's required result, target, version or upload ID and each batch item. A rejected or malformed result cannot confirm the intended change. Keep the operation ID. Honor `Retry-After` for safe retries. A numeric platform delay is available as `data.retry_after_secs` in CLI and resource errors. HTTP 413 `FILE_TOO_LARGE` requires a smaller file. HTTP 429 `FILE_QUOTA_EXCEEDED` identifies the exhausted allowance in `data.quota`. On `FILE_BUDGET_CHANGED` or `FILE_USAGE_UNAVAILABLE`, check the original operation or upload before making a new request. A 404 can indicate a missing resource. A 409 signals a conflict and a 412 signals a version mismatch. If you receive `OUTCOME_UNKNOWN`, check the original result.

| Task | Guide |
| --- | --- |
| Choose a storage model | [Resource selection](#resource-selection) |
| Implement orders, TTL, snapshots, document edits, uploads, configuration and migrations | [Nine examples and expected results](#resource-examples) |
| Declare a table name, composite key or index in Rust | [Table models](#table-model) |
| Filter by four columns, join three tables or skip totals | [Order and line item queries](#tables-query-example) |
| Use WIT, local tools, errors and streams | [SDK, WIT and Cell API](#resource-interfaces) |
| Generate and verify code with a coding agent | [Check the target version](#resource-code-generation) |

**Cells in a Space trust one another and share data by default.** If `checkout` writes orders, KV entries, documents and invoice files, `reports` in the same Space can read and write them by table name, key, collection name or path. Adding a Cell requires no per-resource bindings, storage keys or grants.

Use separate Spaces for mutually untrusted code. Use User data scope for private application accounts and Workspace data scope for teams. The host determines the Space independently of request parameters. The application must still authorize each user to access an order or download an invoice.

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn read_logo_and_profile(id: &str) -> resources::Result<(resources::FileInfo, Value)> {
    let profiles = resources::open(Model::Documents, "profiles", Some(&json!({}))).await?;
    let profile = profiles.get(id).await?;
    let logo = resources::files().stat("branding/logo.svg").await?;
    Ok((logo, profile))
}
```

Use `None` to require an existing table or collection and `Some(&schema)` to create it if missing. A handle carries the resource identity and schema view. Table and collection names occupy separate namespaces, as do standard and capacity KV keys. Row and document IDs identify records. Authorization comes from the verified request context.

<a id="resource-selection"></a>

### Choose a resource

Examples · [Count views and reserve an expiring offer](../examples/checkout/README.md#ex-data-02)

| Resource | Purpose | Examples | Key behavior |
| --- | --- | --- | --- |
| Variables | Change settings independently of releases | Feature flags, upstream URLs, thresholds | Each request sees a complete snapshot. Best for infrequent changes. |
| Secrets | Control access to sensitive values | Payment keys, external API tokens | Management and value access have separate permissions. Cell manages encryption and key rotation. |
| Standard KV | Update small values by key | Caches, counters, short-lived markers | Atomic operations on one key, conditional writes and TTL. |
| Capacity KV | Store large objects and snapshots | JSON exports, computation results, archives | Whole-value or streaming replacement, second-level expiry and relaxed listings. No conditional writes or increments. |
| Tables | Enforce structure and relationships | Orders, inventory, users, ledger entries | Schemas, unique keys, references, joins, exact values and transactions. |
| Documents | Read and edit flexible JSON by ID | Preferences, drafts, third-party payloads | Literal keys, nested updates and atomic patches. |
| Files | Track files by path through upload and publication | Images, attachments, downloadable reports, direct uploads | Streams, metadata, conditional publication, repeatable confirmation and recovery. |

Use capacity KV for large JSON that you read and write as a whole. Use Documents if you frequently edit internal paths. For filenames, upload sessions and controlled downloads, choose Files. Enforce unique emails, order numbers and referential integrity in Tables. A client-side lookup followed by a write leaves a race.

<a id="config-by-key"></a>

### Read Variables and Secrets by key

Examples · [Resolve Variables, Secrets and empty overrides](../examples/checkout/README.md#ex-data-01)

Configuration suits settings read by many requests and changed infrequently by administrators or authorized tools. Both Variables and Secrets store strings. The host injects a complete snapshot into the Cell's isolated WASI environment. The SDK's `config` module reads standard environment variables. Once you configure a key for a Space or Cell, you can use it without repeating its name or classification in `cell.json`.

Each refresh loads shared and Cell-specific values from one snapshot and switches the merged configuration as a unit. Each request sees a single version. New and dynamically selected keys work after a full refresh without repackaging or redeploying. The host reports authorization, loading, decryption and environment setup failures separately from missing keys. SDK reads use the same values as direct environment access without extra WIT or remote requests.

| SDK call | Behavior |
| --- | --- |
| `config::get(key, default) -> String` | Returns the default only for a missing key. Leaves stored configuration unchanged. |
| `config::require(key) -> Result<String, config::Missing>` | Reports a missing key by name without exposing secret values. |

Both preserve empty strings. `require` checks presence only. Validate format, ranges and nonempty values in your application. `get` returns a `String` directly.

```rust
use cell_sdk::config;

fn payment_endpoint() -> Result<(String, u64), &'static str> {
    let url = config::require("PAYMENT_URL").map_err(|_| "Missing PAYMENT_URL")?;
    let timeout_ms = config::get("TIMEOUT_MS", "3000")
        .parse().map_err(|_| "Invalid TIMEOUT_MS")?;
    Ok((url, timeout_ms))
}
```

Use Variables for ordinary settings and Secrets for sensitive data. Set secrets through Cell management tools. Keep only the key names in source and examples. Encode numbers, booleans and JSON as strings. A malformed `TIMEOUT_MS` fails parsing even when a default exists.

A Cell can override a shared `PAYMENT_URL`. The host merges only that Cell's entries with the Space's shared values. A stored empty string takes precedence. The application gets the complete version for that request.

| Change | Result |
| --- | --- |
| Omit a value in an update | Preserve its value and classification. |
| Save an empty string | Override any inherited value with an empty string. |
| Save the text `"null"` | Store the four characters `null`. |
| Submit JSON null, a number, boolean, object or array | Reject the input. Encode the value explicitly as a string. |
| Delete a configuration entry | Remove it from that source and reevaluate inheritance. |
| Update a URL and secret in one batch | Commit or reject the entire batch. |
| Save successfully | The change is durable. Check separately which version each running instance has loaded. |

To rotate a shared `PAYMENT_URL` together with a Cell-specific `PAYMENT_TOKEN`, update both sources in one batch. After the switch, new requests use both new values and in-flight requests keep both old values.

Hosted replicas cache complete snapshots for two seconds. A failed refresh blocks execution until a complete snapshot is available. Cell handles storage encryption, key wrapping and platform access credentials. If your application needs end-to-end encryption, define its requirements separately and use established encryption libraries.

When `WELCOME_BANNER` is missing, the example returns `Welcome`. Saving an empty string returns an empty string. Deleting a Cell override reveals the shared value if available. With no inherited value, `get` uses its default and `require` reports a missing key. Never save a masked secret placeholder as its value. Local and cloud settings follow the same rules. See the [configuration walkthrough](#config-local-cloud-example).

### Standard KV

Choose standard KV for independently updated values. A prefix such as `jobs/job-42/` helps list related keys without creating a container or permission boundary. Use atomic `incr` for counters. A read, increment and overwrite can lose concurrent updates.

```rust
use cell_sdk::resources::{self, SetOptions};
use serde_json::Value;

async fn finish_job(key: &str) -> resources::Result<Option<Value>> {
    let state = resources::kv();
    let Some(old) = state.get_entry::<String>(key).await? else {
        return Ok(None);
    };
    let options = SetOptions {
        if_version: Some(&old.version),
        keep_ttl: true,
        ..SetOptions::default()
    };
    state.set_with(key, "finished", options).await.map(Some)
}
```

Use conditional creation to write only when absent and an expected version to update what you read. Ordinary `set` replaces the whole value. Versions are opaque and change even for a write of the same value or a TTL change. On conflict, reevaluate the state before retrying.

For nullable text, `resources::kv().get::<Option<String>>(key).await?` returns `None` for a missing key, `Some(None)` for stored JSON null and `Some(Some(text))` for text. A type mismatch produces a decoding error. Use `get_entry` when you also need the version.

Expired entries disappear from reads and listings even if physical cleanup runs later. TTL provides no event notification. Avoid tying entitlements or inventory changes to physical deletion. Ordinary batches do not provide transactions.

An in-progress marker reduces duplicate work but can expire, and a payment may succeed even if its response is lost. For financial operations, keep an operation ID, use the provider's idempotency support and retain a verifiable record. See [Orders](#orders).

### Capacity KV

Store complete results under keys such as `reports/2026-12-12/sales.json`. Ordinary and streaming operations access the same bytes. Each overwrite can specify a TTL in seconds. Omitting it clears any previous deadline. The last complete write to take effect wins. Include a run ID in the key to keep separate results.

**TTL starts when a large upload is initialized.** With `ttl_seconds: Some(3600)`, an upload started at 10:00 and completed at 10:20 expires at 11:00. Pauses and retries count against the hour. Completion at or after 11:00 leaves the key immediately unreadable, even if a listing still shows it.

```rust
use cell_sdk::resources;
use serde_json::Value;

async fn snapshot(key: &str, chunks: impl Iterator<Item = Vec<u8>>) -> resources::Result<Value> {
    let mut writer = resources::capacity().write_stream(key, Some(3600)).await?;
    for bytes in chunks {
        writer.send(&bytes).await?;
    }
    writer.finish().await
}
```

- **Reads respect the expiry second.** From that second, `get`, `read_stream` and `stat` report a missing key. Use `stat` to inspect size and optional expiry without reading the body. Streaming supports backpressure without loading a complete byte array or JSON tree.
- **Listings return candidates.** Cloud cleanup runs asynchronously by day, and local cleanup may also lag. `list` pages through keys and summaries by prefix and can include expired objects. Read each key to confirm availability. Even if all reads fail to find data on a page, check the continuation token.
- **Writes replace whole objects.** Capacity KV has no service version, conditional creation, versioned overwrite or conditional deletion. Use standard KV for conditional updates to small values or Files for concurrent file edits.

If a write disconnects, the outcome can remain unknown. Later absence or a different value doesn't prove the write failed. For durable upload sessions with recoverable results, choose Files.

### Tables

Use Tables for structured data with uniqueness or relationship constraints. Reuse compatible schemas. Review differences and apply explicit changes when the model changes. Routine CRUD leaves the schema intact.

<a id="table-model"></a>

#### Declare table names and constraints in Rust

Several shops can share one order table. The public SDK uses `resources::TableModel`, `NAME` and `schema()`. Here is the customer and order relationship used by `examples/checkout/src/tables.rs`. Choose an explicit, stable table name. The primary key allows one order number per shop.

Each primary key, unique key or index accepts **1 to 16 fields** in declaration order. Encoded keys can occupy up to 1,500 bytes. Each table allows three indexes on Free and six on Pro or locally, including the primary key. Avoid adding an ordinary index whose fields duplicate another key or form its leading prefix. After a downgrade, existing indexes remain usable. Remove excess indexes before adding more.

```rust
use cell_sdk::resources::{self, Ref, TableModel};
use serde_json::{json, Value};

struct Customer;
impl TableModel for Customer {
    const NAME: &'static str = "checkout_demo_customers";
    fn schema() -> Value {
        json!({"primary":["code"],"fields":{
            "code":{"type":"string"},"name":{"type":"string"}
        }})
    }
}

struct Order;
impl TableModel for Order {
    const NAME: &'static str = "checkout_demo_orders";
    fn schema() -> Value {
        json!({"primary":["shop_id","order_no"],"fields":{
            "shop_id":{"type":"string"},"order_no":{"type":"string"},
            "customer":{"type":"reference","table":Customer::NAME},
            "status":{"type":"string"},"created_at":{"type":"timestamp"}
        },"indexes":[{"name":"recent",
            "fields":["shop_id","customer","status","created_at"]}]})
    }
}

async fn insert_order(code: &str, number: &str) -> resources::Result<Value> {
    let customers = resources::open_table::<Customer>().await?;
    let customer = customers.call("get", json!({"key":{"code":code}})).await?;
    let orders = resources::open_table::<Order>().await?;
    orders.insert(json!({
        "shop_id":"shop-1","order_no":number,
        "customer":Ref::<Customer>::from_record(&customer)?,
        "status":"paid","created_at":"2026-12-12T10:00:00Z"
    })).await
}
```

Create the referenced table first during setup with `resources::open_or_create_table::<Customer>().await?`, then create the order table. Use `open_table` when serving a request that requires a prepared model. A missing customer prevents insertion. A duplicate business key raises a conflict. To update selected fields on conflict, use the `upsert` action with `conflict_target: "primary"`, `values` and `changes`. The checkout seed uses this inside a transaction so that rerunning it preserves the example's row count.

An upsert returns `matched_key: null` on insertion. When it updates an existing row, `matched_key` lists the columns of the unique key in your selected view. Check all of them, allowing for explicit edits to a key. On a single-row result, `normalized` identifies any supplied values returned in canonical form, for example `{"price":"decimal","seen":"timestamp"}`. The other possible conversion is `reference` to a canonical UUID. Ordinary strings and JSON must match exactly. In particular, `"0001"` and `"1"` are different product codes.

<a id="tables-query-example"></a>

#### Query customers through orders and orders through line items

Examples · [Join tables and compare two pagination modes](../examples/checkout/README.md#ex-data-04)

Run `POST /orders/seed` from [the checkout example](#resources-live) to create a customer, order and three lines. The `recent` index uses equality on shop, customer and status followed by a range on the creation timestamp. The detail query follows two references without doing a separate lookup per line. Use the alias for the joined field in both filters and projections.

```rust
use cell_sdk::resources::{self, Model, Page, Pos};
use serde_json::{json, Value};

async fn lines(page_index: u64) -> resources::Result<Page<Value>> {
    let lines = resources::open(Model::Tables, "checkout_demo_lines", None).await?;
    lines.browse(json!({
        "joins":[{"field":"order_ref","as":"parent"},
                 {"from":"parent","field":"customer","as":"buyer"}],
        "filter":[{"field":"parent.shop_id","op":"eq","value":"shop-1"},
                  {"field":"parent.order_no","op":"eq","value":"web-0042"}],
        "select":["line_no","product","parent.order_no","buyer.name"],
        "pos":Pos { page_index, page_size:2, order_by:vec!["line_no.asc".into()] }
    })).await
}
```

For an exact count, give the same query object to `handle.query(args).await?` on a table. For documents, the equivalent counted operation is `handle.call("list", args).await?`. `handle.browse(args)` works on both. It sets `no_total: true` and returns `Page<Value>`. Read joined values from `item.joins.parent.values` and `item.joins.buyer.values`. In this dataset the first page contains two lines with `has_more=true`. The next contains the last line with `has_more=false`.

[Page indexes](#pagination) start at zero. In counted mode, three line items at two per page yield `total_items=3` and `total_pages=2`. Totals refer to the result rows after joining and filtering.

The server breaks ties consistently. Rows and totals, or rows and the continuation flag, come from the same snapshot within each request. Data can change between requests. Skipping totals still incurs the cost of filtering, joins, sorting and skipping earlier pages.

For changes that must commit together, use a supported atomic batch or transaction. Keep interactive transactions short. Handle user prompts, external payments and large uploads outside the transaction. Check the supported Tables and Documents operations before combining them.

Express a rename explicitly as `old_name -> new_name` to preserve field identity. Removing a field from a model leaves the stored field intact. Check indexes, unique keys, references and compatible views before retirement. A retired field name remains reserved in that table. Rolling back code cannot restore cleaned-up data. See [Schema evolution](#evolution).

### Documents

Use Documents to store flexible JSON by ID and edit individual paths. Keep documents within 121 levels of objects and arrays, including paths created by an edit, so they fit in a batched list response. Objects preserve their keys and values, including nested arrays. Formatting and key order can change. Use Tables for field filters, custom sorting, indexes and joins.

```json
{
  "status": "draft",
  "customer": {"id": "c-1", "name": "Lin"},
  "total": "199.90",
  "notes": "Call before shipping",
  "vendor.code": "A17"
}
```

Use `["customer", "id"]` for nested `customer.id` and `["vendor.code"]` for the literal key containing a dot. Here `total` is a JSON string. Use Tables for orders that need numeric constraints on amounts.

A `patch` updates top-level properties. Setting `customer` to `{"name":"Qin"}` replaces the entire nested object, including its ID. To keep the ID and other properties, set the path `["customer","name"]` atomically. Null is a value. To remove a field, use an explicit removal. Patching a missing document does not create it.

Different documents can be updated concurrently. Supply the expected version to detect competing edits on the same document. For frequently updated summaries, consider independent documents or a summary you can rebuild. Small patches reduce transfer size, though updating a large JSON body still takes work.

List documents in ID order with `list`. Use `pos.order_by` with `["id.asc"]` or `["id.desc"]`, and `no_total: true` when you only need the next page indicator. Use `count` for the number of documents in the current scope.

<a id="file-access"></a>

### Files

Examples · [Read and replace a file conditionally](../examples/checkout/README.md#ex-data-07)

Use Files for small attachments and images. A path such as `invoices/order-42.pdf` is relative and at most 1,024 UTF-8 bytes. Use nonempty segments. Avoid backslashes, control characters, `.` and `..` segments. A prefix conveys no permission. Verify the current user and the user's right to access the record before returning a body or issuing a PUT.

#### Publish a file

Choose `if_absent: true` to create a new path or `if_version` to replace a version you reviewed. The service checks the condition before transfer and at publication. A conflict returns HTTP 412 with `VERSION_CONFLICT`. Check `data.current_version` before deciding how to proceed. With neither condition, the last successful publication wins and can recreate a deleted path.

```rust
use cell_sdk::resources::{self, FileWriteOptions};

async fn create_note(text: &[u8]) -> resources::Result<resources::FileInfo> {
    let options = FileWriteOptions {
        size: Some(text.len() as u64),
        content_type: Some("text/plain"),
        if_absent: true,
        ..Default::default()
    };
    let mut writer = resources::user()?.files().write_stream("note.txt", options).await?;
    for bytes in text.chunks(64 * 1024) {
        writer.send(bytes).await?;
    }
    writer.finish().await
}
```

A stream has no upload ID. A disconnected write can still have committed. Check the original state before deciding whether to write again. For browser or Mini Program input, prefer a [fixed-length direct upload](#file-upload). Keep the chosen ID and use the original scope to check its publication.

#### Serve a download or a private preview

```rust
use cell_sdk::{resources, Response};

async fn download_note(version: &str) -> resources::Result<Response> {
    let file = resources::user()?.files().read_stream("note.txt", Some(version)).await?;
    file.into_response()
}
```

Use `None` to read the current version. The reader's `snapshot()` returns the exact size, content type, ETag and version of the selected bytes. Call `next_chunk().await` to process chunks **or** `into_response()` to forward the unread body once. The P3 host streams it without collecting the whole file in Wasm. It sends `Content-Length`, `Content-Type`, `ETag` and `X-File-Version`. The SDK defaults to a private, non-cacheable attachment with MIME sniffing disabled.

Use a dedicated authenticated GET route. Keep untrusted HTML, SVG and other active content as attachments. For a preview, allow only the raster formats your application accepts. Use an image element, release the object URL when the view closes and treat the uploaded type as untrusted. Downloads and previews pass through your handler. No storage read URL is returned.

#### Connect a browser or Mini Program

The private `examples/checkout` service exposes `POST /files` for the four upload actions and `GET /files/{name}` for a download. These are application routes. Checkout stores each signed-in user's files separately and accepts a single safe filename. Keep the Cell secret on your server and add it only to these exact routes on the trusted runtime. Use the [JavaScript adapter](#application-identity) and the server example in `crates/cell-sdk/js/README.md`. Never expose the rest of Checkout to make file calls public.

```js
// browser is a signed-in webClient. Store the ID before the first network request.
const upload_id = crypto.randomUUID()
const file = document.querySelector('input[type="file"]').files[0]
const { body: info } = await browser.upload("checkout", "/files", {
  file, path: "photo.png", upload_id, content_type: "image/png"
})
const { body: blob } = await browser.download("checkout", "/files/photo.png", {
  query: { if_version: info.version }
})
const preview = URL.createObjectURL(blob)
const image = document.querySelector("img")
image.onload = image.onerror = () => URL.revokeObjectURL(preview)
image.src = preview
```

`upload()` defaults to create-only and sends the bytes once. Use `if_version` for edits. Allow PUT from your application origin in storage CORS and restrict `uploadOrigins` to trusted origins. Send the raw body without Cell credentials or cookies. The browser receives a Blob. For a versioned download, the client checks HTTP 200, the exact length, the ETag and the selected file version. Read `size`, `version` and `etag` on the download result when the endpoint returns file metadata. Mini Programs use an ArrayBuffer in each direction and require exact, registered upload origins without redirects. Call a dedicated session-protected file service from the Mini Program.

`request()` handles JSON, `download()` handles binary responses. Preserve `status`, `requestId`, `retryAfter` and `uploadId` when available. With a lost reply, inspect the ID using `request()` and `{method:"POST", data:{action:"status",upload_id}}`. Do not automatically repeat the PUT. See [limits and metering](#hosted-http-limits).

### Combine resources

Choose one authoritative source for each fact. For example, keep orders in Tables, flexible notes in Documents, PDFs in Files and rebuildable task progress in standard KV. Give each copy a clear purpose and source for rebuilding. Keep the payment status in one place.

File uploads, external payments and database transactions commit independently. Use verifiable operation IDs, explicit intermediate states and recovery paths. Define which steps must be atomic and how your application handles uncertain results.

<a id="resource-examples"></a>

## Resource examples and design patterns

Examples · [Stream capacity KV and follow a sparse cursor](../examples/checkout/README.md#ex-data-03) · [Edit a nested document under a version guard](../examples/checkout/README.md#ex-data-06)

These nine scenarios use the public SDK. Run the [checkout example](#resources-live) in an isolated project to inspect the results. Each Rust block is checked independently against the SDK for `wasm32-wasip2`. The compiled component in `examples/checkout` also exercises the host calls and recovery paths.

### 1. Choose a resource for each part of an application

Consider a store that takes orders and generates reports.

| Data | Resource | Why |
| --- | --- | --- |
| Payment endpoint and token | Variable and Secret | Read both from one configuration snapshot. Keep the token out of responses and logs. |
| Customers, orders and stock | Tables | Enforce unique order numbers, customer references and conditional stock updates. |
| Customer surveys and preferences | Documents | Preserve nested JSON and update individual paths. |
| Progress of a report job | Standard KV | Rebuild progress if needed. Use a TTL to expire it. |
| Complete report snapshots | Capacity KV | Read a result by key, either in full or as a stream. |
| Invoices in PDF format | Files | Publish and download files by path and recover interrupted uploads. |

All of these resources belong to the current Space. The application defines its own keys, such as `order-42`, independently of any internal Space, table or collection ID. Cells in the same Space can share order data. Each application checks whether the user may access a particular order.

<a id="orders"></a>

### 2. Prevent duplicate orders and overselling

Examples · [Reserve once and roll back incomplete orders](../examples/checkout/README.md#ex-data-05)

In the single-shop checkout example, `checkout_orders` has a unique `order_no`. The [multi-shop model](#table-model) uses a composite key instead. Seed the customer and insert an inventory row with `sku="demo"` and `qty=5` before reserving two units. The caller supplies a customer record ID obtained from the authorized customer lookup.

```rust
use cell_sdk::resources;
use serde_json::{Value, json};

async fn reserve(order_no: &str, customer_id: &str) -> resources::Result<Value> {
    resources::atomic(&[
        json!({"resource":"tables","action":"insert","body":{
            "name":"checkout_orders","values":{
                "order_no":order_no,"customer":customer_id,"sku":"demo"}}}),
        json!({"resource":"tables","action":"update","body":{
            "name":"inventory","key":{"sku":"demo"},
            "increment":{"qty":-2},"required":true,
            "filter":[{"field":"qty","op":"gte","value":2}]}})
    ]).await
}
```

The conditional update must affect a row. If the SKU is missing or fewer than two units remain, `required: true` aborts the batch, including the earlier insert. `POST /orders/reserve` performs the same transaction with typed table handles.

| Test | Expected result |
| --- | --- |
| Submit one valid order | Three units remain and one order exists. |
| Repeat the same order number | The unique constraint fails and the second stock change rolls back. |
| Request more than the remaining stock | The entire batch fails. No order succeeds without a stock deduction. |
| Reset stock to two. Submit two concurrent orders for two units each with different order numbers. | One order succeeds and stock reaches zero. The failed order leaves no record, index entry, unique key or reference. |
| Insert the order first, then require a deduction for a missing SKU | The update matches zero rows. The entire batch rolls back, including the insert. |
| Reference a missing customer | The batch fails without leaving a dangling reference. |
| Lose the commit response | Keep the outcome unconfirmed and look up the order number before retrying. |

When an order exists, compare its customer, items and other key request fields with the original request. A single lookup that finds nothing can race with a commit still in progress. A safe retry here reuses the same order number, relies on the unique constraint and rolls back the whole batch on conflict. If the application can delete or reuse order numbers, provide another way to verify the original operation. Only APIs that explicitly support replay can return the original result.

Call the payment provider outside the transaction. Use the order or payment operation ID as the provider's idempotency key and store a verifiable payment state in Tables. A short-lived standard KV marker can save work. After expiry or a disconnect, reconcile the order and payment records with the provider's result. A local transaction cannot make the external charge atomic.

### 3. Count events and create expiring markers

```rust
use cell_sdk::resources::{self, SetOptions};
use serde_json::Value;

async fn count_start() -> resources::Result<Value> {
    resources::kv().incr("metrics/export_started", 1).await
}

async fn claim_job(worker_id: &str) -> resources::Result<Value> {
    let options = SetOptions {
        if_absent: true,
        ttl_seconds: Some(300),
        ..SetOptions::default()
    };
    resources::kv().set_with("jobs/run-42/worker", worker_id, options).await
}
```

Independent counters can use separate keys. In the checkout example, `cell invoke -X POST /views --body-json '{"sku":"book"}'` increments only the book's counter. Omit `sku` to increment the shared counter. Keep a single atomic operation for a balance, a stock check or any other invariant that must hold across writers.

If two requests each add one to a missing counter, the final count is two. The service performs the increment atomically. If two workers try to create the same marker, only one succeeds. A worker can create it again after it expires. This example chooses 300 seconds for the job.

A worker can outlive its marker. A TTL alone cannot prevent that worker from acting after a new worker takes over. For effects that must happen only once, check the current operation ID and state before acting.

| Operation | Result |
| --- | --- |
| Store JSON `null` | `get_entry` returns an entry with `value=null` and a version. |
| Read a missing or expired key | `get_entry` reports no entry. |
| Update version `a` successfully | The service returns version `b`. |
| Write again using `a` | The condition fails and `b` remains current. |
| Write the same value or change the TTL | The service returns a new version. |

### 4. Stream large snapshots and follow pagination

Save the full JSON output of a computation, then process the reports still available under `reports/`.

```rust
use cell_sdk::resources;
use serde_json::Value;

async fn report_page(after: Option<&str>) -> resources::Result<Value> {
    resources::capacity().list("reports/", after, 20).await
}

async fn report_size(key: &str) -> resources::Result<usize> {
    let mut reader = resources::capacity().read_stream(key).await?;
    let mut bytes = 0;
    while let Some(chunk) = reader.next_chunk().await? {
        bytes += chunk.len();
    }
    Ok(bytes)
}
```

Take `next` from the listing and pass it unchanged as `after`. Listing returns candidate keys without downloading their values. A candidate can expire before its read. Skip only a confirmed missing entry. Propagate permission, transfer and service failures. See `examples/checkout/src/recipes.rs` for the full loop across requests.

Suppose both keys on the first page have expired and still appear in the list. Both reads report missing entries. Follow the cursor anyway to reach valid reports on the second page. Stop only at the explicit end signal. Pages may reflect changes made while you iterate.

If a write disconnects, a subsequent missing key is inconclusive. The write may have succeeded before the key expired or someone deleted it. Keep the outcome unconfirmed or provide application-level verification. Use Files when you need to recover the original publication receipt.

### 5. Edit JSON documents by path

Start with this document in the `drafts` collection.

```json
{"status":"draft","customer":{"id":"c-1","name":"Lin"},"total":199.9,"notes":"first","vendor.code":"A17"}
```

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn change_notes(id: &str, version: &str) -> resources::Result<Value> {
    let drafts = resources::open(Model::Documents, "drafts", None).await?;
    drafts.call("update", json!({
        "id":id, "if_version":version, "patch":{"notes":"approved"}
    })).await
}
```

The service returns a new version with updated notes and preserves the other top-level fields.

| Operation | Result |
| --- | --- |
| Set `notes=null` | The field exists with a null value. |
| Remove `notes` | The field is absent. |
| Set `customer={"name":"Qin"}` | The entire object is replaced, so `id` disappears. |
| Set `["customer","name"]` to `"Qin"` using `set` | Only the name changes. The ID stays intact. |
| Include `["customer","name"]` in `remove` | Only the name disappears. The ID stays intact. |
| Patch a missing document ID | The service reports a missing document without creating one. |
| Supply a stale version | The entire patch fails with a conflict. |

To edit only the nested name, specify the path. Include the expected version if the edit depends on what you last saw.

```rust
use cell_sdk::resources::{self, Model};
use serde_json::{json, Value};

async fn change_customer(id: &str, saved_version: &str) -> resources::Result<Value> {
    let drafts = resources::open(Model::Documents, "drafts", None).await?;
    drafts.call("update", json!({
        "id":id, "if_version":saved_version,
        "set":[{"path":["customer","name"],"value":"Qin"}]
    })).await
}
```

On conflict, compare the current document with the intended change before deciding how to proceed.

Use `["vendor.code"]` for the literal key containing a dot and `["customer","id"]` for a nested key. A string such as `"199.90"` has a different type from the number `199.9`.

<a id="file-upload"></a>

### 6. Recover concurrent uploads to the same path

Examples · [Upload directly and check a private receipt](../examples/checkout/README.md#ex-data-08)

Assume `branding/logo.svg` is at version `v10`. The version numbers below are labels for this example. Real versions are opaque.

```rust
use cell_sdk::resources::{self, UploadOptions, UploadReceipt, UploadTicket};

async fn start(upload_id: &str, version: &str, size: u64) -> resources::Result<UploadTicket> {
    let mut options = UploadOptions::new(size);
    options.if_version = Some(version);
    resources::files().create_upload("branding/logo.svg", upload_id, options).await
}

async fn complete(upload_id: &str) -> resources::Result<UploadReceipt> {
    resources::files().complete_upload(upload_id, Some("branding/logo.svg")).await
}
```

Match `UploadTicket::Ready` for a temporary upload address and Unix `expires_at`. PUT exactly the specified bytes, including zero for an empty file. Call `complete_upload` after the PUT succeeds. If you receive `UploadTicket::Published`, use `result` and skip the PUT. In Rust, `UploadReceipt` contains `upload_id` and `file`. In JSON the fields of `file` appear at the top level. Use `status(upload_id)` to inspect `uploading`, `published`, `aborted` or `expired`. A published status includes `result`. To cancel an unfinished transfer, use `abort_upload(upload_id, Some(path))`. The PUT expires within 15 minutes. Repeating confirmation within one hour of publication returns the original receipt even after a replacement.

Generate and retain a fresh UUID for `upload_id` before starting. Give the signed URL only to the authorized transfer client. Keep the URL out of logs and agent tool output.

```mermaid
sequenceDiagram
    participant A as Upload A
    participant B as Upload B
    participant P as Cell Files
    A->>P: Start A against v10
    B->>P: Start B against v10
    B->>P: Complete B after transferring bytes
    Note over P: Publish v11 and record B's result
    P--xB: Success response lost
    A->>P: Complete A
    P-->>A: Conflict, current version v11
    B->>P: Confirm B using the original ID
    P-->>B: Original success at v11
    Note over P: A separate upload publishes v12
    B->>P: Confirm B again
    P-->>B: Original result v11, path stays at v12
```

| Status of the original upload | Action |
| --- | --- |
| Confirmed success | Accept the original receipt. Use `stat` separately to check the current path version. |
| In progress or unconfirmed | Keep the ID, show the current status and check again. |
| Confirmed uncommitted and resumable | Continue using the same ID and conditions. |
| Conflict | Report it. If you decide to overwrite, inspect the current state and explicitly start a new operation. |
| Canceled or expired | Start a new upload only if the user still wants to publish. |

A completed byte transfer, a visible object or a single missing result cannot establish the outcome of publication. The original operation may still be committing. Keep the upload ID until you can verify the outcome. An aborted upload can be inspected for five minutes. Reuse it only for the original target and intent.

Store the durable ID separately from credentials. Each status or completion request checks the Space and operation ownership. A WIT handle can expire at the end of a request, so use the stable operation ID for recovery across requests. If cancellation wins the race, publication stops. Canceling after publication leaves the result intact. Keep temporary URLs out of logs. Resume interrupted transfers only while the returned capability is valid and the storage service supports resumption at that point.

<a id="config-local-cloud-example"></a>

### 7. Resolve configuration locally and in the cloud

The `checkout` Cell in Space `shop` reads a payment endpoint, a token, a welcome banner, a promotion label and a timeout. Follow the [checkout example](#resources-live) to run locally. To reproduce the cloud behavior, use test settings in your own Space.

<a id="checkout-config"></a>

#### Prepare a local project

Once the CLI and build dependencies are available, create a private `.env` file in the project.

```dotenv
PAYMENT_URL=http://127.0.0.1:18090/mock-payment
PAYMENT_TOKEN=local-test-token
WELCOME_BANNER=
TIMEOUT_MS=1000

# Leave PROMO_LABEL unset.
```

This example assumes a local mock on port `18090`. Choose an available port for your test. The token is synthetic. A `.env` file carries no Variable or Secret metadata, so treat the entire file as private. Keep it out of source control and packages. Obtain real secrets from an authorized source. Where configuration includes a kind, preserve it rather than guessing from the key.

The project only needs its settings in `cell.json`. You can omit the configuration keys.

```json
{
  "name": "checkout"
}
```

Check that every value in `.env` is safe for this application to read, then select it explicitly from the project directory.

```sh
cell dev --env-file .env
```

Cell injects the complete local string snapshot into an isolated WASI environment. You can run without a cloud account, Space or credentials. Missing values and local failures never trigger a cloud lookup. The checkout example only validates payment settings. If you want to test a payment request, use the local mock configured above. Without an explicit file selection, older projects retain their existing declaration filters.

#### Configure the Space and the Cell

Use the Cell management interface to save shared settings for the Space and overrides for the Cell.

| Key | Kind | Space `shop` | Cell `checkout` |
| --- | --- | --- | --- |
| `PAYMENT_URL` | Variable | `https://payments.example.com` | Unset |
| `PAYMENT_TOKEN` | Secret | Set, hidden | Override set, hidden |
| `WELCOME_BANNER` | Variable | `Welcome to our store` | Explicit empty string |
| `TIMEOUT_MS` | Variable | `5000` | Unset |
| `PROMO_LABEL` | Variable | Unset | Unset |

The host resolves the configuration before injecting it into the isolated WASI environment for `checkout`. A Cell value wins, even when empty. An absent key inherits its Space value. Only when both sources lack the key does `config::get` use the code default.

Application code can read the effective Secret. The management interface masks it for display. When saving, preserve the existing value or supply a replacement. Never submit the mask itself.

#### Read both environments with one function

The following function reads the current instance's environment. The application requires a nonempty endpoint and token. Errors identify keys without exposing their values.

```rust
use cell_sdk::config;

struct CheckoutConfig {
    payment_url: String,
    payment_token: String,
    banner: String,
    promo_label: String,
    timeout_ms: u64,
}

fn read_config() -> Result<CheckoutConfig, &'static str> {
    let payment_url = config::require("PAYMENT_URL")
        .map_err(|_| "Missing PAYMENT_URL")?;
    let payment_token = config::require("PAYMENT_TOKEN")
        .map_err(|_| "Missing PAYMENT_TOKEN")?;

    // require checks for presence. This application also rejects empty values.
    if payment_url.is_empty() {
        return Err("PAYMENT_URL must not be empty");
    }
    if payment_token.is_empty() {
        return Err("PAYMENT_TOKEN must not be empty");
    }

    let timeout_ms = config::get("TIMEOUT_MS", "3000")
        .parse::<u64>()
        .map_err(|_| "TIMEOUT_MS must be an integer")?;

    Ok(CheckoutConfig {
        payment_url,
        payment_token,
        banner: config::get("WELCOME_BANNER", "Welcome"),
        promo_label: config::get("PROMO_LABEL", "No current offers"),
        timeout_ms,
    })
}
```

Call `read_config` while handling a request. A payment integration would pass the URL and token to its payment client and return only display values to the user. Keep the token out of logs and responses. The same Wasm artifact can run in both environments without embedded Space IDs, Cell IDs or configuration service addresses. `config::get` returns a `String` directly. Handle errors from `require` and numeric parsing in the application.

#### Check the initial results

| Field | Local development | Cloud `checkout` |
| --- | --- | --- |
| `payment_url` | Local mock URL | Space payment URL |
| `payment_token` | Synthetic test value | Cell Secret |
| `banner` | Empty string | Empty string |
| `promo_label` | `No current offers` | `No current offers` |
| `timeout_ms` | `1000` | `5000` |

Defaults apply only to missing keys in a successfully loaded environment. They never write back to `.env`, the Space or the Cell. The host reports authorization, decryption, loading and environment setup failures directly.

#### Test each change independently

Start each row from the initial settings. Read the effective environment after a full refresh. The same missing, empty and default rules apply locally after reloading `.env`.

| Change | Result |
| --- | --- |
| Save an empty Cell banner | `get` returns an empty string, overriding both the shared value and the default. |
| Remove the Cell banner override | `get` inherits `Welcome to our store`. |
| Remove the banner from both sources | `get` returns `Welcome`. |
| Remove only the Cell token override | `require` returns the shared Space Secret. |
| Remove the token from both sources | The function returns `Missing PAYMENT_TOKEN`. |
| Save an empty Cell token | `require` returns an empty string and the application rejects it. |
| Remove the timeout from both sources | `get` returns `"3000"` and the application parses it as the integer `3000`. |
| Save an empty timeout or `abc` | `get` returns the stored string and parsing fails. |
| Save `null` as the banner text | `get` returns the four characters `null`. Configuration values are strings. |
| Set `PROMO_LABEL` to `Weekend offer` | After a full refresh, the application reads the new value without a new key declaration or artifact. |
| Loading, authorization or decryption fails | The host reports the failure even for keys with defaults. |

#### Rotate related settings together

Suppose only `checkout` needs a new payment endpoint and token. Save both overrides atomically in one Cell batch while leaving the shared Space settings intact.

```text
Target: Cell shop/checkout
  PAYMENT_URL:   create the override only if the Cell has no override yet
  PAYMENT_TOKEN: replace the Cell Secret using an authorized input and expected version s1
Result: commit both changes and return the saved versions, or fail the entire batch
```

Use the opaque version returned by the service in place of `s1`. A conflict, denied operation or encryption failure leaves the original settings intact. Supply the Secret through a controlled input. Keep it out of agent context, echoed requests and test evidence. Check which source is effective before changing it. Updating a shared key leaves a Cell override in place.

Request R1 starts with loaded snapshot L1. A successful save confirms persistence. After the full snapshot loads and the host switches to L2, new request R2 uses the new endpoint and token while R1 keeps both old values. In shared mode the host switches pools and drains the old instances. Track saved and loaded versions separately for each instance. No application rebuild is necessary.

Management tools distinguish leaving a setting unchanged, omitting it from an update, saving an empty string and deleting an override. Use an explicit delete to restore inheritance. Submit strings only. JSON null is invalid. Compare `cell resource config list` with the effective values seen by the request, keeping secrets masked.

<a id="evolution"></a>

### 8. Evolve a table while older code still runs

Examples · [Plan, apply and recover a schema change](../examples/checkout/README.md#ex-data-09)

The `tasks` table has a `title` field. New code needs a `summary` field with the same meaning and an optional `priority`.

```text
inspect("tasks") -> current definition S1 and dependencies
plan(source=S1,
     rename title -> summary,
     add optional priority) -> structured plan P
Review compatibility views, constraints, indexes and work on existing data.
apply(P) -> operation E, used to check progress and effective definition S2
Read and write summary through the current view and title through supported older views.
```

Use supported SDK or WIT management operations, or the authorized Cell API. The service assigns field IDs. An explicit rename preserves field identity. Omitting `title` from a model leaves the stored field intact. If someone changes S1 to S1b, the plan conflicts. Inspect the current definition and generate a fresh plan.

A new required field needs a valid default and a backfill for existing data. Account for writes through older views during the compatibility period. To retire `summary`, first end support for affected views, resolve dependencies on indexes, unique keys and references, then remove residual values as planned.

**Retired field IDs and names remain reserved within the same logical table.** After renaming `tasks.title` to `summary`, both names belong to one field. Even after retirement and cleanup you cannot assign either name to another field. Choose a fresh name such as `display_title` for a different meaning. Other tables can still use `title`.

Rolling back application code can cause a structured conflict when an older model tries to reopen `tasks` with a retired field. The error identifies the field. Inspect the current definition and adapt the model. Restarting or clearing a cache cannot restore a retired field or removed data.

If `apply` disconnects, look up operation E or use the supplied recovery identifier before starting another job. Keep definition versions (S1, S2), record versions (d1, d2) and loaded configuration snapshots (L1, L2) separate from SDK, WIT and build versions.

### 9. Use the Cell API during local development

Start `cell dev` in the project, then use `cell resource` in a second terminal to prepare data, inspect models and test conflicts or recovery. These commands use the same local data as the application. They require neither cloud login nor an application request. The [checkout example](#resources-live) reads counters and stock through both the CLI and the SDK.

```text
Local tool -> Cell API
  Current development session, resource type Tables, name orders
  Open or create from the model. Use open only for inspection.
Cell API -> tool
  Check the session and permissions.
  Return a resource handle or definition differences, an error category if needed,
  and a correlation ID.
Tool -> write a test order, query it and try a stale version.
Cell -> read the same order through cell_sdk and compare results and error categories.
```

This illustrates the flow. See the [resource reference](#resources-live) for actual requests, streams and errors. Local tools use the current development session. Access to a cloud Space requires an authorized Cell identity.

A stale write returns a conflict with available version information. A Viewer who tries to read a document body through the management interface receives a permission error. A commit timeout leaves the outcome unconfirmed until verified. Preserve these distinctions in clients. Streams support backpressure and cancellation so a tool can forward a file without buffering it in full. Coding agents can use the same interface.

### Run the nine checkout scenarios

The scenarios below use the `v0.21.0` source and a matching CLI. For exact calls, use the [SDK, commands and parameters](#resources-live) and `examples/checkout/src/` in that kit.

Start a [local session](#resources-live) in a fresh copy of the example. Open another terminal in the same directory. Use dedicated test data because changes persist in the project. See `_cell/openapi.json` for the HTTP contract. You can deploy the same source to an isolated Space.

| Scenario | What to run and verify |
| --- | --- |
| 1. Choose resources | `cell invoke -X POST /orders/seed` creates a customer, an order and three line items in one transaction. Repeating the call still leaves one order with three lines. In `tables.rs`, `Ref::<Customer>::from_record(&customer)?` builds a reference from a table record. The service checks the target table, Space and record's existence. |
| 2. Reserve stock | Prepare stock and submit an order with the commands below. Repeating the order number returns 409 and stock stays at three. If stock is insufficient, the inserted order rolls back. `/order` and `/order/transaction` show two ways to commit a document order and its stock change together. |
| 3. Counters and markers | `cell invoke -X POST /views` increments the counter by one. `cell invoke -X POST /offers` uses `SetOptions` to create a marker conditionally. Repeat within 60 seconds to get 412. |
| 4. Capacity KV snapshots | Run `cell invoke -X POST /snapshots` and wait at least one second. Run `cell invoke -X POST /snapshots/next` to get the first page. Pass each non-null `next` value unchanged as `after`, even if `items` is empty. Stop when `next` is null. Try `/stream` for streaming. |
| 5. Document edits | Run `cell invoke -X POST /drafts` and pass the returned `id` and `version` to `/drafts/edit` as `id` and `if_version`. The city becomes null, the postal code stays intact and the `old` field disappears. Reusing the old version returns 412. |
| 6. File receipts | Send `{}` to `/receipts` to stream a sample receipt. For replacements, include `if_version` from the previous result. Reusing a stale version returns 412. |
| 7. Configuration | Use a [dedicated local file](#checkout-config) or the management commands above. `cell invoke /` returns only display values. Test missing keys, explicit empty strings and restoring inheritance. The example validates payment settings without charging anyone. |
| 8. Schema changes | Run `cell invoke -X POST /tasks/plan` and review the proposed rename and field addition. Only if the status is `planned` and you accept the changes, pass the saved `submission_id` and `expected_version` to `/tasks/apply`. Query `/tasks/status` with the original `submission_id`. Planning again returns `ready` and the retained task data. |
| 9. Cross-check results | Run `cell resource` in the same project to access local data. Check stock and both pagination modes with the commands below. For deployed data, use `--cloud --space <SPACE>` and an authorized member session. |

The examples use POST for writes. Supply parameters as a JSON object with `--body-json`. Run the following after scenario 1.

```sh
cell invoke -X POST /inventory
cell resource tables insert --input - <<'JSON'
{"name":"inventory","values":{"sku":"demo","qty":5}}
JSON
cell invoke -X POST /orders/reserve --body-json '{"order_no":"web-0042"}'
cell resource tables get --input - <<'JSON'
{"name":"inventory","key":{"sku":"demo"}}
JSON
cell invoke -X POST /orders/report --body-json '{"page_index":0}'
cell invoke -X POST /orders/report --body-json '{"page_index":1,"no_total":true}'
cell invoke -X POST /orders/report --body-json '{"page_index":0,"no_total":false}'
```

Both `/inventory` and `/orders/report` return `has_more` by default. Pass `"no_total": false` to request `total_items` and `total_pages`. Avoid issuing a separate count on every page or starting the same count again while a request is pending.

In the report, `orders` filters orders using a four-column index and joins customers. The `lines` query joins line items to customers through orders. Standard pagination returns three rows across two pages with a page size of two. Without totals, the second page has one row and `has_more` is false. The service enforces the unique order number and deducts stock. If the response is lost, use the original order number and request details to verify the outcome.

<a id="resource-interfaces"></a>

## Resource access through cell_sdk, WIT and the Cell API

Examples · [Read a counter via asynchronous WIT and a bounded timer](../examples/wit-counter/README.md#ex-dev-08)

| Interface | Use it for | What you work with |
| --- | --- | --- |
| `cell_sdk` | Rust application code running in a Cell | Typed models, resource handles, application values and operation results |
| Versioned asynchronous WIT | Component bindings between a guest and its host, including other guest languages | Values, errors, handles, asynchronous results and stream lifetimes |
| Cell API | Local scripts, debugging tools, test data and integration tests | Authorized resource operations without running the application's Wasm entry point |

The SDK and Cell API share models, queries, constraints, transaction rules, TTL behavior and upload recovery semantics. Web, CLI and development tools use the current member's role. For instance, a Viewer can inspect a table definition but cannot read order contents. Deployed code uses resources in its Space. Changing the deployer's role affects that person's subsequent management actions.

### Resource names, versions and operation IDs

Check the handbook and public types for your version to see which queries and transaction combinations are supported. Use the runtime context and resource lists to identify the environment, Space and available resources. Inspect definitions for active views, indexes and dependencies. Look up progress and recovery information by operation ID. Inspection requires the corresponding permissions and leaves missing resources uncreated.

Open tables and collections by name. Rust can derive the table name from the [model declaration](#table-model). The service reuses compatible resources. It creates a missing resource only when you choose open-or-create and provide a sufficient model definition. On incompatibility, review the structured differences and explicitly plan the change. The service manages internal table, collection and field IDs. If a resource is deleted and recreated under the same name, old handles cannot silently access the replacement.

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

Use structured filters, projections, ordering and joins. Choose the [pagination contract](#pagination) for the operation. A missing value differs from a stored JSON null. A failed read does not establish absence.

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

Keep `.env` private and exclude it from commits and build artifacts. A key's name alone does not determine sensitivity. For projects with declarations, see the [local filtering and override rules](#environment).

The [checkout configuration walkthrough](#config-local-cloud-example) uses one SDK function locally and in the cloud. It covers inheritance, overrides, restoring inheritance, missing values, defaults, empty strings and parsing errors.

Cell stores project data in `.cell/resources/`. A matching cloud Space or Cell name and a configured cloud CLI profile leave this data isolated. A missing, failed or unsupported local operation never falls back to cloud storage. Cell handles local persistence and recovery without a separate storage service. Deployments do not upload or sync local data automatically.

The first downloads of the CLI, SDK and build dependencies may require network access. After caching them and replacing external HTTP dependencies with local mocks, you can run `cell dev` and local resource commands offline. Verify cloud performance and concurrency separately in the target environment.

### Local Cell API

[`cell resource`](#resources-live) discovers the project's loopback development session and uses the identity and data managed by `cell dev`. If the CLI asks you to start a development session, check that `--manifest-dir` points to the running project.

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

Examples · [Inspect partial batch results and delete safely](../examples/checkout/README.md#ex-data-10)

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

In the public kit, inspect `crates/cell-sdk/src/config.rs`, `crates/cell-sdk/src/resources.rs` and `crates/cell-sdk/wit/resources.wit`. Compare the [checkout example](#resources-live) with the types and arguments for your release. Run `python3 scripts/dev/sync-developer-docs.py --check --check-examples` at the kit root to verify the references, parse JSON, check shell and JavaScript syntax, and compile the Rust blocks in this handbook for Wasm. The check never executes sample commands.

Read configuration strings with `config::get(key, default)` or `config::require(key)`. Treat missing keys and empty strings separately. Parse numbers, booleans and JSON in application code without duplicating key lists in `cell.json`. Follow each data resource's own rules for null and missing values.

Identify the source of truth, unique keys, references, sort order and transaction scope. Translate the examples into tests for successful requests, conflicts and recovery from unknown outcomes. Use the same scenarios across SDK or WIT calls and Cell API tools. Where relevant, test these cases:

- Prepare data locally through the CLI and read it from a Cell.
- Share data within a Space and isolate identically named resources across Spaces.
- Submit a stale version and check that concurrent changes survive.
- Replace a document field and compare the result with a targeted path edit.
- Recover an upload's original receipt after a newer version reaches the same path.

Record the version, entry point and result of each test. Evaluate concurrency and performance against the deployed service as well as the local setup.

<a id="management-api"></a>

## Cell management API and platform MCP

Examples · [Inspect scoped cloud storage](../examples/cloud/README.md#ex-ops-09)

The public management API defaults to `https://api.cell.cool`. Select a trusted endpoint with `--api-url` or `CELL_API_URL` before login. The browser uses the account cookie with Origin and CSRF verification for writes. CLI sessions use a Bearer credential over HTTPS. Keep credentials in the transport. A runtime access secret and an application user's session cannot authorize platform management.

Every response includes `x-request-id` for correlation. The [CLI](#cli-json) exposes it as `request_id` in structured errors and write receipts.

### Space roles and sessions

Owner manages members, invitations and whole-Space suspension/resumption. Editor manages resources and configuration. Viewer can inspect schemas, logs and configuration metadata. Business records, configuration values, file contents and download links require data access. Configuration lists for a Cell contain only its own entries. Check the Space list separately for inherited keys. All roles manage their own account, browser sessions and CLI sessions. Only an Owner manages Space deletion. The server checks current membership for direct HTTP and MCP calls as well as CLI/Web operations; no permission-scope selector or manually created API Token is needed.

`POST /auth/cli/requests` starts browser approval, followed by a proof-bound one-time `/auth/cli/exchange`. Ordinary automation uses the independently revocable account session saved by the CLI. Never put credentials, invitation links, secret values or session files in logs, repositories or artifacts.

List personal sessions with `GET /auth/sessions` and revoke one with `DELETE /auth/sessions/{id}`. Use `POST /auth/sessions/revoke` with `{"confirm":true,"application_id":"<UUID>"}` for one sign-in application or `{"confirm":true,"all":true}` for all devices. The current session can be affected. The CLI commands `cell sessions list` and `cell sessions revoke <SESSION_ID>` target CLI sessions.

Use stable Space UUIDs for management. The hosting and collaboration routes that resolve a Space name accept its current name as an alias. Use the UUID for deletion, restoration, permanent cleanup and Realm bindings. Application sign-in under `/applications/{space}/auth/*` uses the current Space name. A renamed or reused name may identify a different deployment. The authenticated account and the resolved Space must match the grant. `GET /spaces/{space_id}/hosting` returns its hosting state.

#### Regional requests (preview)

On an API that supports [regional Spaces](#cloud-regions), `GET /regions` returns `items` with `id`, `name`, `run_domain` and `accepting_new`. A region can keep serving existing Spaces while creation is paused. Only use regions listed by that endpoint.

Send one `X-Cell-Region` header with the selected ID on Space requests, uploads, invitations, resource transfers and related platform MCP calls. Omission selects `run`. Explicitly selecting an invalid or unavailable region fails. Match the returned Space UUID, `region`, `run_domain` and `run_url_base` before using a target. Keep the same region on subsequent pages and receipt checks. A name in another region can refer to a different owner. Do not retry a failed write against it.

For `/applications/{space}/auth/*`, keep the region through discovery, login, callback, session checks and revocation. Set it explicitly on the management API request. Send business calls to the Space's returned runtime origin. See [application identity](#application-identity) for the preview SDK settings.

<a id="operation-receipts"></a>

### Verify a management write

Examples · [Publish privately and recover a missing receipt](../examples/cloud/README.md#ex-ops-03)

An HTTP request ID identifies one attempt. An operation ID identifies work that may continue after a disconnect. Save the endpoint, account, region, Space UUID, intended change and available IDs privately. A read or a request rejected before admission can have no operation ID.

| Surface | Where to look |
| --- | --- |
| HTTP | Response status and `x-request-id`. For a tracked write, inspect `x-operation-id` and `x-operation-phase`. Errors can include `data.operation_id` and `data.phase`. |
| CLI | A tracked result includes `receipt.status`, `receipt.request_id`, `receipt.operation_id` and `receipt.phase`. A pending or unreadable write fails. See [stdout, stderr and exit codes](#cli-json). |
| Platform MCP | Read `result.isError` and `result.structuredContent`. Its `status` describes the delegated HTTP call. Check `request_id`, optional `operation_id` and `phase`, and `body`. A JSON-RPC error has no tool result. |
| Follow-up | Use `GET /identity-operations/{operation_id}`, MCP `operation_get` or `cell --region <REGION> operation <UUID> --json` with the original account or authorized token. The status query itself can succeed while the returned phase remains pending. |

- `done` means the management operation completed. Verify the active release, version or business postcondition separately. `confirmed` indicates a completed identity revocation. For logout require both `status=confirmed` and `revoked=true`. Use another active personal session to check a revoked session.
- `rejected` means the operation was rejected. Inspect the original error. On `VERSION_CONFLICT` or `RESOURCE_MODIFIED`, reload the current version before deciding on a new write.
- HTTP 202, `pending`, `accepted` or `OPERATION_PENDING` means confirmation is outstanding. Honor `Retry-After` when checking status. Stop after a bounded wait and retain the IDs.
- `unknown`, `OUTCOME_UNKNOWN` or a disconnected request leaves the outcome unconfirmed. If there is no operation ID, check the target or a unique business key. An unkeyed remote resource write can lose its terminal receipt after 24 hours. A lookup returning 404 cannot prove the write failed.

#### Recover when the first response is lost

Before `space create`, `cell create` or `deploy` sends a write, the CLI saves the key beside the selected profile in `<config-file>.intents/`. It generates a key when omitted. An unwritable directory stops the write. Protect this directory like the profile. It holds the target, a timestamp and non-secret checksums, never the credential or response. Keep records until you have verified the outcome. Remove only records you no longer need for investigation.

On a lost response, find `intent_id` in the CLI error or list local records after restarting. A confirmed response has `receipt.intent_id`. Use the original API, account and region. A saved intent records an attempt, even when the server never received it.

```sh
cell --region "${REGION:?}" operation --list-intents --json
# Set INTENT_ID to the original local reference after checking the target and digests.
cell --region "$REGION" operation --intent "${INTENT_ID:?}" --json
```

With only the original key, use `cell --region "$REGION" operation --kind effect --idempotency-key "$WRITE_KEY" --json`. Use `space-create` for `POST /spaces`. Use `effect` for Cell creation, deployment or a keyed cloud resource write. The HTTP equivalent is `GET /identity-operations/by-key/{kind}` with exactly one `Idempotency-Key` header. Keep the key out of URLs. Use the same token if the original scope was token-bound. A successful lookup returns only `operation_id`, `phase`, `kind` and `space_id`. It cannot submit work or recover credentials.

After `done` read the resource again. For a deployment compare the Cell, active release or staged history, URLs and both digests with the privately saved intent. On a conflict, a 404 or any mismatch, stop and inspect the original action. A missing record is inconclusive. If a new Cell is live but its one-time credential was lost, get approval to invalidate it and privately run `cell --region "$REGION" secret rotate --space "$SPACE_ID" --cell "$CELL"`. Store the replacement and verify consumers. Do not recreate a Cell or rotate a credential merely to check the outcome.

#### Supply an idempotency key

`POST /spaces`, Cell creation, release upload and tracked cloud resource writes accept `Idempotency-Key`. Choose a fresh opaque key of 1 to 128 printable, non-whitespace ASCII characters for one intent. Never use a credential as the key. For resource writes the key belongs to one account and region. Keep the credential scope, Space, path, query, body and key together. A changed request with the same key can yield `IDEMPOTENCY_KEY_CONFLICT`.

A nonempty `batch/execute` or `transaction/atomic` containing only supported reads uses normal data permissions without a write receipt. Keep the original key for any mixed batch that includes a write. After authorization, this example increments a **test** counter once. Supply the verified region, Space UUID and a new operation key. Local calls omit `--cloud` and do not accept the flag. Read-only queries, plans, status lookups, stream transfers and intermediate transaction steps do not accept an explicit key. For a schema change or file transfer, retain the original submission or upload ID as well.

```sh
printf '%s' '{"key":"demo/views","delta":1}' |
  cell --region "${REGION:?}" resource kv incr --cloud --space "${SPACE_ID:?}" \
    --idempotency-key "${WRITE_KEY:?}" --input - --json
```

Check the receipt and read the counter before taking another action. Repeating an admitted resource write can return `OPERATION_PENDING` or HTTP 409 `OPERATION_CLOSED` with the original phase. A replay of some creation or deployment operations returns the saved result with `Idempotency-Replayed: true`. Do not assume a replay returns the original bytes or credential. Never switch region or generate a new key to bypass an uncertain result.

Scoped API tokens remain available with `token:manage`. List them with `GET /tokens`, create one with `POST /tokens` (201) and revoke it with `DELETE /tokens/{token_id}`. Save the credential at issuance. Issuance replay returns 409 `TOKEN_ALREADY_ISSUED`. Revoke a lost credential before requesting another. Replaying Cell creation also omits the original secret.

#### Deploy and switch a release over HTTP

Send `X-Cell-Region` and use the reviewed Space UUID in `/spaces/{space}/cells/{cell}`. Inspect the Cell with GET. The release list under `/releases` includes immutable release IDs and sequences.

| Request under the Cell path | Required conditions |
| --- | --- |
| `POST /releases` with `Content-Type: application/gzip` | Send the output of `cell pack`. Omitting all target parameters requires an unused name. Publication creates a private Cell. An update requires the query parameters `cell_id`, `expected_version` and `expected_auth_mode`, including for a pre-created Cell. Use `activate=false` to stage either kind. |
| `POST /activate` or `POST /rollback` | Send a JSON object with `cell_id`, `expected_version`, `expected_release_id` and `version_seq`. Verify the release belongs to this Cell. |
| `DELETE` on the Cell path | Pass `cell_id` and `expected_version` as query parameters. This takes the Cell offline and retains history. |

The expected version is the reviewed `cell.config_version`, distinct from the immutable release sequence. Check `CELL_ALREADY_EXISTS` and `VERSION_CONFLICT` before considering a new change. A successful upload returns `cell`, `release`, `activated`, `public_url` and `mcp_url`. Match the Space, Cell, access mode, both digests and activation choice. When activated, both the release ID and sequence must match the active ones. Verify the live behavior separately.

#### Manage scoped application data

Use the [data scope guide](#user-storage) for SDK handles and local development. An authorized Space data operator can POST to `/spaces/{space_id}/resources/users/list` or `/spaces/{space_id}/resources/workspaces/list` with optional `realm_id`, `query`, `page_index`, `page_size` and a matching `user_id` or `workspace_id`. Each directory returns a page of active targets with the Realm ID, target ID, name and status.

Under the same `/spaces/{space_id}/resources` prefix, use `/users/{realm_id}/{user_id}/{resource}/{action}` for a single account or `/workspaces/{realm_id}/{workspace_id}/{resource}/{action}` for a team. Scoped operations check current authorization and target availability, and record an audit event. Shared data and schema operations use `/{resource}/{action}`. Manage application identity separately. A Realm grant alone gives no access to business records.

#### Space deletion and account closure

Use a personal session for these HTTP operations. Web writes include the current CSRF token. Identify each Space by its stable UUID. A Space deletion affects all members’ work there. Closing an account has separate confirmation and scope.

Read `GET /spaces/{space_id}` for `lifecycle` (`active`, `recovery` or `cleaning`), `deletion_id`, `deletion_requested_at`, `deletion_due_at`, `deletion_action` and `cleanup_error`. The timestamps are RFC 3339. An outstanding action (`stop`, `restore`, `purge`) identifies an operation awaiting confirmation. Refresh the original Space after an uncertain response. A stale deletion ID yields 409 `SPACE_DELETION_CONFLICT`.

| POST endpoint | JSON body | Result |
| --- | --- | --- |
| `/spaces/{space_id}/deletion` | `{"confirm":true}` | The first request starts a 168-hour recovery period. Repeating it preserves the deadline. |
| `/spaces/{space_id}/deletion/restore` | `{"deletion_id":"<current UUID>"}` | Restore the original Space and previous hosting state before the deadline. |
| `/spaces/{space_id}/deletion/purge` | `{"deletion_id":"<current UUID>","confirm":true}` | End recovery immediately. The response indicates cleaning. Ownership and name stay reserved until all cleanup is confirmed. |
| `/auth/account/close` | `{"account_id":"<current account UUID>","confirm":true}` | A successful `{"ok":true}` ends all sessions immediately. Personal profile and sign-in identities are removed. Contributions to others’ Spaces remain. |

The three Space operations return the updated Space. Recovery and early permanent deletion require a confirmed stop. Expiry enters cleaning even if the worker is delayed. After a restore, any new deletion uses a new ID. The same name may later designate a different Space.

Check `GET /auth/owned` before closing an account. Resolve every entry in `spaces` and `realms`. Transfer or delete application Realms in **Account settings → Realms**. Contact the platform administrator if `realms` contains `platform_realm_id`. Owned Realms yield 409 `OWNERSHIP_BLOCKED`.

Account closure requires verification in the last ten minutes. On `REAUTHENTICATION_REQUIRED`, verify again in the browser and authorize a fresh CLI login if using the CLI. A 409 `ACCOUNT_OWNS_SPACES` returns `data.spaces` with blocking Spaces, including those awaiting cleanup. A rejected request is never queued. After all owned Spaces are gone, the account stays active until a separate confirmed request. Membership in others’ Spaces does not block closure.

<a id="pagination"></a>

### Follow the right pagination contract

Examples · [Correlate logs, quota and audit events](../examples/cloud/README.md#ex-ops-07)

All page indexes start at zero. Keep the same identity, region, filters and ordering between pages. Insertions and deletions can change later pages.

| List | Input | Continue or stop |
| --- | --- | --- |
| Management GET lists such as Spaces and Cells | Query parameters `page_index`, `page_size` (1–100, default 20) and endpoint-specific `order_by`, e.g. `name.asc`. In platform MCP, supply sort clauses as an array. | `Paged<T>` returns `items`, `page_index`, `page_size`, `total_items` and `total_pages`. Stop when `page_index + 1 >= total_pages`. |
| Application Workspaces, members and invite history | POST the list action with top-level `page_index`, `page_size` (1–100, default 20) and `order_by` as an array. | The response includes exact totals. Use the supported [Workspace sort fields](#application-workspaces). |
| Tables `query` and Documents `list` | JSON body `pos` with `page_index`, `page_size` (1–1000, default 50) and `order_by` as an array. | Default requests include exact totals. For top-level `no_total: true` or SDK `browse` follow `has_more`, without totals. Checkout's HTTP endpoints choose this lighter mode by default. |
| Standard KV, capacity KV and Files | POST `prefix` and `page_size`. For Files, `list_dir(prefix, after, page_size)` uses `delimiter: "/"`. Directory entries are grouped before paging and have `{"prefix":"photos/"}`. Other entries are file metadata. Keep scope, prefix and delimiter fixed. Pass `next` unchanged as `after` on the next request. | Stop when `next` is absent or null. A capacity page can contain no live values while a continuation remains. |
| Runtime and business logs | Set `limit` (1–500) and a time range. | Pass `next_cursor` unchanged as `cursor` with the same filters. Stop when no continuation remains. |

For a counted query, send `{"name":"inventory","pos":{"page_index":0,"page_size":20,"order_by":["sku.asc"]}}` to `tables/query`. To browse the same order, add `"no_total":true` alongside `pos`. Follow [the runnable queries](#tables-query-example).

### Errors, logs and configuration

- Time-series logs (`GET /spaces/{space}/cells/{cell}/logs`) require `log:read` and Space access. Filter by RFC 3339 `start_time` and `end_time`, exact `request_id`, `kind` (`runtime` or `business`), positive `version_seq`, and `errors_only=true` (HTTP 4xx/5xx, platform errors and stderr). Use `limit` (1–500) and pass `next_cursor` as `cursor` with unchanged filters.
- Use the response's `x-request-id` to correlate runtime events with Wasm stdout and stderr. Each stream produces at most one business event per invocation. Output beyond 2048 bytes per stream, invalid UTF-8 and recognized secrets are replaced with a notice. Keep private data out of logs. Space viewers can read business messages. A missing version means the serving manifest predates version tracking.
- Use `PUT /spaces/{space_id}/env/{key}` for shared values or insert `/cells/{cell}` before `/env` for a Cell override. Send `value` as a string, `is_secret` as a boolean and `expected_version` as numeric `0` to create or the exact returned string to update. Changing the kind requires `change_kind=true`. DELETE takes `expected_version` as a query string. Platform MCP `env_set` writes ordinary variables only. `env_delete` requires the exact version and confirmation. A stale configuration write returns 412 `VERSION_CONFLICT`. Invalid versions return 400 `INVALID_VERSION`. Refresh before retrying. Cell settings PATCH and `cell_update_settings` use the integer `config_version` as `expected_version` and return 409 `RESOURCE_MODIFIED` on a conflict.
- Empty log results differ from 503 `LOGS_UNAVAILABLE`. Stable Space and Cell IDs isolate logs across name reuse.
- Managed Variables and Secrets are available without declaring their names or deploying a new version. Cell values override shared Space values, which override `cell.json.env` defaults. An empty value overrides inherited values. Removing an override restores inheritance. The application checks required keys. See [deployment and configuration](#cloud).
- Errors use `UPPER_SNAKE_CASE` names and return `{ "name": "<MACHINE_CODE>", "message": "...", "data": ... }` with `x-request-id`. Resource operations keep `/{resource}/{action}`, `if_version`, 412 `VERSION_CONFLICT` and `no_total` where supported.

<a id="platform-mcp"></a>

### Platform MCP

Examples · [Compare a management API page with platform MCP](../examples/cloud/README.md#ex-ops-08)

Send a JSON-RPC 2.0 POST to `https://api.cell.cool/mcp` using the authorized platform session and selected region. Follow [the same MCP transport rules](#mcp-transport) as a Cell's business endpoint. Platform calls require management authorization even for discovery. For protocol `2026-07-28` use `server/discover` and `tools/list`. The service reports `cell` and the API package version. The `2025-11-25` initialization flow returns those fields in `result.serverInfo`.

For a read-only tool call, supply the following headers in addition to the transport's private authorization. The method, protocol version and tool name must match the JSON body.

```http
Content-Type: application/json
Accept: application/json, text/event-stream
X-Cell-Region: run
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: space_list
```

```json
{
  "jsonrpc": "2.0",
  "id": "spaces-1",
  "method": "tools/call",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}
    },
    "name": "space_list",
    "arguments": {"page_index": 0, "page_size": 20, "order_by": ["name.asc"]}
  }
}
```

HTTP 400 with RPC `-32020` identifies missing or mismatched metadata headers. Correct the request before dispatch. Invalid arguments can yield `-32602`. Verify the latest schemas with `tools/list`. Inspect [the delegated result](#operation-receipts) even when the JSON-RPC transport returns HTTP 200.

| Task | Available tools and limits |
| --- | --- |
| Inspect a target | `space_list` includes owned and joined Spaces in the selected region. Check the role, then use `cell_list`, `cell_get`, `env_list` or `cell_logs_query`. Keep log content private. |
| Check a management write | `operation_get` takes the original `operation_id`. Inspect `body.phase` even if the lookup succeeds. |
| Create a Space | `space_create` requires authorization to allocate a name in this region. The response contains Space metadata. |
| Configure an existing Cell | `cell_update_settings` requires the current integer `config_version` as `expected_version`. Confirm any exposure or status change first. |
| Write an ordinary variable | `env_set` requires `is_secret: false` and an expected version. Use numeric 0 to create, or the exact version string to replace. Changing the kind is unavailable through MCP. |
| Delete or roll back | After explicit authorization, pass `confirm: true`. For `env_delete` include the exact entry version as `expected_version`. For `cell_delete` and `cell_rollback` include `cell_id` and the reviewed `expected_version`. Rollback also requires `expected_release_id` and `version_seq`. |

Each entry in `tools/list` includes an `inputSchema` and an `outputSchema`. The latter applies to `result.structuredContent`. A write requires `isError: false`, a successful delegated status, a nonempty operation ID, `phase: "done"` and a matching business result. A shape check cannot confirm the caller's intent. In particular, verify the selected scope, key, classification and new version after `env_set`. Keep values private.

For example, this result reports a pending management write. Keep the original ID and request ID. Do not repeat the write.

```json
{
  "isError": true,
  "structuredContent": {
    "status": 202,
    "request_id": "attempt-1",
    "operation_id": "e20d6921-2c40-4974-b48b-5017dbfa1445",
    "phase": "pending",
    "body": {"name": "OPERATION_PENDING", "message": "Check the original operation.", "data": null}
  }
}
```

For a read-only follow-up, change `Mcp-Name` and `params.name` to `operation_get` and pass `{"operation_id":"e20d6921-2c40-4974-b48b-5017dbfa1445"}` in `params.arguments`. Keep the protocol metadata, account and region. Even with `isError: false` and `status: 200`, check `body.operation_id` and `body.phase`. If the phase remains pending, wait within a fixed budget and retain the reference. For a lost first response, use the original key if supplied or inspect the intended target privately.

Use the console or a trusted CLI terminal for Cell creation, secret input, credential rotation or invitation links. Use `cell env set --value-stdin` with private stdin for secrets. Keep one-time credentials out of model inputs and tool results. Deploy artifacts with the CLI or the release upload API.

<a id="troubleshooting"></a>

## Verification and troubleshooting

Run `cargo test` in your project. Use `cell dev` and `cell invoke` to test HTTP behavior, environment overrides and authentication. If you publish self-description files, check anonymous access, MCP discovery and invocation, and agreement between the description and the HTTP API. Test hiding and recovery where applicable. Before shipping an artifact, run `cell pack` and inspect its code, configuration and version-controlled description files. Check that it contains no secrets.

| Symptom | What to check |
| --- | --- |
| The first run fails | Look at the CLI diagnostics for configuration fields, required values or Rust compilation errors. |
| Changes have no effect | Check the rebuild output. A failed build leaves the previous service running. |
| `401 UNAUTHORIZED` | Use the curl configuration from the current development session or check whether the project should be `public`. |
| `404 CELL_NOT_FOUND` | Use the Space and Cell URL printed by the CLI. For an application-generated `404`, check the handler's routes. |
| `404` under `/_cell/` | Verify the documented path and `self_description.hidden`. Reserved paths bypass the application handler. |
| Self-description or MCP returns `503` | Check for missing, invalid or unavailable resources and broken references in the current revision. You can continue debugging locally, but `pack` requires a complete, valid set. |
| Tool discovery reports an unsupported operation | Read the operation's mapping diagnostics. Call HTTP directly using OpenAPI or adjust the endpoint if needed. Other supported tools remain available. |
| `409 CELL_VERSION_CHANGED` | The version changed before your application code ran. Check the current interface and permissions, then send the request again. |
| `413 PAYLOAD_TOO_LARGE` or `502 RESPONSE_TOO_LARGE` | Check the effective `limits.max_body_bytes` for buffered data and `limits.max_stream_bytes` for forwarded downloads. |
| An HTTP download stops after a successful status | Check the request ID, bytes received, elapsed time, upstream connection and [stream limits](#stream-response). A transfer failure after headers ends the body without appending a JSON error. |
| `429 TOO_MANY_REQUESTS` | Check concurrent requests against `limits.max_concurrency`. |
| `429 CPU_RATE_LIMIT` | The Owner's compute usage reached the [per-minute CPU budget](#hosted-http-limits). Retry in the next UTC minute. |
| `429 LARGE_TRANSFER_LIMIT` | The Owner's large transfer slots are occupied. Check [hosted HTTP limits](#hosted-http-limits) and wait for an active transfer to finish. |
| `429 EGRESS_QUOTA_EXCEEDED` | The Owner's remaining monthly allowance cannot cover this transfer. Check usage and pending reservations with `cell me` as the Owner. |
| `503 USAGE_UNAVAILABLE` | Cell could not confirm the account's available quota. Check for side effects before retrying a write. |
| `502 EXECUTION_FAILED` | A `data.reason` of `memory_growth_denied` indicates failed Wasm memory growth. Other causes include a panic or an interrupted stream while collecting an MCP result. |
| `504 EXECUTION_TIMEOUT` | Check `data.reason`. The value `cpu_budget_exceeded` means the computation budget ran out. The value `wall_timeout` means the execution time limit elapsed. An MCP call can report `stream_timeout` while collecting the response. |

Before response headers are sent, runtime errors include `x-cell-error` and `x-request-id` headers and a JSON body with `name`, `message` and `data`. Use the error code and request ID for diagnostics. Keep secrets out of logs and bug reports.
