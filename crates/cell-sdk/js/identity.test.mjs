import { test } from "node:test"
import assert from "node:assert/strict"
import { miniProgram, webHandler, webClient, workspaceClient, takeRegistrationInvite } from "./identity.mjs"
const binding = "998a9312-55b1-415f-9230-037c82315e37"
const session = binding + "." + "a".repeat(43)
const config = { space: "folio", origin: "https://reader.example", applicationId: binding,
  redirectUri: "https://reader.example/auth/callback" }

test("mini program coalesces login, scopes its session and clears on rejection", async () => {
  let logins = 0
  const wx = {
    login: args => { ++logins; args.success({ code: "one-time" }) },
    request: ({ url, header, data, success }) => {
      let result
      if (url.endsWith("/start")) result = { binding_id: binding, binding: "proof", state: "state" }
      else if (url.endsWith("/complete")) {
        assert.equal(data.binding_id, binding)
        assert.equal(data.code, "one-time")
        result = { session_token: session, account: { id: 1 } }
      } else {
        assert.equal(header["X-Cell-Session"], session)
        if (url.endsWith("/account")) return success({ statusCode: 401 })
        if (!url.endsWith("/revoke")) {
          assert.equal(url, "https://folio.run.cell.cool/books/family")
          assert.equal(header["X-Cell-Workspace"], binding)
        }
        result = { status: "confirmed", revoked: true }
      }
      success({ statusCode: 200, data: result })
    },
  }
  const client = miniProgram(config, wx)
  const [a, b] = await Promise.all([client.login(), client.login()])
  assert.deepEqual(a, b)
  assert.equal(logins, 1)
  await client.request("books", "/family", { workspace: binding })
  for (const path of ["/..", "//evil.example/", "/%2e%2e", "/a\\b"]) {
    await assert.rejects(client.request("books", path))
  }
  await assert.rejects(client.auth("account"), { status: 401 })
  await assert.rejects(client.request("notes", "/"), { status: 401 })
  await client.login()
  await client.logout()
  await assert.rejects(client.auth("account"), { status: 401 })
})

test("mini program discovers policy and starts a fresh login after an invitation error", async () => {
  const starts = []
  let logins = 0
  const client = miniProgram({ ...config, bindingId: binding }, {
    login: ({ success }) => success({ code: String(++logins) }),
    request: ({ url, header, data, success }) => {
      assert.equal(header["X-Cell-Session"], undefined)
      if (url.endsWith("/applications")) {
        assert.deepEqual(data, { binding_id: binding })
        return success({ statusCode: 200, data: { registration_mode: "invite_only", binding_id: binding, items: [] } })
      }
      if (url.endsWith("/start")) {
        starts.push(data.invite_code)
        return success({ statusCode: 200, data: { binding_id: binding, state: String(starts.length) } })
      }
      assert.ok(url.endsWith("/complete"))
      assert.equal(data.invite_code, undefined)
      assert.equal(data.code, data.state)
      const name = ["REGISTRATION_INVITE_REQUIRED", "REGISTRATION_INVITE_INVALID"][logins - 1]
      if (name) return success({ statusCode: 409, data: { name }, header: { "x-request-id": "attempt" } })
      success({ statusCode: 200, data: { session_token: session, account: { id: 1 } } })
    },
  })
  assert.equal((await client.auth("applications")).registration_mode, "invite_only")
  await assert.rejects(client.login(), { code: "REGISTRATION_INVITE_REQUIRED", requestId: "attempt" })
  await assert.rejects(client.auth("account"), { status: 401 })
  await assert.rejects(client.login({ invite_code: "old" }), { code: "REGISTRATION_INVITE_INVALID" })
  assert.deepEqual(await client.login({ invite_code: "fresh" }), { id: 1 })
  assert.deepEqual(starts, [undefined, "old", "fresh"])
  assert.equal(logins, 3)
})

test("browser takes the registration code once and preserves navigation state", t => {
  const location = new URL(config.origin + "/login?return=home#invite=one%2Btwo&tab=login")
  const state = { route: "login" }
  globalThis.window = { location, history: { state, replaceState(value, _, href) {
    assert.equal(value, state)
    location.href = href
  } } }
  t.after(() => { delete globalThis.window })
  assert.equal(takeRegistrationInvite(), "one+two")
  assert.equal(location.href, config.origin + "/login?return=home#tab=login")
  assert.equal(takeRegistrationInvite(), undefined)
  location.hash = "#operation=resume&invite=another"
  assert.equal(takeRegistrationInvite(), "another")
  assert.equal(location.hash, "#operation=resume")
  location.hash = "#invite=last"
  assert.equal(takeRegistrationInvite(), "last")
  assert.equal(location.hash, "")
})

