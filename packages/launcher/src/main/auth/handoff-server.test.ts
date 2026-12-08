import { describe, expect, it, afterEach } from "vitest"

import { startHandoffServer, type Handoff } from "./handoff-server"

/**
 * The loopback listener is the one part of the sign-in that is exposed to
 * whatever else runs on the machine, so what it refuses matters as much as
 * what it accepts.
 */

const ORIGIN = "https://workspace.openagents.org"

let open: Handoff | null = null

afterEach(() => {
  open?.close()
  open = null
})

async function post(
  handoff: Handoff,
  body: unknown,
): Promise<{ status: number }> {
  const res = await fetch(`http://127.0.0.1:${handoff.port}/desktop-auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  return { status: res.status }
}

describe("startHandoffServer", () => {
  it("resolves with the session posted for its own state", async () => {
    const handoff = (open = await startHandoffServer(ORIGIN))
    const session = {
      token: "jwt",
      email: "a@example.com",
      displayName: "A",
      expiresAt: 4102444800,
    }

    const [{ status }, result] = await Promise.all([
      post(handoff, { state: handoff.state, session }),
      handoff.result,
    ])

    expect(status).toBe(200)
    expect(result.session).toEqual(session)
  })

  it("rejects a payload carrying someone else's state", async () => {
    const handoff = (open = await startHandoffServer(ORIGIN))
    const { status } = await post(handoff, {
      state: "not-the-state",
      session: { token: "jwt", email: "a@example.com", expiresAt: 1 },
    })
    expect(status).toBe(400)
  })

  it("forwards an unspent custom token", async () => {
    const handoff = (open = await startHandoffServer(ORIGIN))
    const [, result] = await Promise.all([
      post(handoff, { state: handoff.state, ct: "custom-token" }),
      handoff.result,
    ])
    expect(result.customToken).toBe("custom-token")
  })

  it("accepts the query-string fallback for a browser that cannot POST", async () => {
    const handoff = (open = await startHandoffServer(ORIGIN))
    const query = new URLSearchParams({
      state: handoff.state,
      session_token: "jwt",
      email: "a@example.com",
      expires_at: "4102444800",
    })
    const [, result] = await Promise.all([
      fetch(`http://127.0.0.1:${handoff.port}/desktop-auth?${query}`),
      handoff.result,
    ])
    expect(result.session?.token).toBe("jwt")
  })

  it("names only the workspace origin as allowed to read its replies", async () => {
    const handoff = (open = await startHandoffServer(ORIGIN))
    const res = await fetch(`http://127.0.0.1:${handoff.port}/desktop-auth`, {
      method: "OPTIONS",
    })
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN)
  })

  it("stops listening once the handoff is through", async () => {
    const handoff = (open = await startHandoffServer(ORIGIN))
    await Promise.all([
      post(handoff, { state: handoff.state, ct: "one" }),
      handoff.result,
    ])
    // The port is given back as soon as the reply is on the wire; a second
    // attempt has nothing to talk to.
    await expect(post(handoff, { state: handoff.state, ct: "two" })).rejects.toThrow()
  })
})

it("requires the workspace origin, OIDC launch challenge and JSON POST", async () => {
  const handoff = (open = await startHandoffServer(ORIGIN, true))
  const url = `http://127.0.0.1:${handoff.port}/desktop-auth`
  const challenge = url + "/challenge"
  const headers = { Origin: ORIGIN, "Content-Type": "application/json" }
  const session = { token: "jwt", email: "a@oidc.invalid", expiresAt: 4102444800 }
  const req = { method: "POST", headers, body: JSON.stringify({ state: handoff.state, session }) }
  expect((await fetch(challenge, { headers: { Origin: "https://other.example" } })).status).toBe(403)
  expect((await fetch(url, req)).status).toBe(400)
  expect(await (await fetch(challenge, { headers })).json()).toEqual({ state: handoff.state })
  expect((await fetch(url + "?state=" + handoff.state, { headers })).status).toBe(400)
  expect((await fetch(url, { ...req, headers: { ...headers, "Content-Type": "text/plain" } })).status).toBe(400)
  expect(await (await fetch(url, req)).json()).toEqual({ ok: true })
  expect(await handoff.result).toMatchObject({ session })
})
