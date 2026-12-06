import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'

const redirectUri = 'http://localhost:3000/cb'
const clientId = 'rar-client'
const clientSecret = 'rar-secret'
const basic = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
const details = [{ type: 'payment_initiation', instructedAmount: { currency: 'EUR', amount: '12.50' } }]

describe('Rich Authorization Requests (RFC 9396)', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions>) {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({ clientId, clientSecret, redirectUri, ...options })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    const baseUrl = `http://localhost:${address.port}`

    const cookies = new Map<string, string>()
    const request = async (url: string, init: RequestInit = {}) => {
      const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      const res = await fetch(new URL(url, baseUrl), {
        ...init,
        redirect: 'manual',
        headers: { ...init.headers, ...(cookieHeader ? { cookie: cookieHeader } : {}) },
      })
      for (const setCookie of res.headers.getSetCookie()) {
        const [pair] = setCookie.split(';')
        const [name, value] = pair.split('=')
        cookies.set(name, value)
      }
      return res
    }
    return { baseUrl, request }
  }

  const form = { 'content-type': 'application/x-www-form-urlencoded' }

  async function authorize(request: Awaited<ReturnType<typeof start>>['request'], authorizationDetails: unknown) {
    const authUrl = new URL('/auth', 'http://localhost')
    authUrl.search = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid',
      authorization_details: JSON.stringify(authorizationDetails),
    }).toString()

    const loginPrompt = (await request(authUrl.pathname + authUrl.search)).headers.get('location')!
    const afterLogin = await request(`${loginPrompt}/login`, {
      method: 'POST',
      headers: form,
      body: new URLSearchParams({ username: 'jane', password: 'x' }),
    })
    const consentPrompt = (await request(afterLogin.headers.get('location')!)).headers.get('location')!
    const consentHtml = await (await request(consentPrompt)).text()
    const afterConsent = await request(`${consentPrompt}/confirm`, { method: 'POST', headers: form })
    let location = afterConsent.headers.get('location')!
    while (!location.startsWith(redirectUri)) {
      location = (await request(location)).headers.get('location')!
    }
    return { consentHtml, code: new URL(location).searchParams.get('code')! }
  }

  it('shows the details on the consent page and returns them from the token and introspection endpoints', async () => {
    const { baseUrl, request } = await start({ rarTypes: ['payment_initiation'] })
    const { consentHtml, code } = await authorize(request, details)

    expect(consentHtml).toContain('Authorization details')
    expect(consentHtml).toContain('payment_initiation')
    expect(consentHtml).toContain('12.50')

    const tokenRes = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { ...form, authorization: basic },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
    })
    expect(tokenRes.status).toBe(200)
    const token = (await tokenRes.json()) as { access_token: string; authorization_details?: unknown }
    expect(token.authorization_details).toEqual(details)

    const introspection = await fetch(`${baseUrl}/token/introspection`, {
      method: 'POST',
      headers: { ...form, authorization: basic },
      body: new URLSearchParams({ token: token.access_token }),
    })
    expect(((await introspection.json()) as { authorization_details?: unknown }).authorization_details).toEqual(details)
  })

  it('rejects a type that is not configured', async () => {
    const { request } = await start({ rarTypes: ['payment_initiation'] })
    const res = await request(
      '/auth?' +
        new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: 'openid',
          authorization_details: JSON.stringify([{ type: 'account_information' }]),
        }),
    )
    expect(res.headers.get('location')).toContain('error=invalid_authorization_details')
  })

  it('ignores authorization_details when no type is configured', async () => {
    const { request } = await start({})
    const res = await request(
      '/auth?' +
        new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: 'openid',
          authorization_details: JSON.stringify(details),
        }),
    )
    expect(res.headers.get('location')).toContain('/interaction/')
  })
})
