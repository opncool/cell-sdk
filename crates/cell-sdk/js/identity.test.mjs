import { test } from "node:test"
import assert from "node:assert/strict"
import { miniProgram, webHandler, webClient, workspaceClient, takeRegistrationInvite, uploadFile } from "./identity.mjs"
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
    return teamResult(data)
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
      case "change": return { ...updated, account_id: actor, role: body.role, joined_at: stamp }
      case "update": return teamResult(body)
      case "transfer": return { ...teamResult(body), transfer: { ...windowDates, status: "pending", id: offer, account_id: actor } }
      case "cancel_transfer":
      case "accept_transfer": return { ...teamResult(body), offer_id: offer }
      case "revoke": return { ...updated, invite_id: offer }
      case "remove":
      case "leave": return { ...updated, account_id: actor }
      case "invite": return { ...updated, invite: { ...windowDates, created_by: binding, workspace_id: id, role: body.role, id: offer }, secret: "once" }
      case "accept": return { workspace: { ...teamResult(updated), role: "editor" }, joined: true, operation_id: body.operation_id, phase: "done" }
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
        if (data.action === "create") return success({ statusCode: 200, data: teamResult(data) })
        return success({ statusCode: 409, data: {
          name: "OWNERSHIP_BLOCKED", data: { workspaces: blockers },
        } })
      }
      success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
    },
  })
  const [workspace_id, operation_id] = ids
  await client.login()
  assert.deepEqual(await client.workspaces.create({ name: "Studio" }), teamResult({ workspace_id, operation_id }))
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
        invite: { ...windowDates, id: binding, workspace_id: op.workspace_id, created_by: binding, role: op.role }, secret: "once",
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
  assert.deepEqual(await client.request("team-docs", "/document", { workspace: binding }), { status: 200, body: { text: "Shared" }, requestId: undefined })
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
  response = { statusCode: 200, data: teamResult(input) }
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

const stamp = "2026-01-02T03:04:05Z"
const windowDates = { created_at: stamp, expires_at: "2026-01-03T03:04:05Z" }
function teamResult({ workspace_id, operation_id, name = "Studio", description = null, expected_version = 0 }) {
  return {
    workspace_id, operation_id, phase: "done", version: expected_version + 1,
    name: name.trim(), description: description?.trim() || null, status: "active", role: "owner",
    owner_account_id: binding, owner_joined_at: stamp, joined_at: stamp,
    created_at: stamp, updated_at: stamp, transfer: null,
  }
}

// Use real SDK adapters. Only the outer account provider and application are replaced.
async function clients(reply) {
  const handler = webHandler(config, async (_, options) => {
    const { status, data } = reply(options.body && JSON.parse(options.body))
    const init = { status, headers: { "x-request-id": "trace" } }
    return status === 204 ? new Response(null, init) : Response.json(data, init)
  })
  const web = webClient("/api/auth", (path, options) => handler(new Request(config.origin + path, {
    ...options, headers: { ...options.headers, origin: config.origin, cookie: "__Host-cell_app_folio_" + binding + "=" + session },
  })))
  const mini = miniProgram(config, {
    login: ({ success }) => success({ code: "synthetic" }),
    request({ url, success, data }) {
      if (url.endsWith("/start") || url.endsWith("/complete"))
        return success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
      const result = reply(typeof data === "string" ? JSON.parse(data) : data)
      success({ statusCode: result.status, data: url.endsWith("/workspace") ? result.data : JSON.stringify(result.data),
        header: { "X-Request-ID": "trace" } })
    },
  })
  await mini.login()
  return [web, mini]
}

