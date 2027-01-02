// Run only against an isolated deployment. Read temporary session tokens from a private pipe.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { workspaceClient } from "../../crates/cell-sdk/js/identity.mjs"
import { teamDocs } from "./client.mjs"

const { api, gateway, space, cell, owner, editor, otherRealm } = JSON.parse(readFileSync(0, "utf8"))
for (const origin of [api, gateway]) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/.test(origin)) throw new Error("Use local test origins")
}

function localClient(session, target = space) {
  async function send(url, method, payload, workspace) {
    const headers = { "content-type": "application/json", "x-cell-session": session }
    if (workspace) headers["x-cell-workspace"] = workspace
    const res = await fetch(url, {
      headers, method, body: JSON.stringify(payload), redirect: "error",
      signal: AbortSignal.timeout(10000),
    })
    if (res.status !== 200) {
      const data = await res.json().catch(() => null)
      throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, code: data?.name })
    }
    return res.json()
  }
  const auth = (action, body = {}) => send(`${api}/applications/${target}/auth/${action}`, "POST", body)
  return {
    auth, workspaces: workspaceClient(auth),
    request: (name, path, { method, data, workspace }) =>
      send(`${gateway}/${target}/${name}${path}`, method, data, workspace).then(body => ({ status: 200, body })),
  }
}

const a = localClient(owner)
const b = localClient(editor)
const alice = (await a.auth("account")).account.id
const bob = (await b.auth("account")).account.id
assert.notEqual(alice, bob)
const teams = []
async function create(name) {
  const workspace_id = crypto.randomUUID()
  const team = await a.workspaces.create({ name, workspace_id, description: "Team Docs check" })
  teams.push(workspace_id)
  assert.equal(team.workspace_id, workspace_id)
  assert.equal(team.owner_account_id, alice)
  assert.equal(team.version, 1)
  return team
}

async function cleanup(id) {
  for (const user of [a, b]) {
    const current = await user.workspaces.get(id).catch(error => {
      if (![401, 403, 404].includes(error.status)) throw error
    })
    if (current?.role !== "owner") continue
    const doc = teamDocs(user, id, cell)
    if ((await doc.read()).text !== null) await doc.clear()
    const deleted = await user.workspaces.delete(id, { confirm: true, expected_version: current.version })
    assert.equal(deleted.status, "deleted")
    assert.equal(deleted.workspace_id, id)
    assert.equal(deleted.version, current.version + 1)
    return
  }
  throw new Error(`Could not confirm the owner of temporary workspace ${id}`)
}