test("Web server requires a trusted POST and binds the callback to HttpOnly cookies", async () => {
  const handle = webHandler(config, async (url, options) => {
    assert.equal(options.redirect, "error")
    if (url.endsWith("/start")) {
      assert.equal(JSON.parse(options.body).invite_code, "sample")
      return Response.json({ authorization_url: "https://accounts.example", binding: "nonce", state: "state", binding_id: binding })
    }
    if (url.endsWith("/complete")) {
      assert.equal(JSON.parse(options.body).binding, "nonce")
      assert.equal(JSON.parse(options.body).invite_code, undefined)
      return Response.json({ session_token: session, account: { id: 1 }, session: { expires_at: new Date(Date.now() + 60000) } })
    }
    assert.equal(options.headers["x-cell-session"], session)
    return Response.json({ ok: true })
  })
  const post = (action, data, cookie = "", origin = config.origin) =>
    handle(new Request(config.origin, { method: "POST", headers: { origin, cookie, "x-cell-intent": "app" },
      body: JSON.stringify({ action, data }) }))
  assert.equal((await post("start", {}, "", "https://other.example")).status, 403)
  const start = await post("start", { invite_code: "sample" })
  assert.deepEqual(await start.json(), { authorization_url: "https://accounts.example" })
  const flow = start.headers.get("set-cookie").split(";")[0]
  assert.doesNotMatch(flow, /sample/)
  assert.equal((await post("complete", { state: "wrong" }, flow)).status, 403)
  const result = await post("complete", { state: "state", code: "code" }, flow)
  assert.deepEqual(await result.json(), { account: { id: 1 } })
  const cookie = result.headers.getSetCookie().find(v => v.includes(session))
  assert.match(cookie, /^__Host-cell_app_.*; Secure; HttpOnly; Path=\/; SameSite=Lax/)
  assert.equal((await post("account", {}, cookie.split(";")[0])).status, 200)
  assert.equal((await post("account", {})).status, 401)
})

test("Web discovery and fresh login attempts preserve registration errors", async () => {
  const starts = []
  const errors = ["REGISTRATION_INVITE_REQUIRED", "REGISTRATION_INVITE_INVALID", "REGISTRATION_CLOSED"]
  const handle = webHandler({ ...config, bindingId: binding }, async (url, options) => {
    assert.equal(options.headers["x-cell-session"], undefined)
    const body = JSON.parse(options.body)
    if (url.endsWith("/applications")) {
      assert.deepEqual(body, { binding_id: binding })
      return Response.json({ registration_mode: "invite_only", binding_id: binding, items: [] })
    }
    if (url.endsWith("/start")) {
      starts.push(body.invite_code)
      return Response.json({ authorization_url: "https://accounts.example", binding: "nonce",
        binding_id: binding, state: String(starts.length) })
    }
    assert.ok(url.endsWith("/complete"))
    assert.equal(body.code, "oauth-" + body.state)
    assert.equal(body.invite_code, undefined)
    const name = errors[starts.length - 1]
    return Response.json({ name }, { status: 409, headers: { "x-request-id": "attempt" } })
  })
  let cookie = ""
  const client = webClient("/api/auth", async (path, options) => {
    const res = await handle(new Request(config.origin + path, {
      ...options, headers: { ...options.headers, origin: config.origin, cookie },
    }))
    cookie = res.headers.get("set-cookie")?.split(";")[0] || ""
    return res
  })
  assert.equal((await client.auth("applications")).registration_mode, "invite_only")
  await assert.rejects(client.auth("start", { intent: "bind", invite_code: "sample" }), { status: 400 })
  for (const [i, invite_code] of [undefined, "old", "fresh"].entries()) {
    const state = String(i + 1)
    await client.auth("start", { invite_code })
    const complete = () => client.auth("complete", { code: "oauth-" + state, state })
    await assert.rejects(complete(), { code: errors[i], status: 409, requestId: "attempt" })
    await assert.rejects(complete(), { status: 403 })
  }
  assert.deepEqual(starts, [undefined, "old", "fresh"])
})