test("all transports verify the complete Workspace result and the requested change", async () => {
  const input = { workspace_id: crypto.randomUUID(), operation_id: crypto.randomUUID(), name: " Studio ", description: "A" }
  let data = teamResult(input)
  const adapters = (await clients(() => ({ status: 200, data }))).map(c => c.workspaces)
  adapters.push(workspaceClient(async () => data))
  for (const api of adapters) {
    data = teamResult(input)
    assert.equal((await api.create(input)).role, "owner")
    const ids = { operationId: input.operation_id, workspaceId: input.workspace_id, code: "OUTCOME_UNKNOWN" }
    for (const bad of [
      { role: "viewer" }, { owner_account_id: null }, { name: "Unrelated" },
      { description: "other" }, { status: "deleted" }, { joined_at: undefined },
      { transfer: {} }, { owner_joined_at: "broken" }, { created_at: "0" },
      { updated_at: "2025-12-31T00:00:00Z" },
    ]) {
      data = { ...teamResult(input), ...bad }
      await assert.rejects(api.create(input), ids)
    }
    data = { ...teamResult(input), version: 2 }
    await assert.rejects(api.update(input.workspace_id, { ...input, expected_version: 1, name: "Other" }), ids)
    await assert.rejects(api.remove(input.workspace_id, binding, { expected_version: 1, operation_id: input.operation_id }), ids)
    await assert.rejects(api.revokeInvite(input.workspace_id, binding, { expected_version: 1, operation_id: input.operation_id }), ids)
  }
})

test("Web and Mini Program preserve JSON inputs, HTTP results, denial and asynchronous acceptance", async () => {
  let status = 201
  const adapters = await clients(data => ({ status, data }))
  for (const client of adapters) {
    const call = data => client.request("books", "/test", { method: "POST", data })
    status = 201
    for (const body of [null, true, false, 0, "text", [1, 2], { ok: true },
      { phase: "pending" }, { phase: "rejected", status: "pending" }]) {
      assert.deepEqual(await call(body), { status, body, requestId: "trace" })
    }
    status = 204
    assert.deepEqual(await call({}), { status, body: null, requestId: "trace" })
    status = 202
    await assert.rejects(call({ ok: true }), { status, code: "OPERATION_PENDING", requestId: "trace" })
    status = 409
    await assert.rejects(call({ name: "CONFLICT" }), { status, code: "CONFLICT", requestId: "trace" })
    await assert.rejects(client.request("books", "/test", { data: false }), TypeError)
    await assert.rejects(call(Number.NaN), TypeError)
    await assert.rejects(call(Infinity), TypeError)
  }
})

test("business writes distinguish acceptance, a missing result and a returned JSON null", async () => {
  const operation_id = crypto.randomUUID()
  const attempts = []
  const web = webClient("/auth", async (_, options) => {
    attempts.push(JSON.parse(options.body).data)
    return new Response(null, { status: attempts.length === 1 ? 202 : 200, headers: { "x-request-id": "trace" } })
  })
  const options = { method: "POST", data: { operation_id } }
  await assert.rejects(web.request("books", "/start", options),
    { status: 202, code: "OPERATION_PENDING", requestId: "trace", operationId: operation_id })
  await assert.rejects(web.request("books", "/start", options),
    { status: 502, code: "OUTCOME_UNKNOWN", requestId: "trace", operationId: operation_id })
  assert.equal(attempts.length, 2)
  let status = 200
  const app = miniProgram(config, {
    login: ({ success }) => success({ code: "synthetic" }),
    request({ url, success }) {
      if (url.endsWith("/start") || url.endsWith("/complete"))
        return success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
      success({ statusCode: status, header: { "x-request-id": "trace" } })
    },
  })
  await app.login()
  await assert.rejects(app.request("books", "/write", options),
    { status: 502, code: "OUTCOME_UNKNOWN", requestId: "trace", operationId: operation_id })
  status = 202
  await assert.rejects(app.request("books", "/write", options),
    { status: 202, code: "OPERATION_PENDING", requestId: "trace", operationId: operation_id })
  status = 204
  assert.deepEqual(await app.request("books", "/write", options), { status, body: null, requestId: "trace" })
})

