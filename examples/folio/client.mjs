// Mount webHandler on the server. Call webReader on each sign-in and callback page.
import { miniProgram, takeRegistrationInvite, webClient } from "../../crates/cell-sdk/js/identity.mjs"

export function webReader(endpoint = "/api/identity", transport = fetch) {
  const inviteCode = takeRegistrationInvite()
  const client = webClient(endpoint, transport)
  return {
    client, inviteCode,
    async start(options = {}) {
      const { authorization_url } = await client.auth("start", options)
      window.location.assign(authorization_url)
    },
    async complete() {
      const callback = new URL(window.location.href)
      const code = callback.searchParams.get("code")
      const state = callback.searchParams.get("state")
      callback.search = ""
      callback.hash = ""
      window.history.replaceState(window.history.state, "", callback.href)
      if (!code || !state) throw new Error("Sign-in was interrupted. Start a new sign-in.")
      const { account } = await client.auth("complete", { code, state })
      return account
    },
  }
}

// Keep the returned client in memory and reuse it across pages until logout.
export async function openMiniShelf(config, wx, inviteCode) {
  const client = miniProgram(config, wx)
  const reader = await client.login({ invite_code: inviteCode })
  const { account } = await client.auth("account")
  if (!reader?.id || reader.id !== account?.id) {
    await client.logout()
    throw new Error("Reader changed during sign-in")
  }
  return { client, account }
}

export async function readEntry(client, path, { cell = "folio", workspace } = {}) {
  const { body } = await client.request(cell, path, { workspace })
  return body.text
}

export async function saveEntry(client, path, text, { cell = "folio", workspace } = {}) {
  const { body } = await client.request(cell, path, { method: "PUT", data: { text }, workspace })
  if (body?.saved !== true) throw new Error("Check the entry before saving again")
}

export async function readerSettings(client, pageIndex = 0) {
  const { account, identities, session } = await client.auth("account")
  const sessions = await client.auth("sessions", {
    page_index: pageIndex, page_size: 20, order_by: ["created_at.desc", "id.desc"],
  })
  return { account, identities, session, sessions }
}
