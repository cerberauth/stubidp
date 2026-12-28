import { describe, it, expect, afterEach, vi } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'
import { CIMD_CLIENTS, CIMD_CLIENT_NAMES } from '../src/cimd-clients.js'

// The redirect URIs and application_type of the documents as published
const documents: Record<string, Record<string, unknown>> = {
  [CIMD_CLIENTS['claude-code'].clientId]: {
    application_type: 'native',
    redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
  },
  [CIMD_CLIENTS.zed.clientId]: { redirect_uris: ['http://127.0.0.1/callback'] },
  'https://cimd.cerberauth.com/t/acme': { redirect_uris: ['https://acme.example/callback'] },
}

describe('Client ID Metadata Documents', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
    vi.unstubAllGlobals()
  })

  async function start(options: Partial<AppOptions>): Promise<string> {
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      const document = documents[url]
      if (!document) return realFetch(input, init)
      return Response.json({ client_id: url, token_endpoint_auth_method: 'none', ...document })
    })

    const { createApp } = await import('../src/server.js')
    const app = await createApp({ skipPrompt: true, defaultUser: { sub: 'stub-user' }, ...options })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  function authorizationUrl(baseUrl: string, clientId: string, redirectUri: string, verifier = 'v'.repeat(43)): string {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
    return `${baseUrl}/auth?${params}`
  }

  /** Follows the redirects of an authorization request until it leaves StubIdP, and returns the code. */
  async function authorize(baseUrl: string, url: string, redirectUri: string): Promise<string> {
    const cookies = new Map<string, string>()
    let next = url
    for (let i = 0; i < 10; i++) {
      const res = await fetch(next, {
        redirect: 'manual',
        headers: { cookie: [...cookies.values()].join('; ') },
      })
      for (const setCookie of res.headers.getSetCookie()) {
        const [pair] = setCookie.split(';')
        cookies.set(pair.split('=')[0], pair)
      }
      const location = res.headers.get('location')
      if (!location) throw new Error(`no redirect, got ${res.status}: ${await res.text()}`)
      if (location.startsWith(redirectUri)) return new URL(location).searchParams.get('code')!
      // the issuer does not have the random port of the test server
      next = new URL(location.replace('http://localhost:8484', ''), baseUrl).href
    }
    throw new Error('too many redirects')
  }

  it.each(['claude-code', 'zed'] as const)('signs %s in on a loopback port of its choice', async (name) => {
    const baseUrl = await start({ cimdClients: [name] })
    const clientId = CIMD_CLIENTS[name].clientId
    const redirectUri = 'http://127.0.0.1:54321/callback'
    const verifier = randomBytes(32).toString('base64url')

    const code = await authorize(baseUrl, authorizationUrl(baseUrl, clientId, redirectUri, verifier), redirectUri)
    const res = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toHaveProperty('id_token')
  })

  it.each([
    ['a client that was not named', CIMD_CLIENTS.zed.clientId, 'http://127.0.0.1:54321/callback'],
    ['the default origin', 'https://cimd.cerberauth.com/t/acme', 'https://acme.example/callback'],
  ])('does not trust %s once clients are named', async (_label, clientId, redirectUri) => {
    const baseUrl = await start({ cimdClients: ['claude-code'] })

    const res = await fetch(authorizationUrl(baseUrl, clientId, redirectUri), { redirect: 'manual' })

    expect(res.status).toBe(400)
    expect(await res.text()).toContain('invalid_client')
  })

  it('trusts the default origin when CIMD is enabled without clients', async () => {
    const baseUrl = await start({ enableCimd: true })
    const redirectUri = 'https://acme.example/callback'
    const url = authorizationUrl(baseUrl, 'https://cimd.cerberauth.com/t/acme', redirectUri)

    await expect(authorize(baseUrl, url, redirectUri)).resolves.toBeTruthy()
  })

  it('enables every client on the hosted deployment', () => {
    const { vars } = JSON.parse(readFileSync('wrangler.json', 'utf-8')) as { vars: Record<string, string> }

    expect(vars.STUBIDP_CIMD_CLIENTS.split(',').sort()).toEqual([...CIMD_CLIENT_NAMES].sort())
  })

  it('rejects an unknown client name', async () => {
    const { createProvider } = await import('../src/provider.js')

    await expect(createProvider({ cimdClients: ['toString'] })).rejects.toThrow('unknown client "toString"')
  })
})
