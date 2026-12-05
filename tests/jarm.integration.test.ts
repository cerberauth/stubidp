import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'

const redirectUri = 'http://localhost:3000/cb'
const clientId = 'jarm-client'

describe('JWT Secured Authorization Response Mode (JARM)', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function authorize(options: Partial<AppOptions>, responseMode: string): Promise<Response> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      clientSecret: 'jarm-secret',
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

  function decode(jwt: string): Record<string, unknown> {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
  }

  it.each(['jwt', 'query.jwt'])(
    'returns the response as a signed JWT in the query with response_mode=%s',
    async (mode) => {
      const res = await authorize({ enableJarm: true }, mode)
      const response = new URL(res.headers.get('location')!).searchParams.get('response')!
      expect(response.split('.')).toHaveLength(3)
      expect(decode(response)).toMatchObject({ iss: 'http://localhost:8484', aud: clientId })
      expect(decode(response).code).toBeTruthy()
    },
  )

  it('returns the response as a signed JWT in the fragment with response_mode=fragment.jwt', async () => {
    const res = await authorize({ enableJarm: true }, 'fragment.jwt')
    const response = new URLSearchParams(new URL(res.headers.get('location')!).hash.slice(1)).get('response')!
    expect(decode(response).code).toBeTruthy()
  })

  it('serves an auto-submitted form with response_mode=form_post.jwt', async () => {
    const res = await authorize({ enableJarm: true }, 'form_post.jwt')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('name="response"')
  })

  it('rejects the jwt response modes when JARM is disabled', async () => {
    const res = await authorize({}, 'query.jwt')
    expect(res.headers.get('location')).toContain('error=')
  })
})