test("pending logout clears local sessions without confirming a remote revoke", async () => {
  const pending = { status: "pending", revoked: false, operation_id: binding }
  const client = miniProgram(config, {
    login: ({ success }) => success({ code: "once" }),
    request: ({ url, success }) => success(url.endsWith("/revoke")
      ? { statusCode: 202, data: pending }
      : { statusCode: 200, data: { binding_id: binding, session_token: session } }),
  })
  await client.login()
  await assert.rejects(client.logout(), { code: "OPERATION_PENDING", operationId: binding })
  await assert.rejects(client.auth("account"), { status: 401 })
  const handle = webHandler(config, async () => Response.json(pending, { status: 202 }))
  const res = await handle(new Request(config.origin, {
    method: "POST", body: JSON.stringify({ action: "revoke" }),
    headers: { origin: config.origin, "x-cell-intent": "app", cookie: "__Host-cell_app_folio_" + binding + "=" + session },
  }))
  assert.equal(res.status, 202)
  assert.deepEqual(await res.json(), { code: "OPERATION_PENDING", operation_id: binding })
  assert.match(res.headers.get("set-cookie"), /Max-Age=0/)
})

test("mini program keeps the account after a rejected business call, clears explicit revokes", async () => {
  const client = miniProgram(config, {
    login: ({ success }) => success({ code: "once" }),
    request: ({ url, success }) => {
      if (url.endsWith("/family"))
        return success({ statusCode: 401, header: { "x-request-id": "business" } })
      if (url.endsWith("/revoke"))
        return success({ statusCode: 200, data: { status: "confirmed", revoked: true } })
      success({ statusCode: 200, data: { binding_id: binding, session_token: session, account: { id: 1 } } })
    },
  })
  await client.login()
  await assert.rejects(client.request("books", "/family", { workspace: binding }),
    { status: 401, requestId: "business" })
  assert.equal((await client.auth("account")).account.id, 1)
  assert.equal((await client.auth("revoke")).revoked, true)
  await assert.rejects(client.auth("account"), { status: 401 })
})

test("logout detaches unfinished login and revokes only its late result", async () => {
  const waiting = []
  const revoked = []
  let count = 0
  const client = miniProgram(config, {
    login: ({ success }) => success({ code: String(++count) }),
    request: ({ url, header, success }) => {
      if (url.endsWith("/complete")) return waiting.push(success)
      if (url.endsWith("/revoke")) revoked.push(header["X-Cell-Session"])
      success({ statusCode: 200, data: {
        binding_id: binding, status: "confirmed", revoked: true, used: header["X-Cell-Session"],
      } })
    },
  })
  const old = client.login()
  await new Promise(resolve => setImmediate(resolve))
  await client.logout()
  const fresh = client.login()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(waiting.length, 2)
  const next = binding + "." + "b".repeat(43)
  waiting[1]({ statusCode: 200, data: { session_token: next } })
  await fresh
  waiting[0]({ statusCode: 200, data: { session_token: session } })
  await assert.rejects(old, /cancelled/)
  assert.deepEqual(revoked, [session])
  assert.equal((await client.auth("account")).used, next)
})

test("Web flow limits applications, pins the selected instance, validates rotated session binding", async () => {
  const other = "f1791d78-c06e-455a-82b8-242c829811c4"
  const key = "__Host-cell_app_folio_" + binding + "_" + binding + "=" + session
  const handle = webHandler({ ...config, bindingId: binding, additionalApplicationIds: [other] },
    async (url, options) => {
      assert.equal(options.headers["x-cell-session"], session)
      if (url.endsWith("/family")) return Response.json({}, { status: 401 })
      assert.equal(JSON.parse(options.body).application_id, other)
      if (url.endsWith("/start"))
        return Response.json({ authorization_url: "https://accounts.example", binding: "proof", state: "state", binding_id: binding })
      return Response.json({ session_token: other + "." + "a".repeat(43), session: { expires_at: new Date(Date.now() + 60000) } })
    })
  const post = (body, cookie = key) => handle(new Request(config.origin, {
    method: "POST", headers: { origin: config.origin, cookie, "x-cell-intent": "app" },
    body: JSON.stringify(body),
  }))
  const rejected = await post({ action: "request", method: "GET", cell: "books", path: "/family" })
  assert.equal(rejected.status, 401)
  assert.equal(rejected.headers.has("set-cookie"), false)
  const start = { action: "start", data: { intent: "bind", application_id: other } }
  assert.equal((await post({ action: "start", data: { application_id: "unknown" } })).status, 400)
  assert.equal((await post(start, "")).status, 401)
  const flow = (await post(start)).headers.get("set-cookie").split(";")[0]
  const callback = await post({ action: "complete", data: { code: "code", state: "state", application_id: binding } }, key + "; " + flow)
  assert.equal(callback.status, 502)
  assert.equal(callback.headers.getSetCookie().length, 1)
  assert.match(callback.headers.get("set-cookie"), /_flow=;.*Max-Age=0/)
})

