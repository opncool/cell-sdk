# Cell examples

Start with the [first service](../docs/development.md#first-cell). Pick one outcome below, then open its ID for prerequisites, runnable steps, expected output and recovery. Links in the source column open the handler, client, fixture or complete command sequence. Run commands in the directory named by each recipe.

Use a fresh writable checkout and the **matching** CLI, SDK and Rust targets. The [setup guide](../docs/development.md#platforms) covers installation and Windows. Local examples use synthetic data. Use the supplied loopback providers for network exercises. Replace only the indicated inputs and never publish demo proxies or demo credentials. Hosted operations, real sign-in providers and DNS require separate authorization.

## Build, describe and package

| Example | Outcome | Handbook | Source |
| --- | --- | --- | --- |
| [EX-DEV-01](hello/README.md#ex-dev-01) | Build a new service or guide a coding agent | [Guide](../docs/development.md#first-cell) | [lib.rs](hello/src/lib.rs) |
| [EX-DEV-02](hello/README.md#ex-dev-02) | Call a private route and inspect request settings | [Guide](../docs/development.md#commands) | [lib.rs](hello/src/lib.rs) |
| [EX-DEV-03](hello/README.md#ex-dev-03) | Compare HTTP and MCP and distinguish business errors | [Guide](../docs/development.md#mcp-transport) | [openapi.json](hello/_cell/openapi.json) |
| [EX-DEV-04](hello/README.md#ex-dev-04) | Verify a caller skill and its discovery digest | [Guide](../docs/development.md#self-description) | [check_skill.py](hello/check_skill.py) |
| [EX-DEV-05](hello/README.md#ex-dev-05) | Reload a handler and recover from a bad edit | [Guide](../docs/development.md#invoke-checks) | [lib.rs](hello/src/lib.rs) |
| [EX-DEV-06](hello/README.md#ex-dev-06) | Check the configuration schema and package contents | [Guide](../docs/development.md#project-config) | [cell.json](hello/cell.json) |
| [EX-DEV-07](portable/README.md#ex-dev-07) | Return buffered JSON with synchronous WASI 0.2 | [Guide](../docs/development.md#runtime) | [lib.rs](portable/src/lib.rs) |
| [EX-DEV-08](wit-counter/README.md#ex-dev-08) | Read a counter via asynchronous WIT and a bounded timer | [Guide](../docs/development.md#resource-interfaces) | [lib.rs](wit-counter/src/lib.rs) |

## HTTP, concurrency and event streams

| Example | Outcome | Handbook | Source |
| --- | --- | --- | --- |
| [EX-NET-01](fanout/README.md#ex-net-01) | Call multiple origins and keep partial results in order | [Guide](../docs/development.md#runtime) | [lib.rs](fanout/src/lib.rs) |
| [EX-NET-02](fanout/README.md#ex-net-02) | Forward and compare a binary attachment | [Guide](../docs/development.md#stream-response) | [lib.rs](fanout/src/lib.rs) |
| [EX-NET-03](city-guide/README.md#ex-net-03) | Combine city data when one provider fails | [Guide](../docs/development.md#runtime) | [lib.rs](city-guide/src/lib.rs) |
| [EX-NET-04](fanout/README.md#ex-net-04) | Keep concurrent calls isolated in shared execution | [Guide](../docs/development.md#shared-safe) | [lib.rs](fanout/src/lib.rs) |
| [EX-NET-05](fanout/README.md#ex-net-05) | Check transfer budgets and usage | [Guide](../docs/development.md#hosted-http-limits) | [lib.rs](fanout/src/lib.rs) |
| [EX-NET-06](sse-usage/README.md#ex-net-06) | Observe a stream without changing the wire bytes | [Guide](../docs/development.md#sse-observer) | [lib.rs](sse-usage/observer/src/lib.rs) |
| [EX-NET-07](sse-transform/README.md#ex-net-07) | Replace events without leaking the originals | [Guide](../docs/development.md#sse-transform) | [lib.rs](sse-transform/transform/src/lib.rs) |

## Configuration and storage

| Example | Outcome | Handbook | Source |
| --- | --- | --- | --- |
| [EX-DATA-01](checkout/README.md#ex-data-01) | Resolve Variables, Secrets and empty overrides | [Guide](../docs/development.md#config-by-key) | [lib.rs](checkout/src/lib.rs) |
| [EX-DATA-02](checkout/README.md#ex-data-02) | Count views and reserve an expiring offer | [Guide](../docs/development.md#resource-selection) | [lib.rs](checkout/src/lib.rs) |
| [EX-DATA-03](checkout/README.md#ex-data-03) | Stream capacity KV and follow a sparse cursor | [Guide](../docs/development.md#resource-examples) | [recipes.rs](checkout/src/recipes.rs) |
| [EX-DATA-04](checkout/README.md#ex-data-04) | Join tables and compare two pagination modes | [Guide](../docs/development.md#tables-query-example) | [tables.rs](checkout/src/tables.rs) |
| [EX-DATA-05](checkout/README.md#ex-data-05) | Reserve once and roll back incomplete orders | [Guide](../docs/development.md#orders) | [tables.rs](checkout/src/tables.rs) |
| [EX-DATA-06](checkout/README.md#ex-data-06) | Edit a nested document under a version guard | [Guide](../docs/development.md#resource-examples) | [recipes.rs](checkout/src/recipes.rs) |
| [EX-DATA-07](checkout/README.md#ex-data-07) | Read and replace a file conditionally | [Guide](../docs/development.md#file-access) | [files.rs](checkout/src/files.rs) |
| [EX-DATA-08](checkout/README.md#ex-data-08) | Upload directly and check a private receipt | [Guide](../docs/development.md#file-upload) | [upload.py](checkout/upload.py) |
| [EX-DATA-09](checkout/README.md#ex-data-09) | Plan, apply and recover a schema change | [Guide](../docs/development.md#evolution) | [tables.rs](checkout/src/tables.rs) |
| [EX-DATA-10](checkout/README.md#ex-data-10) | Inspect partial batch results and delete safely | [Guide](../docs/development.md#versioned-delete) | [Commands](checkout/README.md#ex-data-10) |

## Application-owned PostgreSQL

| Example | Outcome | Handbook | Source |
| --- | --- | --- | --- |
| [EX-PG-01](postgres/README.md#ex-pg-01) | Compare two catalogs using separate keys | [Guide](../docs/development.md#external-postgres) | [lib.rs](postgres/src/lib.rs) |
| [EX-PG-02](postgres/README.md#ex-pg-02) | Read an optional item and reserve available stock | [Guide](../docs/development.md#external-postgres) | [lib.rs](postgres/src/lib.rs) |
| [EX-PG-03](postgres/README.md#ex-pg-03) | Check backend reuse and recover from cancellation | [Guide](../docs/development.md#external-postgres) | [lib.rs](postgres/src/lib.rs) |

## Sign-in and collaboration

| Example | Outcome | Handbook | Source |
| --- | --- | --- | --- |
| [EX-ID-01](folio/README.md#ex-id-01) | Keep shelves, notes and progress private | [Guide](../docs/development.md#user-storage) | [lib.rs](folio/src/lib.rs) |
| [EX-ID-02](folio/README.md#ex-id-02) | Share a family shelf with role checks | [Guide](../docs/development.md#workspace-storage) | [lib.rs](folio/src/lib.rs) |
| [EX-ID-03](folio/README.md#ex-id-03) | Sign in from a web app and save a note | [Guide](../docs/development.md#application-identity) | [client.mjs](folio/client.mjs) |
| [EX-ID-04](folio/README.md#ex-id-04) | Use the Mini Program adapter | [Guide](../docs/development.md#application-identity) | [client.mjs](folio/client.mjs) |
| [EX-ID-05](folio/README.md#ex-id-05) | Register an invited reader | [Guide](../docs/development.md#registration-invitations) | [client.mjs](folio/client.mjs) |
| [EX-ID-06](folio/README.md#ex-id-06) | Link a provider and review sessions | [Guide](../docs/development.md#application-identity) | [client.mjs](folio/client.mjs) |
| [EX-ID-07](team-docs/README.md#ex-id-07) | Switch teams without mixing documents or quotas | [Guide](../docs/development.md#workspace-storage) | [lib.rs](team-docs/src/lib.rs) |
| [EX-ID-08](team-docs/README.md#ex-id-08) | Invite a member and verify ownership transfer | [Guide](../docs/development.md#workspace-receipts) | [client.mjs](team-docs/client.mjs) |

## Operate an authorized deployment

| Example | Outcome | Handbook | Source |
| --- | --- | --- | --- |
| [EX-OPS-01](cloud/README.md#ex-ops-01) | Select a session, account, region and Space | [Guide](../docs/development.md#login) | [Commands](cloud/README.md#ex-ops-01) |
| [EX-OPS-02](cloud/README.md#ex-ops-02) | Manage Space membership and invitations | [Guide](../docs/development.md#cloud) | [Commands](cloud/README.md#ex-ops-02) |
| [EX-OPS-03](cloud/README.md#ex-ops-03) | Publish privately and recover a missing receipt | [Guide](../docs/development.md#operation-receipts) | [Commands](cloud/README.md#ex-ops-03) |
| [EX-OPS-04](cloud/README.md#ex-ops-04) | Compare a private release with local package digests | [Guide](../docs/development.md#deploy) | [active.py](cloud/active.py) |
| [EX-OPS-05](cloud/README.md#ex-ops-05) | Stage, activate or roll back a release | [Guide](../docs/development.md#deploy) | [Commands](cloud/README.md#ex-ops-05) |
| [EX-OPS-06](cloud/README.md#ex-ops-06) | Change visibility, CORS, variables or credentials | [Guide](../docs/development.md#cloud-commands) | [Commands](cloud/README.md#ex-ops-06) |
| [EX-OPS-07](cloud/README.md#ex-ops-07) | Correlate logs, quota and audit events | [Guide](../docs/development.md#pagination) | [Commands](cloud/README.md#ex-ops-07) |
| [EX-OPS-08](cloud/README.md#ex-ops-08) | Compare a management API page with platform MCP | [Guide](../docs/development.md#platform-mcp) | [list-spaces.json](cloud/list-spaces.json) |
| [EX-OPS-09](cloud/README.md#ex-ops-09) | Inspect scoped cloud storage | [Guide](../docs/development.md#management-api) | [Commands](cloud/README.md#ex-ops-09) |
| [EX-OPS-10](cloud/README.md#ex-ops-10) | Check a custom domain or rename a Space | [Guide](../docs/development.md#cloud-commands) | [Commands](cloud/README.md#ex-ops-10) |
| [EX-OPS-11](cloud/README.md#ex-ops-11) | Review suspension, recovery and account closure | [Guide](../docs/development.md#space-recovery) | [Commands](cloud/README.md#ex-ops-11) |
