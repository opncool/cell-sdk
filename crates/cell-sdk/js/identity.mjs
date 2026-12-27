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
function pathOf(cell, path) {
  if (typeof path !== "string" || !/^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/.test(path))
    throw new Error("Invalid path")
  return name(cell) + path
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
function fail(status, body, requestId) {
  const error = new Error("Cell request failed")
  error.status = status
  error.code = body?.name
  error.requestId = requestId
  error.operationId = body?.data?.operation_id
  if (error.code === "OWNERSHIP_BLOCKED") error.workspaces = body?.data?.workspaces
  throw error
}
function unconfirmed(operationId, requestId, pending = false) {
  fail(pending ? 202 : 502, {
    name: pending ? "OPERATION_PENDING" : "OUTCOME_UNKNOWN", data: { operation_id: operationId },
  }, requestId)
}
function sameId(a, b) {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase()
}
function requiresConfirmation(action, data) {
  return action === "revoke" || action === "unbind" || (action === "workspace" &&
    !["get", "list", "members", "preview", "invite_history"].includes(data?.action))
}
// The client-generated operation ID identifies an attempt. It cannot establish its result.
function checkReceipt(status, body, action, command, requestId) {
  const original = command?.operation_id
  if (original && body?.operation_id != null && !sameId(body.operation_id, original))
    unconfirmed(original, requestId)
  const operation = original ?? body?.operation_id
  if (status === 202 || ["pending", "accepted"].includes(body?.status) ||
      ["pending", "accepted"].includes(body?.phase))
    unconfirmed(operation, requestId, true)
  if (!body || typeof body !== "object" || Array.isArray(body))
    unconfirmed(operation, requestId)
  if ((action === "revoke" || action === "unbind") &&
      (body.status !== "confirmed" || body.revoked !== true))
    unconfirmed(operation, requestId)
  if (action !== "workspace" || !requiresConfirmation(action, command)) return
  if (!validId(original) || !sameId(body.operation_id, original) || body.phase !== "done")
    unconfirmed(original, requestId)
  if (command.action === "close") {
    if (!validId(body.account_id)) unconfirmed(original, requestId)
    return
  }
  const result = command.action === "accept" ? body.workspace : body
  if (!result || !validId(result.workspace_id) || !Number.isSafeInteger(result.version) ||
      result.version < 1 || (command.action === "create" && result.version !== 1) ||
      (command.expected_version != null && result.version !== command.expected_version + 1) ||
      (command.workspace_id && !sameId(result.workspace_id, command.workspace_id)))
    unconfirmed(original, requestId)
  if ((command.action === "accept" && typeof body.joined !== "boolean") ||
      (command.action === "transfer" && (!validId(body.transfer?.id) ||
        !sameId(body.transfer.account_id, command.account_id))) ||
      (command.action === "accept_transfer" && (body.role !== "owner" || body.transfer !== null)) ||
      (command.action === "cancel_transfer" && body.transfer !== null) ||
      (command.action === "delete" && body.status !== "deleted") ||
      (command.action === "change" && (!sameId(body.account_id, command.account_id) || body.role !== command.role)) ||
      (command.action === "invite" && (!sameId(body.invite?.workspace_id, command.workspace_id) ||
        !validId(body.invite.id) || body.invite.role !== command.role ||
        typeof body.secret !== "string" || !body.secret)))
    unconfirmed(original, requestId)
}
async function jsonReply(response, action, data) {
  try {
    return await response.json()
  } catch {
    const requestId = response.headers.get("x-request-id")
    if (!response.ok && (response.status < 500 || !requiresConfirmation(action, data)))
      fail(response.status, { name: "INVALID_API_RESPONSE" }, requestId)
    unconfirmed(data?.operation_id, requestId, response.status === 202)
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

export function miniProgram(config, wx) {
  const url = endpoints(config)
  const target = { application_id: config.applicationId, binding_id: config.bindingId }
  let session, loginPromise, generation = 0
  function send(destination, data, method = "POST", token, workspace, action) {
    const header = { "content-type": "application/json" }
    if (action && url.region !== "run") header["X-Cell-Region"] = url.region
    if (token) header["X-Cell-Session"] = token
    if (workspace) header["X-Cell-Workspace"] = workspace
    return new Promise((resolve, reject) => wx.request({
      url: destination, method, header, data, timeout: 15000,
      success: ({ statusCode, data, header }) => resolve({ statusCode, data, header }),
      fail: () => reject(new Error("Cell unavailable")),
    })).catch(error => {
      if (requiresConfirmation(action, data)) unconfirmed(data?.operation_id)
      throw error
    }).then(({ statusCode, data: reply, header }) => {
      const requestId = header?.["x-request-id"] ?? header?.["X-Request-Id"]
      if (statusCode >= 200 && statusCode < 300) {
        if (action) checkReceipt(statusCode, reply, action, data, requestId)
        return reply
      }
      if (statusCode === 401 && action && session === token) session = undefined
      fail(statusCode, reply, requestId)
    })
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
    async request(cell, path, { method = "GET", data, workspace } = {}) {
      return send(url.cell + pathOf(cell, path), data, method, requireSession(), workspace)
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
      const { action, data = {}, cell, path, method, workspace } = await request.json()
      const token = read(key)
      if (!data || typeof data !== "object" || Array.isArray(data)) return respond({}, 400)
      async function send(destination, payload, authenticated, verb = "POST") {
        const headers = { "content-type": "application/json", origin: site }
        if (action !== "request" && url.region !== "run") headers["x-cell-region"] = url.region
        if (authenticated) {
          if (!scoped(token, target.binding_id)) fail(401)
          headers["x-cell-session"] = token
          if (workspace) headers["x-cell-workspace"] = workspace
        }
        let res
        try {
          res = await transport(destination, {
            method: verb, headers, body: verb === "GET" ? undefined : JSON.stringify(payload),
            redirect: "error", signal: AbortSignal.timeout(15000),
          })
        } catch {
          unconfirmed(payload.operation_id)
        }
        const requestId = res.headers.get("x-request-id")
        if (requestId) out.set("x-request-id", requestId)
        if (authenticated && action !== "request" && action !== "complete" && res.status === 401) set(key, "", 0)
        const body = await jsonReply(res, action, payload)
        if (!res.ok) fail(res.status, body, requestId)
        if (action !== "request") checkReceipt(res.status, body, action, payload, requestId)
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
      if (action === "request" && ["GET", "PUT", "POST", "DELETE", "PATCH"].includes(method))
        return respond(await send(url.cell + pathOf(cell, path), data, true, method))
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
      return respond({ code: error.code, operation_id: error.operationId, workspaces: error.workspaces }, error.status || (error instanceof SyntaxError ? 400 : 502))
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
export function webClient(path, transport = fetch) {
  if (typeof path !== "string" || !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path))
    throw new Error("Expected a same-origin handler path")
  async function send(body) {
    let res
    try {
      res = await transport(path, {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "content-type": "application/json", "x-cell-intent": "app" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      })
    } catch (error) {
      if (requiresConfirmation(body.action, body.data)) unconfirmed(body.data?.operation_id)
      throw error
    }
    const requestId = res.headers.get("x-request-id")
    const result = await jsonReply(res, body.action, body.data)
    if (!res.ok) fail(res.status, { name: result?.code, data: result }, requestId)
    if (requiresConfirmation(body.action, body.data))
      checkReceipt(res.status, result, body.action, body.data, requestId)
    else if (res.status === 202)
      unconfirmed(body.data?.operation_id ?? result?.operation_id, requestId, true)
    return result
  }
  const auth = (action, data = {}) => send({ action, data })
  return {
    auth, workspaces: workspaceClient(auth),
    request: (cell, path, { method = "GET", data, workspace } = {}) =>
      send({ action: "request", cell, path, method, data, workspace }),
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
export function workspaceClient(auth, { randomUUID = () => {
  if (!globalThis.crypto?.randomUUID) throw new Error("Provide a secure randomUUID function or explicit IDs")
  return globalThis.crypto.randomUUID()
} } = {}) {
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
