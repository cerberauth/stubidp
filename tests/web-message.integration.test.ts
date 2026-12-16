import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'

const redirectUri = 'http://localhost:3000'
const clientId = 'web-message-client'

describe('OAuth 2.0 Web Message Response Mode', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function authorize(options: Partial<AppOptions>, responseMode = 'web_message'): Promise<Response> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      clientSecret: 'web-message-secret',
      redirectUri,
      skipPrompt: true,
      defaultUser: { sub: 'stub-user' },
      ...options,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    const baseUrl = `http://localhost:${address.port}`

    const cookies = new Map<string, string>()
    let location: string | null =
      `${baseUrl}/auth?` +
      new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: 'openid',
        state: 'abc',
        response_mode: responseMode,
      })
    for (let hop = 0; hop < 10; hop++) {
      const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      const res: Response = await fetch(new URL(location!, baseUrl), {
        redirect: 'manual',
        headers: cookieHeader ? { cookie: cookieHeader } : {},
      })
      for (const setCookie of res.headers.getSetCookie()) {
        const [name, value] = setCookie.split(';')[0].split('=')
        cookies.set(name, value)
      }
      location = res.headers.get('location')
      if (!location || location.startsWith(redirectUri)) return res
    }
    throw new Error('too many redirects')
  }

  it('returns an HTML page that posts the authorization response to the opener', async () => {
    const res = await authorize({ enableWebMessage: true })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    const body = await res.text()
    expect(body).toContain('postMessage')
    expect(body).toContain('authorization_response')
    expect(body).toContain('"state":"abc"')
    expect(body).toContain(`"redirect_uri":"${redirectUri}"`)
  })

  it('lets the response page run and keep its opener when security headers are on', async () => {
    const res = await authorize({ enableWebMessage: true, securityHeaders: true })
    expect(res.status).toBe(200)
    const csp = res.headers.get('content-security-policy')!
    expect(csp).toMatch(/script-src [^;]*'sha256-/)
    expect(csp).not.toContain('frame-ancestors')
    expect(res.headers.get('x-frame-options')).toBeNull()
    expect(res.headers.get('cross-origin-opener-policy')).toBeNull()
  })

  it('keeps the Cross-Origin-Opener-Policy header when web message is disabled', async () => {
    const res = await authorize({ securityHeaders: true }, 'query')
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin')
  })

  it('rejects the web_message response mode when it is disabled', async () => {
    const res = await authorize({})
    expect(res.headers.get('location')).toContain('error=')
  })
})
