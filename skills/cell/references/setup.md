<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="platforms"></a>

# Supported platforms and tools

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

To verify the kit from source with `make verify`, use a POSIX shell, Python 3 and Node.js with the built-in test runner. You can run `cell init`, `dev`, `invoke`, and `pack` without them once the CLI and Rust toolchain are installed. Pass upstream API credentials through [environment variables and secrets](configuration.md#environment) and [read them by key](data-models.md#config-by-key) in the handler.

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

Choose an outcome in the example index (`examples/README.md`). Every recipe shows what to change, how to check the result and where to recover. Start from a fresh kit for stateful exercises. Use the supplied loopback fixtures for offline network tests.

| Area | Complete application sources |
| --- | --- |
| Requests and bindings | hello (`examples/hello/src/lib.rs`), portable (`examples/portable/src/lib.rs`), wit-counter (`examples/wit-counter/src/lib.rs`) |
| Outbound requests and partial results | fanout (`examples/fanout/src/lib.rs`), city-guide (`examples/city-guide/src/lib.rs`) |
| Event streams | sse-usage (`examples/sse-usage/src/lib.rs`) and its observer (`examples/sse-usage/observer/src/lib.rs`), sse-transform (`examples/sse-transform/src/lib.rs`) and its transformer (`examples/sse-transform/transform/src/lib.rs`) |
| Configuration and data | checkout (`examples/checkout/src/lib.rs`), upload client (`examples/checkout/upload.py`) |
| Application-owned PostgreSQL | pg-shop (`examples/postgres/src/lib.rs`) |
| Sign-in and teams | folio (`examples/folio/src/lib.rs`), reader client (`examples/folio/client.mjs`), team-docs (`examples/team-docs/src/lib.rs`), team client (`examples/team-docs/client.mjs`) |
| Authorized management | Cloud tasks (`examples/cloud/README.md`), release comparison (`examples/cloud/active.py`), MCP request (`examples/cloud/list-spaces.json`) |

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

For automation, read events from `cell dev --json` one line at a time and wait for `ready` before calling the service. You can also [wait for the local session and assert the handler's status](cli.md#invoke-checks) in one command.

The kit's `examples/hello` and the project generated by `cell init` have different interfaces. In `examples/hello`, `GET /hello` maps to `hello_message` and returns `"message":"hello from cell"`. Check each project's OpenAPI file or run `cell invoke --mcp-list` for the actual tool names.

| Project | What to try | Requests |
| --- | --- | --- |
| `examples/hello` | Async routes, request context, and non-sensitive environment settings | `/hello`, `/echo`, `/status/418` |
| `examples/fanout` | Concurrent outbound HTTP and [streaming downloads](runtime.md#stream-response) | `POST /fanout` with `{"urls":["https://example.com"]}` or `GET /download?url=...` |
| `examples/checkout` | [Configuration, KV, inventory, and order transactions](checkout.md#resources-live) | `POST /views`, `POST /inventory`, `POST /stream` |
| `examples/folio` | [Private bookshelves](storage.md#user-storage) and [hosted sign-in](identity.md#application-identity) | `/shelf`, `/note`, `/progress`, `/family` |
| `examples/city-guide` | Combining public API results and handling upstream failures | `/search?city=Tokyo&sort=distance_asc&limit=5` |

Change `--manifest-dir` to switch projects. Use the local providers (`examples/city-guide/providers.py`) for predictable results. If you choose public providers, review their terms, cost and connectivity first.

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