test("workspace creation exposes stable IDs on a lost reply without retrying", async () => {
  const sent = []
  const teams = workspaceClient(async (action, data) => {
    assert.equal(action, "workspace")
    sent.push(data)
    if (sent.length === 1) throw new Error("No reply")
    return { workspace_id: data.workspace_id, version: 1, name: data.name, operation_id: data.operation_id, phase: "done" }
  })
  const input = { name: "Team", description: "Winter release" }
  const error = await teams.create(input).catch(e => e)
  assert.equal(sent.length, 1)
  assert.equal(error.workspaceId, sent[0].workspace_id)
  assert.equal(error.operationId, sent[0].operation_id)
  assert.notEqual(error.operationId, error.workspaceId)
  const result = await teams.create({ ...input, workspace_id: error.workspaceId, operation_id: error.operationId })
  assert.deepEqual(sent[0], sent[1])
  assert.ok(!("expected_version" in sent[0]))
  assert.equal(result.workspace_id, error.workspaceId)
  assert.equal(result.operation_id, error.operationId)
  assert.notEqual((await teams.create(input)).workspace_id, result.workspace_id)
})

test("workspace actions use explicit scopes, roles and version guards", async () => {
  const id = crypto.randomUUID(), actor = crypto.randomUUID(), offer = crypto.randomUUID()
  const sent = []
  const teams = workspaceClient(async (_, body) => {
    sent.push(body)
    const updated = { workspace_id: id, version: 5, operation_id: body.operation_id, phase: "done" }
    switch (body.action) {
      case "change": return { ...updated, account_id: actor, role: body.role }
      case "transfer": return { ...updated, transfer: { id: offer, account_id: actor } }
      case "cancel_transfer": return { ...updated, transfer: null }
      case "accept_transfer": return { ...updated, transfer: null, role: "owner" }
      case "invite": return { ...updated, invite: { workspace_id: id, role: body.role, id: offer }, secret: "once" }
      case "accept": return { workspace: { workspace_id: id, version: 5 }, joined: true, operation_id: body.operation_id, phase: "done" }
      case "delete": return { ...updated, status: "deleted" }
      default: return updated
    }
  })
  const guard = { expected_version: 4 }
  await teams.get(id)
  await teams.update(id, { ...guard, name: "Renamed", description: null })
  await teams.invite(id, { ...guard, role: "editor", expires_in_secs: 3600 })
  await teams.revokeInvite(id, offer, guard)
  await teams.changeRole(id, actor, "viewer", guard)
  await teams.remove(id, actor, guard)
  await teams.transfer(id, actor, guard)
  await teams.cancelTransfer(id, offer, guard)
  await teams.acceptTransfer(id, offer, guard)
  await teams.leave(id, guard)
  await teams.delete(id, { ...guard, confirm: true })
  assert.deepEqual(sent.map(d => d.action), [
    "get", "update", "invite", "revoke", "change", "remove", "transfer",
    "cancel_transfer", "accept_transfer", "leave", "delete",
  ])
  assert.ok(sent.every(d => d.workspace_id === id))
  assert.ok(!sent[0].operation_id)
  assert.equal(new Set(sent.slice(1).map(d => d.operation_id)).size, 10)
  assert.equal(sent[1].description, null)
  assert.equal(sent[2].expires_in_secs, 3600)
  assert.equal(sent[3].invite_id, offer)
  assert.equal(sent[4].role, "viewer")
  assert.ok(sent.slice(1).every(d => d.expected_version === guard.expected_version))
  assert.equal(sent[6].account_id, actor)
  assert.equal(sent[8].offer_id, offer)
  assert.equal(sent.at(-1).confirm, true)
  await teams.preview("one-time")
  await teams.accept("one-time")
  assert.equal(sent.at(-1).secret, "one-time")
  assert.ok(!("expected_version" in sent.at(-1)))
  assert.equal(sent.at(-2).action, "preview")
  const count = sent.length
  for (const invalid of [
    teams.changeRole(id, actor, "owner", guard), teams.invite(id, { ...guard, role: "owner" }),
    teams.invite(id, { ...guard, role: "viewer", expires_in_secs: 0 }),
    teams.get(""), teams.create({ name: "Invalid", operation_id: "wrong" }),
    teams.update(id, { name: "Missing version" }), teams.invite(id, { role: "editor" }),
    teams.revokeInvite(id, offer), teams.changeRole(id, actor, "viewer"), teams.remove(id, actor),
    teams.transfer(id, actor), teams.acceptTransfer(id, offer, { expected_version: 1.5 }),
    teams.cancelTransfer(id, offer), teams.leave(id), teams.delete(id, { confirm: true }),
    teams.delete(id, guard), teams.delete(id, { ...guard, confirm: "true" }),
  ]) await assert.rejects(invalid)
  assert.equal(sent.length, count)
})

