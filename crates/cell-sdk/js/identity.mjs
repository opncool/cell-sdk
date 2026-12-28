// Pin both origins at initialization. Never accept a destination URL from a page.
function origin(value) {
  if (typeof value !== "string" ||
      !/^(?:https:\/\/[a-z0-9.-]+|http:\/\/(?:localhost|127\.0\.0\.1))(?::[0-9]{1,5})?$/.test(value))
    throw new Error("Invalid origin")
  return value
}
function name(value) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value) || value.includes("--") || value.endsWith("-"))
    throw new Error("Invalid name")
  return value
}
function plain(value) {
  if (value === null || typeof value !== "object") return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
function pathOf(cell, path, query, workspace) {
  if (typeof path !== "string" || !path.startsWith("/") || (path !== "/" &&
      path.slice(1).split("/").some(part => !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part))))
    throw new TypeError("Invalid path")
  if (workspace !== undefined) id(workspace)
  const target = name(cell) + path
  if (query === undefined) return target
  if (!plain(query)) throw new TypeError("Expected a query object")
  const fields = Object.entries(query).map(([key, value]) => {
    if (!key || /[\x00-\x1f\x7f]/.test(key) ||
        !(typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)))
      throw new TypeError("Expected query parameters with scalar values")
    return encodeURIComponent(key) + "=" + encodeURIComponent(value)
  })
  return fields.length ? target + "?" + fields.join("&") : target
}
function endpoints({ api = "https://api.cell.cool", runtime, space, region = "run" }) {
  name(space)
  if (!/^[a-z]/.test(name(region))) throw new Error("Invalid region")
  if (region !== "run" && !runtime) throw new Error("Regional runtime is required")
  const host = origin(runtime ?? ("https://" + space + ".run.cell.cool"))
  if (region !== "run" && host.startsWith("https:") && !host.startsWith("https://" + space + "." + region + "."))
    throw new Error("Runtime does not match this Space and region")
  return {
    region,
    auth: origin(api) + "/applications/" + name(space) + "/auth/",
    cell: host + (host.startsWith("http:") ? "/" + space : "") + "/",
  }
}
// The handler crosses a credential boundary. Only expose recovery fields, not
// upstream messages, full request bodies, signed URLs or arbitrary metadata.
function details(input) {
  if (!plain(input)) return
  const data = {}
  for (const key of ["current_version", "expected_version", "retry_after_secs", "max_bytes",
    "max_file_bytes", "max_file_count", "max_file_storage_bytes", "monthly_file_uploads",
    "monthly_file_upload_bytes", "limit", "used", "requested"]) {
    const value = input[key]
    if (Number.isSafeInteger(value) && value >= 0) data[key] = value
    if (key.endsWith("version") && (value === null || (typeof value === "string" &&
        /^[A-Za-z0-9_.:-]{1,128}$/.test(value) && !scoped(value)))) data[key] = value
  }
  for (const key of ["operation_id", "upload_id", "submission_id"]) {
    if (validId(input[key])) data[key] = input[key]
  }
  for (const key of ["field", "pointer", "code", "phase", "action", "quota"]) {
    const value = input[key]
    if (typeof value === "string" && /^[A-Za-z0-9_.~/-]{1,128}$/.test(value) && !scoped(value)) data[key] = value
  }
  if (Array.isArray(input.fields)) {
    data.fields = input.fields.slice(0, 100).flatMap(item => {
      const field = details({ pointer: item?.pointer, code: item?.code })
      return field?.pointer && field.code ? [field] : []
    })
  }
  if (Object.keys(data).length) return data
}
function headerValue(headers, key) {
  return headers?.get ? headers.get(key) :
    Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === key)?.[1]
}
function metadata(headers) {
  const get = key => headerValue(headers, key)
  const request = get("x-request-id")
  const operation = get("x-operation-id")
  const retry = get("retry-after")
  return {
    requestId: typeof request === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(request) && !scoped(request) ? request : undefined,
    operationId: validId(operation) ? operation : undefined,
    phase: get("x-operation-phase"),
    retryAfter: typeof retry === "string" && (/^\d{1,16}$/.test(retry) ||
      (/^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/.test(retry) && Number.isFinite(Date.parse(retry)))) ? retry : undefined,
    contentType: get("content-type") || "application/octet-stream",
  }
}
function fail(status, body, meta = {}, original) {
  const error = new Error("Cell request failed")
  error.status = status
  if (typeof body?.name === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(body.name)) error.code = body.name
  error.requestId = meta.requestId
  error.retryAfter = meta.retryAfter
  error.data = details(body?.data)
  error.operationId = validId(original) ? original :
    meta.operationId ?? error.data?.operation_id ?? (validId(body?.operation_id) ? body.operation_id : undefined)
  error.uploadId = error.data?.upload_id
  if (error.code === "OWNERSHIP_BLOCKED" && Array.isArray(body?.data?.workspaces))
    error.workspaces = body.data.workspaces.filter(row => validId(row?.workspace_id) && typeof row.name === "string" &&
      ["active", "frozen", "pending"].includes(row.status) && Number.isSafeInteger(row.version))
      .map(({ workspace_id, name, status, version }) => ({ workspace_id, name, status, version }))
  throw error
}
function unconfirmed(operationId, meta = {}, pending = false, data) {
  fail(pending ? 202 : 502, {
    name: pending ? "OPERATION_PENDING" : "OUTCOME_UNKNOWN", data,
  }, { ...meta, operationId: validId(operationId) ? operationId : meta.operationId })
}
function failedReply(status, body, meta, write, original) {
  if (write && (meta.phase === "unknown" || (status >= 500 && !body?.name)))
    unconfirmed(original, meta, false, body?.data)
  fail(status, body, meta, original)
}
function sameId(a, b) {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase()
}
function requiresConfirmation(action, data) {
  return action === "revoke" || action === "unbind" || (action === "workspace" &&
    !["get", "list", "members", "preview", "invite_history"].includes(data?.action))
}
function timestamp(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
}
function validWindow(value) {
  return timestamp(value?.created_at) && timestamp(value.expires_at) &&
    Date.parse(value.created_at) < Date.parse(value.expires_at)
}
function workspaceView(value) {
  const offer = value.transfer
  return value.status === "active" && ["owner", "editor", "viewer"].includes(value.role) &&
    typeof value.name === "string" && value.name.trim() !== "" &&
    (value.description === null || typeof value.description === "string") &&
    validId(value.owner_account_id) && timestamp(value.owner_joined_at) &&
    timestamp(value.joined_at) && timestamp(value.created_at) && timestamp(value.updated_at) &&
    Date.parse(value.created_at) <= Date.parse(value.updated_at) &&
    (offer === null || (validWindow(offer) && validId(offer.id) && validId(offer.account_id) &&
      ["pending", "expired"].includes(offer.status)))
}
function matchesChange(command, body, result) {
  switch (command.action) {
    case "create":
    case "update":
      return workspaceView(result) && result.role === "owner" &&
        typeof command.name === "string" && result.name === command.name.trim() &&
        (command.action !== "create" || result.transfer === null) &&
        ((command.action === "update" && command.description === undefined) ||
         result.description === (command.description?.trim() || null))
    case "accept":
      return workspaceView(result) && typeof body.joined === "boolean" &&
        (!body.joined || result.role !== "owner")
    case "transfer":
      return workspaceView(result) && result.role === "owner" && result.transfer?.status === "pending" &&
        sameId(result.transfer.account_id, command.account_id)
    case "accept_transfer":
    case "cancel_transfer":
      return workspaceView(result) && result.role === "owner" && result.transfer === null &&
        sameId(result.offer_id, command.offer_id)
    case "delete": return body.status === "deleted"
    case "change":
      return sameId(body.account_id, command.account_id) && body.role === command.role && timestamp(body.joined_at)
    case "invite":
      return sameId(body.invite?.workspace_id, command.workspace_id) && validId(body.invite.id) &&
        validId(body.invite.created_by) && validWindow(body.invite) && body.invite.role === command.role &&
        typeof body.secret === "string" && body.secret.trim().length > 0
    case "revoke": return sameId(body.invite_id, command.invite_id)
    case "remove": return sameId(body.account_id, command.account_id)
    case "leave": return validId(body.account_id)
    default: return false
  }
}
// The client-generated operation ID identifies an attempt. It cannot establish its result.
function checkReceipt(status, body, action, command, meta = {}) {
  const original = command?.operation_id
  if (original && body?.operation_id != null && !sameId(body.operation_id, original))
    unconfirmed(original, meta)
  const operation = original ?? body?.operation_id
  if (requiresConfirmation(action, command) && meta.operationId && operation && !sameId(operation, meta.operationId))
    unconfirmed(operation, meta)
  if (status === 202 || ["pending", "accepted"].includes(body?.status) ||
      ["pending", "accepted"].includes(body?.phase) || ["pending", "accepted"].includes(meta.phase))
    unconfirmed(operation, meta, true)
  if (requiresConfirmation(action, command) && meta.phase && meta.phase !== "done")
    unconfirmed(operation, meta)
  if (!plain(body)) unreadable(status, requiresConfirmation(action, command), operation, meta)
  if ((action === "revoke" || action === "unbind") &&
      (body.status !== "confirmed" || body.revoked !== true))
    unconfirmed(operation, meta)
  if (action !== "workspace" || !requiresConfirmation(action, command)) return
  if (!validId(original) || !sameId(body.operation_id, original) || body.phase !== "done")
    unconfirmed(original, meta)
  if (command.action === "close") {
    if (!validId(body.account_id)) unconfirmed(original, meta)
    return
  }
  const result = command.action === "accept" ? body.workspace : body
  if (!result || !validId(result.workspace_id) || !Number.isSafeInteger(result.version) ||
      result.version < 1 || (command.action === "create" && result.version !== 1) ||
      (command.expected_version != null && result.version !== command.expected_version + 1) ||
      (command.workspace_id && !sameId(result.workspace_id, command.workspace_id)))
    unconfirmed(original, meta)
  if (!matchesChange(command, body, result)) unconfirmed(original, meta)
}
function businessResult(status, body, meta, method, original) {
  const operationId = meta.operationId ?? (validId(body?.operation_id) ? body.operation_id : undefined)
  // A plain application object can have its own "phase" field. Interpret it
  // as a write receipt only when there is an operation to confirm.
  const tracked = method !== "GET" && (validId(original) || operationId)
  if (tracked && ((validId(original) && operationId && !sameId(original, operationId)) ||
      (body?.operation_id !== undefined && !sameId(body.operation_id, operationId))))
    unconfirmed(original ?? operationId, meta, false, body?.data)
  if (status === 202 || ["pending", "accepted"].includes(meta.phase) ||
      (tracked && ["pending", "accepted"].includes(body?.phase)))
    unconfirmed(original ?? operationId, meta, true, body?.data)
  if (method !== "GET" && ((meta.phase && meta.phase !== "done") ||
      (tracked && body?.phase !== undefined && body.phase !== "done")))
    unconfirmed(original ?? operationId, meta, false, body?.data)
  if (status !== 204 && body === undefined) unreadable(status, method !== "GET", original, meta)
  return { status, body: status === 204 ? null : body, requestId: meta.requestId, ...(operationId && { operationId }) }
}
function checkBusinessInput(method, data, envelope) {
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method) ||
      (method === "GET" && data !== undefined)) throw new TypeError("Invalid business request")
  if (data === undefined && !envelope) return
  return JSON.stringify(envelope ?? data, function(key, value) {
    // JSON.stringify calls toJSON before the replacer, so check the original
    // value as well. A Blob, Map or nested typed array is never a JSON object.
    const raw = this[key]
    if (this === envelope && raw === undefined) return
    if (typeof raw?.toJSON === "function" || (raw !== null && !(typeof raw === "string" || typeof raw === "boolean" ||
        Number.isFinite(raw) || Array.isArray(raw) || plain(raw))))
      throw new TypeError("Expected JSON data. Use upload() for bytes")
    return value
  })
}
function isWrite(action, method, data) {
  return action === "request" ? method !== "GET" : requiresConfirmation(action, data) ||
    ["profile", "complete"].includes(action)
}
function unavailable(write, original) {
  if (write) unconfirmed(original)
  fail(502, { name: "NETWORK_ERROR" })
}
function unreadable(status, write, original, meta) {
  if (status === 202) unconfirmed(original, meta, true)
  if (write && (status < 300 || status >= 500)) unconfirmed(original, meta)
  fail(status >= 400 ? status : 502, { name: "INVALID_API_RESPONSE" }, meta)
}
async function jsonReply(response, action, data, method, meta) {
  if (action === "request" && response.status === 204) return null
  try {
    return await response.json()
  } catch {
    unreadable(response.status, isWrite(action, method, data), data?.operation_id, meta)
  }
}
const operations = ["account", "sessions", "profile", "workspace", "unbind", "revoke"]
const credential = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.[a-zA-Z0-9_-]{32,512}$/
function scoped(token, binding) {
  return typeof token === "string" && credential.test(token) &&
    (binding == null || token.startsWith(binding + "."))
}
function currentLogout(action, data) {
  return action === "revoke" && !data.session_id && !data.application_id
}