const storage = "https://objects.example"
const uploadUrl = storage + "/files/private/stage?part=1&sig=synthetic%2Fproof"
const fileBytes = () => Uint8Array.of(0, 128, 255, 32).buffer
const fileInfo = {
  path: "file.bin", size: 4, version: crypto.randomUUID(), content_type: "application/octet-stream", upload_id: binding,
  created_at: 1770000000, updated_at: 1770000001,
}
const snapshot = {
  "Content-Type": fileInfo.content_type, "X-Request-Id": "get-1", "Content-Length": String(fileInfo.size),
  "X-File-Version": fileInfo.version, ETag: '"' + fileInfo.version + '"',
}
const ticket = () => ({ upload_id: binding, url: uploadUrl, expires_at: Math.floor(Date.now() / 1000) + 60 })
const sampleFile = (kind, patch) => ({
  path: "file.bin", file: kind === "Web" ? new Blob([fileBytes()]) : fileBytes(),
  upload_id: binding, workspace: binding, ...patch,
})

// Pass through the real handler on the Web. The simulated storage service
// never sees the application login, even on a failing or interrupted PUT.
async function appFiles(kind, handle, uploadOrigins = [storage]) {
  if (kind === "Web") {
    const handler = webHandler(config, async (url, init) => {
      const { method, headers, body } = init
      assert.equal(headers["x-cell-session"], session)
      assert.equal(init.redirect, "error")
      const result = handle({ url, method, data: body && JSON.parse(body), headers })
      const { status = 200, data, header } = result
      if (data instanceof ArrayBuffer) return new Response(data, { status, headers: header })
      return Response.json(data, { status, headers: header })
    })
    return webClient("/api/auth", async (url, init) => {
      if (url !== "/api/auth") {
        const status = handle({ url, method: init.method, data: init.body, headers: init.headers, init }).status
        return new Response(null, { status })
      }
      assert.equal(init.credentials, "same-origin")
      const result = await handler(new Request(config.origin + url, {
        ...init, headers: { ...init.headers, origin: config.origin, cookie: "__Host-cell_app_folio_" + binding + "=" + session },
      }))
      assert.equal(result.headers.has("set-cookie"), false)
      assert.equal(result.headers.has("x-cell-session"), false)
      if (JSON.parse(init.body).action === "download" && result.ok && result.status !== 202) {
        assert.equal(result.headers.get("content-disposition"), "attachment")
        assert.equal(result.headers.get("x-content-type-options"), "nosniff")
        assert.equal(result.headers.get("cache-control"), "no-store")
      }
      return result
    }, { uploadOrigins })
  }
  const client = miniProgram({ ...config, uploadOrigins }, {
    login: ({ success }) => success({ code: "synthetic" }),
    request(init) {
      const { url, method, data, header: headers, success } = init
      if (url.endsWith("/start") || url.endsWith("/complete"))
        return success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
      if (method !== "PUT") assert.equal(headers["X-Cell-Session"], session)
      const result = handle({ url, method, data: typeof data === "string" ? JSON.parse(data) : data, headers, init })
      const body = init.responseType === "arraybuffer" && !(result.data instanceof ArrayBuffer)
        ? new TextEncoder().encode(JSON.stringify(result.data)).buffer : result.data
      success({ statusCode: result.status ?? 200,
        data: init.dataType === "text" && init.responseType !== "arraybuffer" ? JSON.stringify(body) : body,
        header: result.header })
    },
  })
  await client.login()
  return client
}