test("workspace paging preserves field order, scope and exact page counts", async () => {
  const requests = []
  const teams = workspaceClient(async (_, data) => {
    requests.push(data)
    return { items: [], page_index: data.page_index, page_size: data.page_size, total_items: 0, total_pages: 0 }
  })
  await teams.list({ page_size: 5, page_index: 1, order_by: ["name.asc", "workspace_id.desc"] })
  await teams.members(binding, { order_by: ["role.desc"] })
  await teams.inviteHistory(binding, { order_by: ["status.asc", "expires_at.desc"] })
  assert.deepEqual(requests[0], { action: "list", page_index: 1, page_size: 5, order_by: ["name.asc", "workspace_id.desc"] })
  assert.deepEqual(requests[2], {
    action: "invite_history", workspace_id: binding, page_index: 0, page_size: 20,
    order_by: ["status.asc", "expires_at.desc"],
  })
  for (const params of [{ page_index: 2 ** 53 }, { page_size: 101 }, { page_size: -1 }, { order_by: "name.asc" },
    { order_by: ["id.asc"] }, { order_by: ["role.desc"] }, { order_by: ["name.asc", "name.desc"] }, { order_by: ["name.other"] }])
    await assert.rejects(teams.list(params))
  assert.equal(requests.length, 3)
  for (const total_items of [2 ** 53, 1]) {
    const broken = workspaceClient(async () => ({
      items: [], page_index: 0, page_size: 20, total_items, total_pages: Math.ceil(total_items / 20),
    }))
    await assert.rejects(broken.list())
  }
})

const blockers = [{ workspace_id: binding, name: "Studio", status: "active", version: 1 }]

test("Mini Program workspace calls reuse the app session and optional UUID source", async () => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()]
  const client = miniProgram({ ...config, randomUUID: () => ids.shift() }, {
    login: ({ success }) => success({ code: "once" }),
    request({ url, success, header, data }) {
      if (url.endsWith("/workspace")) {
        assert.equal(header["X-Cell-Session"], session)
        if (data.action === "create") return success({ statusCode: 200, data: { workspace_id: data.workspace_id, version: 1, operation_id: data.operation_id, phase: "done" } })
        return success({ statusCode: 409, data: {
          name: "OWNERSHIP_BLOCKED", data: { workspaces: blockers },
        } })
      }
      success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
    },
  })
  const [workspace_id, operation_id] = ids
  await client.login()
  assert.deepEqual(await client.workspaces.create({ name: "Studio" }), { workspace_id, version: 1, operation_id, phase: "done" })
  await assert.rejects(client.auth("workspace", { action: "close", operation_id: crypto.randomUUID(), confirm: true }), {
    workspaces: blockers,
  })
})