function randomId() {
  if (!globalThis.crypto?.randomUUID) throw new Error("Provide a secure randomUUID function or explicit IDs")
  return globalThis.crypto.randomUUID()
}
const loopback = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?(?:\/|$)/
function uploadPolicy(origins) {
  if (origins === undefined) return
  if (!Array.isArray(origins) || !origins.length) throw new TypeError("Expected exact upload origins")
  return new Set(origins.map(origin))
}
// Keep the signature byte-for-byte. Do not resolve a relative address, an
// authority supplied by a page, or an encoded traversal against the app URL.
function checkDestination(url, origins, local) {
  const match = typeof url === "string" && /^(https?:\/\/[a-z0-9.-]+(?::\d{1,5})?)(\/[^?#]+)(?:\?[^#]*)?$/.exec(url)
  if (!match || /[\x00-\x20\\#\x7f]/.test(url)) return false
  const [, host, path] = match
  if ((origins && !origins.has(host)) || (loopback.test(host) ? !local : !host.startsWith("https:"))) return false
  try {
    return path.slice(1).split("/").every(part => {
      const decoded = decodeURIComponent(part)
      return decoded && decoded !== "." && decoded !== ".." && !/[\x00-\x1f/\\\x7f]/.test(decoded)
    })
  } catch {
    return false
  }
}
function transferReply(reply) {
  if (!reply || !Number.isInteger(reply.status) || reply.status < 200 || reply.status >= 300 ||
      reply.status === 202 || !plain(reply.body))
    unconfirmed(reply?.operationId, reply, reply?.status === 202)
  return reply
}
function checkedFile(reply, body, command) {
  if (!plain(body) || Object.keys(body).length !== 7 || !sameId(body.upload_id, command.upload_id) || body.path !== command.path ||
      body.content_type !== command.content_type || body.size !== command.size ||
      !validId(body.version) || sameId(body.version, command.if_version) ||
      !Number.isSafeInteger(body.created_at) || body.created_at < 0 ||
      !Number.isSafeInteger(body.updated_at) || body.updated_at < 0)
    unconfirmed(reply.operationId, reply)
  return { ...reply, body }
}
async function publishFile(call, { file, path, content_type, upload_id, if_absent, if_version },
  origins, local, put, randomUUID = randomId) {
  if (typeof path !== "string" || /[\\\x00-\x1f\x7f-\x9f]/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === ".."))
    throw new TypeError("Expected a relative file path")
  if ((if_absent !== undefined && if_absent !== true) ||
      (if_version !== undefined && (if_absent !== undefined || !validId(if_version))))
    throw new TypeError("Choose if_absent or if_version")
  const type = content_type ?? (file.type || "application/octet-stream")
  if (typeof type !== "string" || !/^[\x20-\x7e]+$/.test(type) || type.trim() !== type)
    throw new TypeError("Invalid content type")
  const command = {
    action: "create_upload", upload_id: id(upload_id === undefined ? randomUUID() : upload_id),
    path, size: file instanceof ArrayBuffer ? file.byteLength : file.size, content_type: type,
    ...(if_version === undefined ? { if_absent: true } : { if_version }),
  }
  try {
    const started = transferReply(await call({ ...command }))
    const ticket = started.body
    if (!sameId(ticket.upload_id, command.upload_id)) unconfirmed(started.operationId, started)
    if (ticket.state === "published") {
      if (Object.keys(ticket).length !== 4 || ticket.path !== command.path) unconfirmed(started.operationId, started)
      return checkedFile(started, ticket.result, command)
    }
    if (Object.keys(ticket).length !== 3 || !Number.isSafeInteger(ticket.expires_at) ||
        ticket.expires_at <= Date.now() / 1000 || !checkDestination(ticket.url, origins, local))
      fail(502, { name: "INVALID_UPLOAD_TARGET" }, started)
    let response
    try {
      response = await put(ticket.url, file, type)
    } catch {
      // Network exceptions can contain the signed URL. Never propagate them.
      unconfirmed(started.operationId, started)
    }
    if (response.status === 202) unconfirmed(started.operationId, started, true)
    if (response.redirected || ![200, 201, 204].includes(response.status))
      fail(response.status || 502, { name: "UPLOAD_FAILED" }, started)
    const completed = transferReply(await call({ action: "complete_upload", upload_id: command.upload_id }))
    return checkedFile(completed, completed.body, command)
  } catch (error) {
    throw Object.assign(new Error("File upload failed"), {
      code: error?.code ?? "OUTCOME_UNKNOWN", uploadId: command.upload_id,
      status: error?.status, requestId: error?.requestId, retryAfter: error?.retryAfter,
      operationId: error?.operationId, data: error?.data,
    })
  }
}

// For trusted Web transports. The caller retains its own authentication on
// the two JSON commands. The storage PUT carries only the raw file and its type.
export async function uploadFile(call, options, transport = fetch, { uploadOrigins } = {}) {
  if (!(options?.file instanceof ArrayBuffer || (typeof Blob !== "undefined" && options?.file instanceof Blob)))
    throw new TypeError("Expected a Blob or ArrayBuffer")
  return publishFile(call, options, uploadPolicy(uploadOrigins), loopback.test(globalThis.location?.origin),
    (url, file, type) => transport(url, {
      method: "PUT", body: file, headers: { "content-type": type }, credentials: "omit",
      redirect: "error", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(65000),
    }))
}

function downloadOptions(options) {
  if (!plain(options) || Object.keys(options).some(key => key !== "workspace" && key !== "query"))
    throw new TypeError("A download accepts only a workspace and query")
  return options
}
// A regular endpoint may stream an unknown number of bytes. A Files snapshot
// is identified by its version and must include the exact, unencoded length.
function downloadHeaders(status, headers, meta, expected) {
  const get = key => headerValue(headers, key)
  const version = get("x-file-version")
  const etag = get("etag")
  const raw = get("content-length")
  const encoding = get("content-encoding")
  const encoded = encoding != null && encoding !== "identity"
  const size = raw != null && !encoded ? Number(raw) : undefined
  const snapshot = version != null || expected !== undefined
  if (status !== 200 || get("content-range") != null ||
      (size !== undefined && (!/^\d+$/.test(raw) || !Number.isSafeInteger(size))) ||
      (snapshot && (size === undefined || !get("content-type") || !validId(version) ||
        etag !== '"' + version + '"' || (expected !== undefined && version !== expected))))
    unreadable(status, false, undefined, meta)
  return { ...(size !== undefined && { size }), ...(snapshot && { version, etag }) }
}
function webDownload(response, meta, expected) {
  try {
    const file = downloadHeaders(response.status, response.headers, meta, expected)
    if (!response.body && file.size !== 0) unreadable(response.status, false, undefined, meta)
    return file
  } catch (error) {
    // Reject a stale/partial response before consuming the stream.
    response.body?.cancel().catch(() => {})
    throw error
  }
}
function downloaded(file, body, meta) {
  const size = body instanceof ArrayBuffer ? body.byteLength : body.size
  if (file.size !== undefined && size !== file.size) unreadable(200, false, undefined, meta)
  return { status: 200, body, contentType: meta.contentType, requestId: meta.requestId, ...file }
}
function miniError(data) {
  if (!(data instanceof ArrayBuffer)) return data
  if (data.byteLength > 65536) return
  try {
    const bytes = new Uint8Array(data)
    const text = typeof TextDecoder !== "undefined" ? new TextDecoder().decode(bytes) :
      decodeURIComponent(Array.from(bytes, b => "%" + b.toString(16).padStart(2, "0")).join(""))
    return JSON.parse(text)
  } catch {
    return
  }
}
export function miniProgram(config, wx) {
  const url = endpoints(config)
  const origins = uploadPolicy(config.uploadOrigins)
  const target = { application_id: config.applicationId, binding_id: config.bindingId }
  let session, loginPromise, generation = 0
  function request(options) {
    return new Promise((resolve, reject) => wx.request({ ...options, success: resolve, fail: reject }))
  }
  async function send(destination, data, method = "POST", token, workspace, action = "request", expectedVersion) {
    const business = action === "request" || action === "download"
    const binary = action === "download"
    const payload = business ? checkBusinessInput(method, data) : data
    const header = { "content-type": "application/json" }
    if (!business && url.region !== "run") header["X-Cell-Region"] = url.region
    if (token) header["X-Cell-Session"] = token
    if (workspace) header["X-Cell-Workspace"] = workspace
    const write = isWrite(action, method, data)
    const response = await request({
      url: destination, method, header, data: payload, timeout: binary ? 65000 : 15000,
      ...(business && { dataType: "text" }), ...(binary && { responseType: "arraybuffer" }),
    }).catch(() => unavailable(write, data?.operation_id))
    const { statusCode } = response
    const meta = metadata(response.header)
    // wx's default decoder may return invalid JSON as a string. Decode the
    // raw text explicitly so JSON strings remain distinct from a broken reply.
    let reply = response.data
    if (business && !binary && typeof reply === "string" && statusCode !== 204) {
      try { reply = JSON.parse(reply) }
      catch { unreadable(statusCode, write, data?.operation_id, meta) }
    }
    if (statusCode >= 200 && statusCode < 300) {
      if (binary) {
        if (statusCode === 202) unconfirmed(miniError(reply)?.operation_id, meta, true)
        if (!(reply instanceof ArrayBuffer)) unreadable(statusCode, false, undefined, meta)
        return downloaded(downloadHeaders(statusCode, response.header, meta, expectedVersion), reply, meta)
      }
      if (business) return businessResult(statusCode, reply, meta, method, data?.operation_id)
      checkReceipt(statusCode, reply, action, data, meta)
      return reply
    }
    if (statusCode === 401 && !business && session === token) session = undefined
    const error = binary ? miniError(reply) : reply
    failedReply(statusCode, error, meta, write, data?.operation_id)
  }
  function auth(action, data, token) {
    return send(url.auth + action, data, "POST", token, undefined, action)
  }
  function requireSession() {
    if (!session) fail(401)
    return session
  }
  async function exchange(current, invite_code) {
    const start = await auth("start", { ...target, invite_code })
    if (!start?.binding_id || (target.binding_id && start.binding_id !== target.binding_id)) fail(502)
    const code = await new Promise((resolve, reject) => wx.login({
      timeout: 10000, success: v => v.code ? resolve(v.code) : reject(new Error("Login cancelled")),
      fail: () => reject(new Error("Login unavailable")),
    }))
    const { account, session_token } = await auth("complete", {
      ...target, binding_id: start.binding_id, state: start.state, binding: start.binding, code,
    })
    if (!scoped(session_token, start.binding_id)) fail(502)
    if (current !== generation) {
      await auth("revoke", {}, session_token)
      throw new Error("Login cancelled")
    }
    session = session_token
    return account
  }
  async function logout(data = {}) {
    generation++
    loginPromise = undefined
    const old = session
    session = undefined
    if (old) return auth("revoke", data, old)
  }
  const client = {
    login({ invite_code } = {}) {
      if (!loginPromise) {
        const attempt = exchange(generation, invite_code).finally(() => {
          if (loginPromise === attempt) loginPromise = undefined
        })
        loginPromise = attempt
      }
      return loginPromise
    },
    async auth(action, data = {}) {
      if (action === "applications") return auth(action, { binding_id: target.binding_id })
      if (!operations.includes(action)) throw new Error("Unknown action")
      const token = requireSession()
      if (currentLogout(action, data)) return logout(data)
      const result = await auth(action, data, token)
      if (action === "workspace" && data.action === "close" && session === token) session = undefined
      return result
    },
    async request(cell, path, { method = "GET", data, query, workspace } = {}) {
      return send(url.cell + pathOf(cell, path, query, workspace), data, method, requireSession(), workspace)
    },
    async download(cell, path, options = {}) {
      const { query, workspace } = downloadOptions(options)
      return send(url.cell + pathOf(cell, path, query, workspace), undefined, "GET", requireSession(), workspace,
        "download", query?.if_version)
    },
    async upload(cell, path, options) {
      if (!(options?.file instanceof ArrayBuffer)) throw new TypeError("Expected an ArrayBuffer")
      if (!origins) throw new TypeError("Configure trusted uploadOrigins before uploading")
      const token = requireSession()
      const { workspace } = options
      const destination = url.cell + pathOf(cell, path, undefined, workspace)
      const current = () => { if (token !== session) fail(401) }
      return publishFile(data => {
        current()
        return send(destination, data, "POST", token, workspace)
      }, options, origins, loopback.test(url.cell), async (url, data, type) => {
        current()
        const response = await request({
          url, data, method: "PUT", header: { "content-type": type }, timeout: 65000, dataType: "text",
        })
        return { status: response.statusCode }
      }, config.randomUUID)
    },
    logout: () => logout(),
  }
  client.workspaces = workspaceClient(client.auth, config)
  return client
}

// Web adapter for a trusted same-origin server. mount behind POST, without CORS.
// The browser sends X-Cell-Intent: app and never receives the upstream credential.
export function webHandler(config, transport = fetch) {
  const url = endpoints(config)
  const site = origin(config.origin)
  const applications = new Set([name(config.applicationId), ...(config.additionalApplicationIds ?? []).map(name)])
  const key = "__Host-cell_app_" + name(config.space) + "_" + name(config.applicationId)
    + (config.bindingId ? "_" + name(config.bindingId) : "")
    + (url.region === "run" ? "" : "_region_" + url.region)
  const flow = key + "_flow"
  const settings = "; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age="
  const target = { application_id: config.applicationId, binding_id: config.bindingId,
    redirect_uri: config.redirectUri }
  if (!target.redirect_uri.startsWith(site + "/")) throw new Error("Invalid redirect URI")
  return async function handle(request) {
    const out = new Headers({ "cache-control": "no-store" })
    const respond = (data, status = 200) => Response.json(data, { headers: out, status })
    if (request.method !== "POST" || request.headers.get("origin") !== site ||
        request.headers.get("x-cell-intent") !== "app") return respond({}, 403)
    const cookies = (request.headers.get("cookie") || "").split(";").map(s => s.trim())
    function read(name) {
      const found = cookies.filter(s => s.startsWith(name + "="))
      if (found.length !== 1) return ""
      return found[0].slice(name.length + 1)
    }
    function set(name, value, ttl) { out.append("set-cookie", name + "=" + value + settings + ttl) }
    try {
      const input = await request.json()
      if (!plain(input)) return respond({}, 400)
      const { action, cell, path, method, query, workspace } = input
      const business = action === "request" || action === "download"
      const binary = action === "download"
      const data = business ? input.data : input.data === undefined ? {} : input.data
      const token = read(key)
      let endpoint, encoded
      if (business) {
        try {
          if (binary && method !== "GET") return respond({}, 400)
          encoded = checkBusinessInput(method, data)
          endpoint = url.cell + pathOf(cell, path, query, workspace)
        } catch {
          return respond({}, 400)
        }
      } else if (!plain(data) || workspace !== undefined || query !== undefined) return respond({}, 400)
      async function send(destination, payload, authenticated, verb = "POST") {
        const headers = { "content-type": "application/json", origin: site }
        if (!business && url.region !== "run") headers["x-cell-region"] = url.region
        if (authenticated) {
          if (!scoped(token, target.binding_id)) fail(401)
          headers["x-cell-session"] = token
          if (workspace) headers["x-cell-workspace"] = workspace
        }
        let res
        try {
          res = await transport(destination, {
            method: verb, headers, body: business ? encoded : JSON.stringify(payload),
            redirect: "error", signal: AbortSignal.timeout(binary ? 65000 : 15000),
          })
        } catch {
          unavailable(isWrite(action, verb, payload), payload?.operation_id)
        }
        const meta = metadata(res.headers)
        if (meta.requestId) out.set("x-request-id", meta.requestId)
        if (meta.retryAfter) out.set("retry-after", meta.retryAfter)
        if (meta.operationId) out.set("x-operation-id", meta.operationId)
        if (authenticated && !business && action !== "complete" && res.status === 401) set(key, "", 0)
        if (binary && res.ok && res.status !== 202) {
          const file = webDownload(res, meta, query?.if_version)
          if (file.size !== undefined) out.set("content-length", String(file.size))
          if (file.version) {
            out.set("x-file-version", file.version)
            out.set("etag", file.etag)
          }
          out.set("content-type", meta.contentType)
          out.set("content-disposition", "attachment")
          out.set("x-content-type-options", "nosniff")
          out.set("content-security-policy", "sandbox")
          return new Response(res.body, { status: res.status, headers: out })
        }
        const body = await jsonReply(res, action, payload, verb, meta)
        if (!res.ok) failedReply(res.status, body, meta, isWrite(action, verb, payload), payload?.operation_id)
        if (business) {
          businessResult(res.status, body, meta, verb, payload?.operation_id)
          return res.status === 204 ? new Response(null, { status: 204, headers: out }) : respond(body, res.status)
        }
        checkReceipt(res.status, body, action, payload, meta)
        return body
      }
      if (action === "applications")
        return respond(await send(url.auth + action, { binding_id: target.binding_id }, false))
      if (action === "start") {
        const { intent = "login", application_id = target.application_id, replace_id, invite_code } = data
        if (!applications.has(application_id) || !["login", "bind", "reauthenticate", "replace"].includes(intent) ||
            (invite_code !== undefined && (intent !== "login" || typeof invite_code !== "string")) ||
            (intent === "replace") !== Boolean(replace_id)) return respond({}, 400)
        const r = await send(url.auth + "start", { ...target, application_id, intent, replace_id, invite_code }, intent !== "login")
        if (!r?.state || !r.binding || !r.binding_id || !r.authorization_url ||
            (target.binding_id && r.binding_id !== target.binding_id)) fail(502)
        set(flow, encodeURIComponent(JSON.stringify([r.state, r.binding, r.binding_id, application_id, intent])), 300)
        return respond({ authorization_url: r.authorization_url })
      }
      if (action === "complete") {
        const pending = read(flow)
        if (!pending) return respond({}, 403)
        const [state, binding, binding_id, application_id, intent] = JSON.parse(decodeURIComponent(pending))
        if (!state || state !== data.state || !applications.has(application_id) ||
            (target.binding_id && binding_id !== target.binding_id)) return respond({}, 403)
        set(flow, "", 0)
        const r = await send(url.auth + "complete", {
          ...target, application_id, binding_id, state, binding, code: data.code,
        }, intent !== "login")
        const ttl = Math.floor((Date.parse(r.session?.expires_at) - Date.now()) / 1000)
        if (!scoped(r.session_token, binding_id) || !(ttl > 0)) fail(502)
        set(key, r.session_token, ttl)
        return respond({ account: r.account })
      }
      if (business) return await send(endpoint, data, true, method)
      if (!operations.includes(action)) return respond({}, 400)
      if (currentLogout(action, data)) {
        set(key, "", 0)
        set(flow, "", 0)
      }
      const result = await send(url.auth + action, data, true)
      if (action === "workspace" && data.action === "close") {
        set(key, "", 0)
        set(flow, "", 0)
      }
      return respond(result)
    } catch (error) {
      return respond({
        code: error.code, operation_id: error.operationId, workspaces: error.workspaces, data: error.data,
      }, error.status || (error instanceof SyntaxError ? 400 : 502))
    }
  }
}

// Call on the login page before loading analytics or starting authorization.
export function takeRegistrationInvite() {
  const url = new URL(window.location.href)
  const fragment = new URLSearchParams(url.hash.slice(1))
  const code = fragment.get("invite")
  if (code === null) return
  fragment.delete("invite")
  url.hash = fragment.toString()
  window.history.replaceState(window.history.state, "", url.href)
  return code || undefined
}

// Browser companion to webHandler. Post only to the application's own origin.
// The browser supplies the HttpOnly cookies and the server checks origin and intent.
export function webClient(path, transport = fetch, { uploadOrigins } = {}) {
  if (typeof path !== "string" || !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path))
    throw new Error("Expected a same-origin handler path")
  const origins = uploadPolicy(uploadOrigins)
  async function send(body) {
    const { action, method, data } = body
    const binary = action === "download"
    const expected = binary ? body.query?.if_version : undefined
    const business = action === "request" || binary
    if (business) pathOf(body.cell, body.path, body.query, body.workspace)
    const encoded = business ? checkBusinessInput(method, data, body) : JSON.stringify(body)
    let res
    try {
      res = await transport(path, {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "content-type": "application/json", "x-cell-intent": "app" },
        body: encoded, signal: AbortSignal.timeout(binary ? 65000 : 15000),
      })
    } catch {
      unavailable(isWrite(action, method, data), data?.operation_id)
    }
    const meta = metadata(res.headers)
    if (binary && res.ok && res.status !== 202) {
      const snapshot = webDownload(res, meta, expected)
      const file = await res.blob().catch(() => unreadable(res.status, false, undefined, meta))
      return downloaded(snapshot, file, meta)
    }
    const result = await jsonReply(res, action, data, method, meta)
    if (!res.ok || (res.status === 202 && result?.code === "OPERATION_PENDING")) {
      failedReply(res.status, {
        name: result?.code, operation_id: result?.operation_id,
        data: { ...result?.data, workspaces: result?.workspaces },
      }, meta, isWrite(action, method, data), data?.operation_id)
    }
    if (action === "request") return businessResult(res.status, result, meta, method, data?.operation_id)
    if (requiresConfirmation(action, data)) checkReceipt(res.status, result, action, data, meta)
    else if (res.status === 202) unconfirmed(data?.operation_id ?? result?.operation_id, meta, true, result?.data)
    return result
  }
  const auth = (action, data = {}) => send({ action, data })
  const request = (cell, path, { method = "GET", data, workspace, query } = {}) =>
    send({ action: "request", cell, path, method, data, workspace, query })
  return {
    auth, workspaces: workspaceClient(auth), request,
    async download(cell, path, options = {}) {
      const { workspace, query } = downloadOptions(options)
      return send({ action: "download", cell, path, method: "GET", workspace, query })
    },
    async upload(cell, path, options) {
      const workspace = options?.workspace
      return uploadFile(data => request(cell, path, { method: "POST", data, workspace }),
        options, transport, { uploadOrigins: origins && [...origins] })
    },
    logout: () => auth("revoke"),
  }
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
function validId(value) {
  return typeof value === "string" && uuid.test(value) && value !== "00000000-0000-0000-0000-000000000000"
}
function id(value) {
  if (!validId(value)) throw new TypeError("Expected a nonzero UUID")
  return value
}
function integer(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError("Invalid integer")
  return value
}
function assignable(role) {
  if (role !== "editor" && role !== "viewer") throw new TypeError("Expected editor or viewer")
  return role
}
const orders = {
  list: ["name", "created_at", "updated_at", "workspace_id"],
  members: ["account_id", "role", "joined_at"],
  invite_history: ["id", "role", "status", "creator_name", "created_at", "expires_at"],
}

// Both adapters reuse auth("workspace", command). The selected workspace is
// always an explicit argument so overlapping requests cannot change teams.
export function workspaceClient(auth, { randomUUID = randomId } = {}) {
  const read = (action, data) => auth("workspace", { action, ...data })
  async function page(action, data, { page_index = 0, page_size = 20, order_by = [] } = {}) {
    const seen = new Set()
    integer(page_index)
    integer(page_size, 1, 100)
    if (!Array.isArray(order_by)) throw new TypeError("Expected an order_by array")
    for (const item of order_by) {
      const field = typeof item === "string" && /^(\w+)\.(asc|desc)$/.exec(item)?.[1]
      if (!orders[action].includes(field) || seen.has(field)) throw new TypeError("Invalid order_by")
      seen.add(field)
    }
    const result = await read(action, { ...data, page_index, page_size, order_by })
    if (!Array.isArray(result?.items) || result.page_index !== page_index ||
        result.page_size !== page_size || integer(result.total_pages) !== Math.ceil(integer(result.total_items) / page_size) ||
        result.items.length !== Math.max(0, Math.min(page_size, result.total_items - page_index * page_size)))
      throw new Error("Invalid workspace page")
    return result
  }
  async function write(action, data, { operation_id = randomUUID() } = {}) {
    id(operation_id)
    try {
      const command = { ...data, operation_id }
      const result = await read(action, command)
      checkReceipt(200, result, "workspace", { action, ...command })
      return result
    } catch (error) {
      // Preserve the caller's IDs even for immutable errors and interrupted transports.
      const known = Number.isInteger(error?.status)
      throw Object.assign(new Error("Workspace write could not be confirmed"), {
        status: known ? error.status : undefined,
        code: known && error.code ? error.code : "OUTCOME_UNKNOWN",
        requestId: error?.requestId, operationId: operation_id, workspaceId: data.workspace_id,
        data: details(error?.data), retryAfter: error?.retryAfter,
      })
    }
  }
  function versioned(action, data, options) {
    const expected_version = integer(options?.expected_version, 1)
    return write(action, { ...data, expected_version }, options)
  }
  return {
    list: options => page("list", {}, options),
    async get(workspaceId) {
      return read("get", { workspace_id: id(workspaceId) })
    },
    async create({ name, description, workspace_id = randomUUID(), operation_id }) {
      return write("create", { name, description, workspace_id: id(workspace_id) }, { operation_id })
    },
    async update(workspaceId, { name, description, ...options }) {
      return versioned("update", { workspace_id: id(workspaceId), name, description }, options)
    },
    async members(workspaceId, options) {
      return page("members", { workspace_id: id(workspaceId) }, options)
    },
    async inviteHistory(workspaceId, options) {
      return page("invite_history", { workspace_id: id(workspaceId) }, options)
    },
    async invite(workspaceId, { role, expires_in_secs, ...options }) {
      if (expires_in_secs !== undefined) integer(expires_in_secs, 1, 604800)
      return versioned("invite", { workspace_id: id(workspaceId), role: assignable(role), expires_in_secs }, options)
    },
    async revokeInvite(workspaceId, inviteId, options) {
      return versioned("revoke", { workspace_id: id(workspaceId), invite_id: id(inviteId) }, options)
    },
    preview: secret => read("preview", { secret }),
    accept: (secret, options) => write("accept", { secret }, options),
    async changeRole(workspaceId, accountId, role, options) {
      return versioned("change", { workspace_id: id(workspaceId), account_id: id(accountId), role: assignable(role) }, options)
    },
    async remove(workspaceId, accountId, options) {
      return versioned("remove", { workspace_id: id(workspaceId), account_id: id(accountId) }, options)
    },
    async leave(workspaceId, options) {
      return versioned("leave", { workspace_id: id(workspaceId) }, options)
    },
    async transfer(workspaceId, accountId, options) {
      return versioned("transfer", { workspace_id: id(workspaceId), account_id: id(accountId) }, options)
    },
    async acceptTransfer(workspaceId, offerId, options) {
      return versioned("accept_transfer", { workspace_id: id(workspaceId), offer_id: id(offerId) }, options)
    },
    async cancelTransfer(workspaceId, offerId, options) {
      return versioned("cancel_transfer", { workspace_id: id(workspaceId), offer_id: id(offerId) }, options)
    },
    async delete(workspaceId, options) {
      if (options?.confirm !== true) throw new TypeError("Workspace deletion requires confirm: true")
      return versioned("delete", { workspace_id: id(workspaceId), confirm: true }, options)
    },
  }
}