for (const kind of ["Web", "Mini Program"]) {
  test(kind + " rejects a body naming another operation even with a matching success header", async () => {
    const header = { "x-operation-id": binding, "x-operation-phase": "done", "x-request-id": "mismatch-1" }
    let data = { operation_id: crypto.randomUUID(), phase: "done" }
    const api = await appFiles(kind, () => ({ data, header }))
    const request = () => api.request("books", "/edit", { method: "POST", data: { operation_id: binding } })
    const mismatch = { operationId: binding, code: "OUTCOME_UNKNOWN", requestId: "mismatch-1" }
    await assert.rejects(request(), mismatch)
    data = { operation_id: binding, phase: "unknown" }
    await assert.rejects(request(), mismatch)
    data = { operation_id: binding, phase: "pending" }
    await assert.rejects(request(), { ...mismatch, code: "OPERATION_PENDING" })
    data = { operation_id: binding, phase: "done" }
    assert.deepEqual((await request()).body, data)
  })

  test(kind + " encodes structured queries and refuses path and JSON coercion before sending", async () => {
    const sent = []
    const api = await appFiles(kind, input => {
      sent.push(input)
      return { data: true }
    })
    const query = { "name&label": "a/b &雪%?#", done: false, limit: 0 }
    await api.request("checkout", "/files/a.tar.gz", { workspace: binding, query })
    assert.equal(sent[0].url, "https://folio.run.cell.cool/checkout/files/a.tar.gz?name%26label=a%2Fb%20%26%E9%9B%AA%25%3F%23&done=false&limit=0")
    for (const path of ["/../escape", "/%2e%2e", "/name?x", "/a#b", "//bad.test", "/file//name", "/bad\\name", "/./x"])
      await assert.rejects(api.request("checkout", path), TypeError)
    for (const query of [{ x: [1] }, { x: null }, { x: {} }, { n: NaN }, { n: Infinity }, "?x=1", null])
      await assert.rejects(api.request("checkout", "/list", { query }), TypeError)
    for (const data of [new Blob(["x"]), fileBytes(), new Uint8Array(3), new Date(), new Map(), new Set(),
      { file: new Blob() }, [fileBytes()], { value: undefined }, { value: () => true }, { toJSON: () => undefined }, 1n, Symbol("x")])
      await assert.rejects(api.request("checkout", "/files", { method: "POST", data }), TypeError)
    await assert.rejects(api.request("checkout", "/files", { workspace: "" }), TypeError)
    for (const options of [{ data: "x" }, { method: "POST" }, { url: uploadUrl }, { headers: { Cookie: "x" } }])
      await assert.rejects(api.download("checkout", "/files/demo.png", options), TypeError)
    assert.equal(sent.length, 1)
  })

  test(kind + " keeps safe error data, request ID, recovery ID and Retry-After across JSON and binary reads", async () => {
    let status = 412
    const safe = { current_version: "v3", retry_after_secs: 15, field: "/if_version", operation_id: binding }
    const api = await appFiles(kind, () => ({
      status, header: { "X-Request-ID": "read-1", "ReTrY-AfTeR": "15", "X-Operation-Id": binding },
      data: { name: "VERSION_CONFLICT", message: uploadUrl, data: { ...safe, url: uploadUrl, secret: session } },
    }))
    for (const call of [() => api.request("checkout", "/files"), () => api.download("checkout", "/files/a.bin")]) {
      const error = await call().catch(error => error)
      assert.equal(error.status, 412)
      assert.equal(error.code, "VERSION_CONFLICT")
      assert.equal(error.retryAfter, "15")
      assert.equal(error.requestId, "read-1")
      assert.equal(error.operationId, binding)
      assert.deepEqual(error.data, safe)
      assert.doesNotMatch(JSON.stringify(error) + error.message, /synthetic|secret|objects\.example/)
    }
    status = 202
    await assert.rejects(api.request("checkout", "/files", { method: "POST", data: {} }), {
      status: 202, code: "OPERATION_PENDING", requestId: "read-1", retryAfter: "15", operationId: binding,
    })
  })

  test(kind + " never calls a disconnected read an unknown write or retries a lost mutation", async () => {
    const attempts = []
    const api = await appFiles(kind, input => {
      attempts.push(input.method)
      throw Error("Unreachable")
    })
    await assert.rejects(api.request("checkout", "/files"), { code: "NETWORK_ERROR" })
    await assert.rejects(api.download("checkout", "/files/file.bin"), { code: "NETWORK_ERROR" })
    await assert.rejects(api.request("checkout", "/files", { method: "POST", data: { operation_id: binding } }),
      { code: "OUTCOME_UNKNOWN", operationId: binding })
    assert.deepEqual(attempts, ["GET", "GET", "POST"])
  })

  test(kind + " publishes bytes once, checks the receipt and downloads the reviewed version", async () => {
    const sent = []
    const api = await appFiles(kind, input => {
      sent.push(input)
      if (input.method === "GET") return {
        data: fileBytes(), header: { ...snapshot, "Set-Cookie": "ignored" },
      }
      if (input.method === "PUT") return { status: 204 }
      if (input.data.action === "create_upload") return { data: ticket() }
      return { data: fileInfo, header: { "X-Request-ID": "publish-1" } }
    })
    const options = sampleFile(kind)
    const result = await api.upload("checkout", "/files", options)
    assert.deepEqual(result, { body: fileInfo, status: 200, requestId: "publish-1" })
    const file = await api.download("checkout", "/files/file.bin", { workspace: binding, query: { if_version: result.body.version } })
    assert.equal(file.status, 200)
    assert.equal(file.contentType, fileInfo.content_type)
    assert.equal(file.size, fileInfo.size)
    assert.equal(file.version, fileInfo.version)
    assert.equal(file.etag, snapshot.ETag)
    assert.equal(file.requestId, "get-1")
    assert.deepEqual(kind === "Web" ? await file.body.arrayBuffer() : file.body, fileBytes())
    const [create, put, complete, get] = sent
    assert.deepEqual(sent.map(input => input.method), ["POST", "PUT", "POST", "GET"])
    assert.deepEqual(create.data, {
      action: "create_upload", upload_id: binding, path: "file.bin", size: 4, content_type: fileInfo.content_type, if_absent: true,
    })
    assert.deepEqual(complete.data, { action: "complete_upload", upload_id: binding })
    for (const call of [create, complete, get])
      assert.equal(call.headers["X-Cell-Workspace"] ?? call.headers["x-cell-workspace"], binding)
    assert.equal(put.url, uploadUrl)
    assert.equal(put.data, options.file)
    assert.deepEqual(put.headers, { "content-type": fileInfo.content_type })
    if (kind === "Web") {
      assert.equal(put.init.credentials, "omit")
      assert.equal(put.init.redirect, "error")
      assert.equal(put.init.referrerPolicy, "no-referrer")
    } else {
      assert.equal(get.init.responseType, "arraybuffer")
      assert.equal(get.init.dataType, "text")
    }
    assert.ok(get.url.endsWith("/files/file.bin?if_version=" + fileInfo.version))
  })

  test(kind + " validates the full snapshot and permits generic, unversioned downloads", async () => {
    let reply
    const client = await appFiles(kind, () => reply)
    const get = (query = { if_version: fileInfo.version }) =>
      client.download("checkout", "/files/file.bin", { query })
    for (const [status, patch] of [
      [206, {}], [200, { "Content-Range": "bytes 0-3/8" }],
      [200, { "Content-Length": "3" }], [200, { "Content-Length": "5" }],
      [200, { "Content-Length": "+4" }], [200, { "Content-Length": "4, 4" }],
      [200, { "Content-Encoding": "gzip" }], [200, { ETag: 'W/' + snapshot.ETag }],
      [200, { "X-File-Version": binding }], [200, { "X-File-Version": binding, ETag: '"' + binding + '"' }],
    ]) {
      reply = { status, data: fileBytes(), header: { ...snapshot, ...patch } }
      await assert.rejects(get(), { code: "INVALID_API_RESPONSE", requestId: "get-1" })
    }
    for (const name of ["ETag", "X-File-Version", "Content-Type", "Content-Length"]) {
      reply = { data: fileBytes(), header: { ...snapshot } }
      delete reply.header[name]
      await assert.rejects(get(), { code: "INVALID_API_RESPONSE", requestId: "get-1" })
    }
    reply = { data: new ArrayBuffer(0), header: { ...snapshot, "Content-Length": "0" } }
    assert.equal((await get({})).size, 0)
    reply = { data: fileBytes(), header: { "Content-Type": "application/pdf" } }
    assert.equal((await get({})).contentType, "application/pdf")
    await assert.rejects(get(), { code: "INVALID_API_RESPONSE" })
  })

  test(kind + " checks signed destinations, never replays an uncertain upload and returns the original upload ID", async () => {
    let next = ticket()
    let result = fileInfo
    const calls = []
    let dropped = false
    const api = await appFiles(kind, input => {
      calls.push(input.method)
      if (input.method === "PUT") {
        if (dropped) throw Error(uploadUrl)
        return { status: 200 }
      }
      return { data: input.data.action === "create_upload" ? next : result, header: { "x-request-id": "sample-id" } }
    })
    const upload = patch => api.upload("checkout", "/files", sampleFile(kind, patch))
    for (const patch of [{ if_version: "v1", if_absent: true }, { if_absent: false }, { if_version: "" },
      { path: "/file" }, { path: "a/../b" }, { path: "a\\b" }, { file: "data" }])
      await assert.rejects(upload(patch), TypeError)
    assert.deepEqual(calls, [])
    for (const url of ["../bad", "javascript:alert(1)", "http://objects.example/x", "http://localhost:8080/transfer/s",
      "https://user@objects.example/x", "https://other.example/transfer", storage + "/a/../b",
      storage + "/a/%2e%2e/b", storage + "/a/%2f/b", storage + "/x#fragment", storage + "/x\\y"]) {
      next = { ...ticket(), url }
      await assert.rejects(upload(), { code: "INVALID_UPLOAD_TARGET", uploadId: binding, requestId: "sample-id" })
    }
    next = { ...ticket(), expires_at: 1 }
    await assert.rejects(upload(), { code: "INVALID_UPLOAD_TARGET", uploadId: binding })
    next = { ...ticket(), upload_id: crypto.randomUUID() }
    await assert.rejects(upload(), { code: "OUTCOME_UNKNOWN", uploadId: binding })
    next = { state: "published", path: fileInfo.path, upload_id: binding, result: fileInfo }
    assert.deepEqual((await upload()).body, fileInfo)
    assert.ok(calls.every(method => method === "POST"))
    next = ticket()
    const previous = crypto.randomUUID()
    for (const patch of [{ size: 3 }, { path: "other" }, { version: "" }, { upload_id: crypto.randomUUID() },
      { content_type: "image/png" }, { version: previous }, { created_at: undefined }, { url: uploadUrl }]) {
      result = { ...fileInfo, ...patch }
      await assert.rejects(upload({ if_version: previous }), { code: "OUTCOME_UNKNOWN", uploadId: binding, requestId: "sample-id" })
    }
    calls.length = 0
    dropped = true
    const error = await upload().catch(error => error)
    assert.equal(error.code, "OUTCOME_UNKNOWN")
    assert.equal(error.uploadId, binding)
    assert.doesNotMatch(JSON.stringify(error) + error.message, /synthetic|objects\.example/)
    assert.deepEqual(calls, ["POST", "PUT"])
  })
}