test("Web workspace client uses the same-origin handler and retains safe ownership blockers", async () => {
  const key = "__Host-cell_app_folio_" + binding + "=" + session
  const handle = webHandler(config, async (url, options) => {
    assert.equal(options.headers["x-cell-session"], session)
    if (url.endsWith("/document")) {
      assert.equal(options.headers["x-cell-workspace"], binding)
      return Response.json({ text: "Shared" })
    }
    const op = JSON.parse(options.body)
    if (op.action === "invite") {
      assert.equal(op.role, "editor")
      assert.equal(op.expected_version, 1)
      return Response.json({
        workspace_id: op.workspace_id, version: 2, operation_id: op.operation_id, phase: "done",
        invite: { id: binding, workspace_id: op.workspace_id, created_by: binding, role: op.role }, secret: "once",
      })
    }
    return Response.json({ name: "OWNERSHIP_BLOCKED", data: {
      workspaces: blockers,
    } }, { status: 409, headers: { "x-request-id": "check" } })
  })
  const client = webClient("/api/auth", (path, options) => {
    assert.equal(path, "/api/auth")
    assert.equal(options.redirect, "error")
    assert.equal(options.credentials, "same-origin")
    return handle(new Request(config.origin + path, {
      ...options, headers: { ...options.headers, origin: config.origin, cookie: key },
    }))
  })
  for (const path of ["//elsewhere.example", "/../path", "/bad\\path", "https://reader.example/"])
    assert.throws(() => webClient(path))
  const invite = await client.workspaces.invite(binding, { role: "editor", expected_version: 1 })
  assert.equal(invite.version, 2)
  assert.equal(invite.invite.workspace_id, binding)
  assert.equal(invite.secret, "once")
  assert.deepEqual(await client.request("team-docs", "/document", { workspace: binding }), { text: "Shared" })
  await assert.rejects(client.auth("workspace", { action: "close", operation_id: crypto.randomUUID(), confirm: true }), {
    code: "OWNERSHIP_BLOCKED", status: 409, requestId: "check",
    workspaces: blockers,
  })
})

test("the Mini Program pins regional login and keeps routing headers off application requests", async () => {
  const runtime = "https://folio.us-1.example.test"
  const options = { ...config, region: "us-1", runtime, bindingId: binding }
  for (const value of [
    { ...options, region: "" },
    { ...options, region: "us-1\nother" },
    { ...options, runtime: undefined },
    { ...options, runtime: "https://folio.run.example.test" },
    { ...options, runtime: "https://sibling.us-1.example.test" },
  ]) assert.throws(() => miniProgram(value, {}))

  const seen = []
  const client = miniProgram(options, {
    login: ({ success }) => success({ code: "test" }),
    request: ({ url, header, success }) => {
      const action = url.split("/").at(-1)
      seen.push([url,header["X-Cell-Region"]])
      success({ statusCode: 200, data: {
        binding_id: binding, session_token: session, account: { id: 1 },
        ...(action === "revoke" && { status: "confirmed", revoked: true }),
      } })
    },
  })
  await client.auth("applications")
  await client.login()
  await client.auth("account")
  await client.request("books", "/family")
  await client.logout()
  const auth = "https://api.cell.cool/applications/folio/auth/"
  assert.deepEqual(seen, [
    [auth + "applications", "us-1"], [auth + "start", "us-1"], [auth + "complete", "us-1"],
    [auth + "account", "us-1"], [runtime + "/books/family", undefined], [auth + "revoke", "us-1"],
  ])
})

test("Web login state and session cookies cannot cross regions for a same-named Space", async () => {
  const runtime = "https://folio.us-1.example.test"
  const regional = { ...config, runtime, region: "us-1", bindingId: binding }
  const consent = "https://console.example.test/app/authorize-app?state=test&region=us-1"
  const calls = []
  const app = webHandler(regional, async (url, options) => {
    calls.push([url, options.headers["x-cell-region"]])
    if (url.endsWith("/start")) return Response.json({
      authorization_url: consent, binding: "nonce", state: "test", binding_id: binding,
    })
    if (url.endsWith("/complete")) return Response.json({
      session_token: session, account: { id: 1 }, session: { expires_at: new Date(Date.now() + 60000) },
    })
    return Response.json({ ok: true })
  })
  const other = webHandler({ ...regional, runtime: "https://folio.hk-1.example.test", region:"hk-1" },
    () => { throw new Error("The foreign session must not reach a service") })
  const post = (handler, body, cookie = "") =>
    handler(new Request(config.origin, {
      method: "POST", headers: { origin: config.origin, cookie, "x-cell-intent": "app" },
      body: JSON.stringify(body),
    }))
  const start = await post(app, { action: "start", region: "hk-1" })
  assert.equal((await start.json()).authorization_url, consent)
  const flow = start.headers.get("set-cookie").split(";")[0]
  const complete = { action: "complete", data: { state:"test", code:"code" } }
  assert.equal((await post(other, complete, flow)).status, 403)
  const response = await post(app, complete, flow)
  const cookie = response.headers.getSetCookie().find(v => v.includes(session)).split(";")[0]
  assert.equal((await post(other, {action: "account"}, cookie)).status, 401)
  assert.equal((await post(app, {action:"account"}, cookie)).status, 200)
  assert.equal((await post(app, {action:"request", method:"GET", cell:"books", path:"/family"}, cookie)).status, 200)
  const auth = "https://api.cell.cool/applications/folio/auth/"
  assert.deepEqual(calls, [
    [auth+"start","us-1"], [auth+"complete","us-1"], [auth+"account","us-1"],
    [runtime+"/books/family",undefined],
  ])
})

