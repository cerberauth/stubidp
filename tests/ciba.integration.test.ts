import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'

const clientId = 'ciba-client'
const clientSecret = 'ciba-secret'
const basic = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
const CIBA = 'urn:openid:params:grant-type:ciba'

function decode(jwt: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
}

describe('Client Initiated Backchannel Authentication (CIBA)', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions>): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      clientSecret,
      redirectUri: 'http://localhost:3000/cb',
      enableRegistration: true,
      ...options,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  const post = (baseUrl: string, path: string, params: Record<string, string>) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
      body: new URLSearchParams(params),
    })

  it('advertises the backchannel authentication endpoint', async () => {
    const baseUrl = await start({ enableCiba: true })
    const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-configuration`)).json()) as Record<
      string,
      unknown
    >
    expect(metadata.backchannel_authentication_endpoint).toBe(`${baseUrl}/backchannel`)
    expect(metadata.grant_types_supported).toContain(CIBA)
    expect(metadata.backchannel_token_delivery_modes_supported).toEqual(['poll'])
  })

  it('issues tokens for the login_hint user once the request is approved', async () => {
    const baseUrl = await start({ enableCiba: true })
    const res = await post(baseUrl, '/backchannel', { scope: 'openid email', login_hint: 'jane@example.com' })
    expect(res.status).toBe(200)
    const { auth_req_id, expires_in } = (await res.json()) as { auth_req_id: string; expires_in: number }
    expect(auth_req_id).toBeTruthy()
    expect(expires_in).toBeGreaterThan(0)

    const token = await post(baseUrl, '/token', { grant_type: CIBA, auth_req_id })
    expect(token.status).toBe(200)
    const tokens = (await token.json()) as { access_token: string; id_token: string }
    expect(tokens.access_token).toBeTruthy()
    expect(decode(tokens.id_token)).toMatchObject({ sub: 'jane@example.com', aud: clientId })
  })

  it('keeps answering authorization_pending until the approval delay has elapsed', async () => {
    const baseUrl = await start({ enableCiba: true, cibaApprovalDelay: 1 })
    const { auth_req_id } = (await (
      await post(baseUrl, '/backchannel', { scope: 'openid', login_hint: 'jane@example.com' })
    ).json()) as { auth_req_id: string }

    const pending = await post(baseUrl, '/token', { grant_type: CIBA, auth_req_id })
    expect(pending.status).toBe(400)
    expect(((await pending.json()) as { error: string }).error).toBe('authorization_pending')

    await new Promise((resolve) => setTimeout(resolve, 1200))
    const token = await post(baseUrl, '/token', { grant_type: CIBA, auth_req_id })
    expect(token.status).toBe(200)
  })

  it('requires a login hint', async () => {
    const baseUrl = await start({ enableCiba: true })
    const res = await post(baseUrl, '/backchannel', { scope: 'openid' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('invalid_request')
  })

  it('lets a dynamically registered client use CIBA', async () => {
    const baseUrl = await start({ enableCiba: true })
    const registration = await fetch(`${baseUrl}/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://localhost:3000/cb'],
        grant_types: [CIBA],
        backchannel_token_delivery_mode: 'poll',
      }),
    })
    expect(registration.status).toBe(201)
  })

  it('is not available when disabled', async () => {
    const baseUrl = await start({})
    const res = await post(baseUrl, '/backchannel', { scope: 'openid', login_hint: 'jane@example.com' })
    expect(res.status).toBe(404)
  })

  it('rejects an invalid approval delay', async () => {
    const { createProvider } = await import('../src/provider.js')
    await expect(createProvider({ enableCiba: true, cibaApprovalDelay: -1 })).rejects.toThrow('CIBA_APPROVAL_DELAY')
  })
})