test("Web checks the last hop, cancels rejected streams and never returns a broken body", async () => {
  const query = { if_version: fileInfo.version }
  let cancelled = 0
  let response = new Response(new ReadableStream({ cancel() { cancelled++ } }), {
    headers: { ...snapshot, ETag: '"different"' },
  })
  const client = webClient("/auth", async () => response)
  const read = () => client.download("checkout", "/files/file.bin", { query })
  await assert.rejects(read(), { code: "INVALID_API_RESPONSE", requestId: "get-1" })
  assert.equal(cancelled, 1)
  response = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([1])); controller.error(Error("interrupted")) },
  }), { headers: snapshot })
  await assert.rejects(read(), { code: "INVALID_API_RESPONSE", requestId: "get-1" })
})

test("a forged browser download cannot select an origin, send a body or switch the verb", async () => {
  let calls = 0
  const handler = webHandler(config, async () => { calls++; return new Response("blocked") })
  for (const patch of [{ path: "//evil.example/x" }, { path: "/../x" }, { method: "POST" },
    { query: { value: { nested: false } } }, { workspace: "bad" }, { data: false }]) {
    const response = await handler(new Request(config.origin, {
      method: "POST", headers: { origin: config.origin, "x-cell-intent": "app", cookie: "__Host-cell_app_folio_" + binding + "=" + session },
      body: JSON.stringify({ action: "download", method: "GET", cell: "checkout", path: "/files/a", ...patch }),
    }))
    assert.equal(response.status, 400)
  }
  assert.equal(calls, 0)
})