test("Web workspace writes reject unreadable and mismatched receipts without replay", async () => {
  const workspace_id = crypto.randomUUID(), operation_id = crypto.randomUUID()
  const headers = { "x-request-id": "check-web", "content-type": "application/json" }
  const payload = { name: "Studio", workspace_id, operation_id }
  for (const reply of [
    () => new Response('{"workspace_id":', { headers }),
    () => new Response("<html>please wait</html>", { headers }),
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error("lost body")) } }), { headers }),
    ...[{}, null, [], { workspace_id }, { workspace_id, version: 0 }, { workspace_id: binding, version: 1 },
      { workspace_id, version: 1, operation_id: binding, phase: "done" },
      { workspace_id, version: 1, phase: "done" }, { workspace_id, version: 1, operation_id },
      { workspace_id, version: 1, operation_id, phase: "rejected" }].map(data => () => Response.json(data, { headers })),
  ]) {
    let count = 0
    const handler = webHandler(config, async () => { count++; return reply() })
    const client = webClient("/auth", (path, opts) => handler(new Request(config.origin + path, {
      ...opts, headers: { ...opts.headers, origin: config.origin, cookie: "__Host-cell_app_folio_" + binding + "=" + session },
    })))
    await assert.rejects(client.workspaces.create(payload), {
      code: "OUTCOME_UNKNOWN", operationId: operation_id, workspaceId: workspace_id, requestId: "check-web",
    })
    assert.equal(count, 1)
  }
})

test("Web clients check the final hop and keep the original IDs on ambiguous writes", async () => {
  const workspace_id = crypto.randomUUID(), operation_id = crypto.randomUUID()
  const input = { workspace_id, operation_id, name: "Studio" }
  const headers = { "x-request-id": "last-hop" }
  const expected = { code: "OUTCOME_UNKNOWN", requestId: "last-hop", operationId: operation_id }
  for (const reply of [
    () => Response.json({ ...input, version: 1, phase: "rejected" }, { headers }),
    () => Response.json({ ...input, version: 2, phase: "done" }, { headers }),
    () => new Response("upstream timeout", { status: 504, headers }),
    () => new Response("{", { headers }),
  ]) {
    const client = webClient("/auth", async () => reply())
    await assert.rejects(client.auth("workspace", { action: "create", ...input }), expected)
    await assert.rejects(client.workspaces.create(input), { ...expected, workspaceId: workspace_id })
  }
  const offline = webClient("/auth", async () => { throw new TypeError("connection lost") })
  await assert.rejects(offline.auth("workspace", { action: "close", operation_id, confirm: true }),
    { code: "OUTCOME_UNKNOWN", operationId: operation_id })
  const handler = webHandler(config, async () => new Response("{", { headers }))
  const res = await handler(new Request(config.origin + "/auth", {
    method: "POST", headers: { origin: config.origin, "x-cell-intent": "app",
      cookie: "__Host-cell_app_folio_" + binding + "=" + session },
    body: JSON.stringify({ action: "workspace", data: { action: "create", ...input } }),
  }))
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { code: "OUTCOME_UNKNOWN", operation_id })
})

