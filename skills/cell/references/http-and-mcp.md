<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->

<a id="self-description"></a>

# Describe a Cell for callers

Examples · Verify a caller skill and its discovery digest (`examples/hello/README.md#ex-dev-04`)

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

Examples · Compare HTTP and MCP and distinguish business errors (`examples/hello/README.md#ex-dev-03`)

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