test("Mini Program uploads need an independently configured exact origin", async () => {
  const client = miniProgram(config, {})
  await assert.rejects(client.upload("checkout", "/files", sampleFile("Mini Program")), /uploadOrigins/)
  for (const uploadOrigins of [[], ["*"], ["https://*.example"], [storage + "/files"]])
    assert.throws(() => miniProgram({ ...config, uploadOrigins }, {}))
})

test("a broken JSON document means a failed read or an unconfirmed write on both clients", async () => {
  const headers = { "x-request-id": "broken", "retry-after": "2" }
  const web = webClient("/auth", async () => new Response("{", { headers }))
  const mini = miniProgram(config, {
    login: ({ success }) => success({ code: "synthetic" }),
    request({ url, success, dataType }) {
      if (url.endsWith("/start") || url.endsWith("/complete"))
        return success({ statusCode: 200, data: { binding_id: binding, session_token: session } })
      assert.equal(dataType, "text")
      success({ statusCode: 200, data: "{", header: headers })
    },
  })
  await mini.login()
  for (const client of [web, mini]) {
    const expected = { requestId: "broken", retryAfter: "2", status: 502 }
    await assert.rejects(client.request("books", "/book.json"), { ...expected, code: "INVALID_API_RESPONSE" })
    await assert.rejects(client.request("books", "/book.json", { method: "POST", data: { operation_id: binding } }),
      { ...expected, code: "OUTCOME_UNKNOWN", operationId: binding })
  }
})