test("Mini Program writes need matching receipts and retain request correlation", async () => {
  const workspace_id = crypto.randomUUID(), operation_id = crypto.randomUUID()
  const input = { name: "Studio", workspace_id, operation_id }
  let response, writes = 0
  const client = miniProgram(config, {
    login: ({ success }) => success({ code: "once" }),
    request({ url, success, fail }) {
      if (!url.endsWith("/workspace")) return success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
      writes++
      if (!response) return fail()
      success({ ...response, header: { "X-Request-Id": "check-app" } })
    },
  })
  await client.login()
  const ids = { operationId: operation_id, workspaceId: workspace_id, requestId: "check-app" }
  for (const data of [null, {}, "invalid", { workspace_id: binding, version: 1 }]) {
    response = { statusCode: 200, data }
    await assert.rejects(client.workspaces.create(input), { code: "OUTCOME_UNKNOWN", ...ids })
  }
  response = { statusCode: 202, data: { operation_id, status: "pending" } }
  await assert.rejects(client.workspaces.create(input), { code: "OPERATION_PENDING", ...ids })
  response = { statusCode: 200, data: { workspace_id, version: 1, name: input.name, operation_id, phase: "done" } }
  assert.equal((await client.workspaces.create(input)).workspace_id, workspace_id)
  assert.equal(writes, 6)
  response = null
  await assert.rejects(client.auth("workspace", { action: "close", operation_id, confirm: true }),
    { code: "OUTCOME_UNKNOWN", operationId: operation_id })
  assert.equal(writes, 7)
})

test("custom transports cannot acknowledge a different or unconfirmed operation", async () => {
  const workspace_id = crypto.randomUUID(), operation_id = crypto.randomUUID()
  const opts = { expected_version: 2, operation_id, confirm: true }
  const valid = { workspace_id, version: 3, status: "deleted", operation_id, phase: "done" }
  for (const reply of [
    { ...valid, status: "active" }, { ...valid, version: 2 }, { ...valid, version: 4 }, { ...valid, version: 1.5 },
    { ...valid, operation_id: binding }, { ...valid, workspace_id: binding }, null,
  ]) {
    const teams = workspaceClient(async () => reply)
    await assert.rejects(teams.delete(workspace_id, opts), {
      code: "OUTCOME_UNKNOWN", operationId: operation_id, workspaceId: workspace_id,
    })
  }
  await assert.rejects(workspaceClient(async () => { throw Object.freeze(new Error("lost")) })
    .delete(workspace_id, opts), { code: "OUTCOME_UNKNOWN", operationId: operation_id, workspaceId: workspace_id })
  const conflict = Object.freeze(Object.assign(new Error("conflict"), {
    status: 409, code: "STALE_VERSION", requestId: "app-trace",
  }))
  await assert.rejects(workspaceClient(async () => { throw conflict }).delete(workspace_id, opts), {
    status: 409, code: "STALE_VERSION", requestId: "app-trace",
    operationId: operation_id, workspaceId: workspace_id,
  })
  await assert.rejects(workspaceClient(async () => ({ ...valid, phase: "accepted" }))
    .delete(workspace_id, opts), { code: "OPERATION_PENDING", operationId: operation_id })
  assert.deepEqual(await workspaceClient(async () => valid).delete(workspace_id, opts), { ...valid, operation_id })
})

test("a dropped upstream write keeps the original operation and workspace IDs", async () => {
  const operation_id = crypto.randomUUID(), workspace_id = crypto.randomUUID()
  const handler = webHandler(config, async () => { throw new TypeError("synthetic upstream disconnect") })
  const client = webClient("/auth", (path, opts) => handler(new Request(config.origin + path, {
    ...opts, headers: { ...opts.headers, origin: config.origin, cookie: "__Host-cell_app_folio_" + binding + "=" + session },
  })))
  await assert.rejects(client.workspaces.create({ name: "team", workspace_id, operation_id }), {
    code: "OUTCOME_UNKNOWN", operationId: operation_id, workspaceId: workspace_id,
  })
})

test("an invite or ownership transfer needs its action-specific receipt", async () => {
  const op = { operation_id: crypto.randomUUID(), expected_version: 1 }
  const teams = workspaceClient(async () => ({ workspace_id: binding, version: 2, operation_id: op.operation_id, phase: "done" }))
  await assert.rejects(teams.invite(binding, { ...op, role: "viewer" }), { code: "OUTCOME_UNKNOWN" })
  await assert.rejects(teams.transfer(binding, crypto.randomUUID(), op), { code: "OUTCOME_UNKNOWN" })
  await assert.rejects(teams.accept("once", op), { code: "OUTCOME_UNKNOWN" })
})