try {
  const team = await create("Northwind Studio")
  const id = team.workspace_id
  const other = await create("Fieldwork Supply")
  const original = teamDocs(a, id, cell)
  const shared = teamDocs(b, id, cell)
  const separate = teamDocs(a, other.workspace_id, cell)
  if (otherRealm) {
    const outsider = localClient(otherRealm.token, otherRealm.space)
    assert.ok((await outsider.auth("account")).account.id)
    await assert.rejects(outsider.workspaces.get(id), { status: 403 })
  }
  const updated = await a.workspaces.update(id, {
    name: team.name, description: "Monthly notes", expected_version: team.version,
  })
  assert.equal(updated.description, "Monthly notes")
  await assert.rejects(a.workspaces.update(id, {
    name: "Stale", description: null, expected_version: team.version,
  }), { status: 409 })

  const invite = await a.workspaces.invite(id, { role: "editor", expected_version: updated.version })
  assert.equal(invite.workspace_id, id)
  assert.equal(invite.version, updated.version + 1)
  assert.equal(invite.invite.workspace_id, id)
  assert.equal(invite.invite.created_by, alice)
  const preview = await b.workspaces.preview(invite.secret)
  assert.equal(preview.workspace_id, id)
  assert.equal(preview.workspace_name, team.name)
  assert.equal(preview.created_by, alice)
  const joined = await b.workspaces.accept(invite.secret)
  assert.equal(joined.joined, true)
  assert.equal(joined.workspace.workspace_id, id)
  assert.equal(joined.workspace.version, invite.version + 1)
  assert.equal(joined.workspace.role, "editor")
  const [used] = (await a.workspaces.inviteHistory(id)).items
  assert.equal(used.status, "used")
  assert.equal(used.workspace_id, id)
  assert.equal(used.created_by, alice)
  assert.equal(used.used_by, bob)
  const roster = await a.workspaces.members(id)
  assert.equal(roster.total_items, 2)
  assert.ok(roster.items.every(member => member.workspace_id === id))
  const teamsPage = await a.workspaces.list({ page_size: 1, order_by: ["workspace_id.asc"] })
  assert.equal(teamsPage.items.length, 1)
  assert.ok(teamsPage.items[0].workspace_id)
  assert.deepEqual(await original.plan(), { workspace_id: id, plan: "starter", quota_bytes: 8192 })
  assert.equal((await separate.plan()).workspace_id, other.workspace_id)
  await shared.save("Shared draft")
  assert.equal((await original.read()).text, "Shared draft")
  assert.equal((await separate.read()).text, null)
  await separate.save("Internal draft")
  await assert.rejects(shared.save("字".repeat(2731)), { status: 413 })
  const denied = error => [401, 403].includes(error.status)
  await assert.rejects(teamDocs(b, other.workspace_id, cell).read(), denied)

  // A withdrawn invitation cannot admit a member. Removing a member preserves the document.
  const south = other.workspace_id
  const unused = await a.workspaces.invite(south, { role: "viewer", expected_version: other.version })
  const revoked = await a.workspaces.revokeInvite(south, unused.invite.id, { expected_version: unused.version })
  await assert.rejects(b.workspaces.accept(unused.secret), error => [403, 409].includes(error.status))
  const history = (await a.workspaces.inviteHistory(south)).items
  assert.equal(history[0].status, "revoked")
  assert.ok(!JSON.stringify(history).includes(unused.secret))
  const fresh = await a.workspaces.invite(south, { role: "viewer", expected_version: revoked.version })
  const guest = await b.workspaces.accept(fresh.secret)
  const visiting = teamDocs(b, south, cell)
  assert.equal((await visiting.read()).text, "Internal draft")
  await a.workspaces.remove(south, bob, { expected_version: guest.workspace.version })
  await assert.rejects(visiting.read(), denied)
  assert.equal((await separate.read()).text, "Internal draft")

  const before = await a.workspaces.get(id)
  const changed = await a.workspaces.changeRole(id, bob, "viewer", { expected_version: before.version })
  assert.equal(changed.workspace_id, id)
  assert.equal(changed.version, before.version + 1)
  await assert.rejects(a.workspaces.changeRole(id, bob, "editor", { expected_version: before.version }), {
    status: 409,
  })
  await assert.rejects(shared.save("Forbidden"), { status: 403 })
  assert.equal((await shared.read()).text, "Shared draft")
  try {
    await shared.saveProgress(7)
    assert.equal((await shared.progress()).offset, 7)
    assert.equal((await original.progress()).offset, 0)
    await original.saveProgress(3)
    assert.equal((await separate.progress()).offset, 0)
  } finally {
    await Promise.all([shared.saveProgress(0), original.saveProgress(0)])
  }
  await a.workspaces.changeRole(id, bob, "editor", { expected_version: changed.version })
  const latest = await a.workspaces.get(id)
  const proposal = await a.workspaces.transfer(id, bob, { expected_version: latest.version })
  const cancelled = await a.workspaces.cancelTransfer(id, proposal.transfer.id, { expected_version: proposal.version })
  await assert.rejects(b.workspaces.acceptTransfer(id, proposal.transfer.id, {
    expected_version: cancelled.version,
  }), { status: 403 })
  const offered = await a.workspaces.transfer(id, bob, { expected_version: cancelled.version })
  const accepted = await b.workspaces.acceptTransfer(id, offered.transfer.id, { expected_version: offered.version })
  assert.equal(accepted.owner_account_id, bob)
  const former = await a.workspaces.get(id)
  assert.equal(former.role, "editor")
  const left = await a.workspaces.leave(id, { expected_version: former.version })
  assert.equal(left.workspace_id, id)
  assert.equal(left.version, former.version + 1)
  await assert.rejects(original.read(), denied)
  assert.equal((await shared.read()).text, "Shared draft")
  assert.equal((await separate.read()).text, "Internal draft")
} finally {
  const results = await Promise.allSettled(teams.map(cleanup))
  for (const result of results) if (result.status === "rejected") throw result.reason
}
console.log("Team Docs passed. Temporary documents and workspaces removed.")