test("upload URLs from a local development service are restricted to a local browser", async t => {
  const original = globalThis.location
  t.after(() => { if (original === undefined) delete globalThis.location; else globalThis.location = original })
  let transferred = 0
  let url = "http://127.0.0.1:18081/transfer/synthetic"
  const command = async input => ({
    status: 200, body: input.action === "create_upload" ? { ...ticket(), url } : fileInfo,
  })
  const put = async (destination, options) => {
    transferred++
    assert.equal(destination, url)
    assert.equal(options.credentials, "omit")
    return new Response(null, { status: 204 })
  }
  globalThis.location = { origin: "https://portal.example" }
  await assert.rejects(uploadFile(command, sampleFile("Web"), put), { code: "INVALID_UPLOAD_TARGET" })
  globalThis.location = { origin: "http://localhost:10151" }
  assert.equal((await uploadFile(command, sampleFile("Web"), put)).body.version, fileInfo.version)
  url = "http://storage.example/transfer/synthetic"
  await assert.rejects(uploadFile(command, sampleFile("Web"), put), { code: "INVALID_UPLOAD_TARGET" })
  assert.equal(transferred, 1)
})

for (const kind of ["Web", "Mini Program"]) {
  test(kind + " preserves the caller's operation on a conflicting response and the original upload on pending publication", async () => {
    const operationId = crypto.randomUUID()
    const calls = []
    const api = await appFiles(kind, ({ method, data }) => {
      if (method === "PUT") {
        calls.push(method)
        return { status: 204 }
      }
      calls.push(data.action)
      const header = { "x-request-id": "pending-1", "retry-after": "3", "x-operation-id": operationId }
      switch (data.action) {
        case "edit": return { header, data: { ok: true, operation_id: operationId } }
        case "create_upload": return { data: ticket() }
        case "complete_upload": return { status: 202, header, data: { operation_id: operationId } }
        case "status": return { data: { upload_id: data.upload_id, state: "published", result: fileInfo } }
        default: throw Error("Unexpected operation")
      }
    })
    await assert.rejects(api.request("checkout", "/files", { method: "POST", data: { action: "edit", operation_id: binding } }),
      { code: "OUTCOME_UNKNOWN", operationId: binding })
    const error = await api.upload("checkout", "/files", sampleFile(kind)).catch(error => error)
    assert.equal(error.code, "OPERATION_PENDING")
    assert.equal(error.status, 202)
    assert.equal(error.uploadId, binding)
    assert.equal(error.operationId, operationId)
    assert.equal(error.requestId, "pending-1")
    assert.equal(error.retryAfter, "3")
    const state = await api.request("checkout", "/files", {
      method: "POST", workspace: binding, data: { action: "status", upload_id: error.uploadId },
    })
    assert.equal(state.body.result.version, fileInfo.version)
    assert.deepEqual(calls, ["edit", "create_upload", "PUT", "complete_upload", "status"])
  })
}
