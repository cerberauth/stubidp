import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import { generateKeyPair, exportJWK, compactDecrypt } from 'jose'
import type { AppOptions } from '../src/server.js'

const redirectUri = 'http://localhost:3000/cb'
const clientId = 'jwe-client'
const clientSecret = 'jwe-secret'

describe('JWE encrypted responses (RFC 7516)', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function getIdToken(options: Partial<AppOptions>): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      clientSecret,
      redirectUri,
      skipPrompt: true,
      defaultUser: { sub: 'stub-user' },
      grantTypes: ['authorization_code'],
      scopes: ['openid'],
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
      new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: 'openid' })
    let code: string | null = null
    for (let hop = 0; hop < 10 && location; hop++) {
      const cookieHeader = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      const res: Response = await fetch(new URL(location, baseUrl), {
        redirect: 'manual',
        headers: cookieHeader ? { cookie: cookieHeader } : {},
      })
      for (const setCookie of res.headers.getSetCookie()) {
        const [name, value] = setCookie.split(';')[0].split('=')
        cookies.set(name, value)
      }
      location = res.headers.get('location')
      if (location?.startsWith(redirectUri)) {
        code = new URL(location).searchParams.get('code')
        break
      }
    }
    expect(code).toBeTruthy()

    const tokenRes = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code!, redirect_uri: redirectUri }),
    })
    expect(tokenRes.status).toBe(200)
    return ((await tokenRes.json()) as { id_token: string }).id_token
  }

  it('encrypts the ID Token with the client key, wrapping the signed token', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RSA-OAEP', { extractable: true })
    const publicJwk = { ...(await exportJWK(publicKey)), use: 'enc', alg: 'RSA-OAEP', kid: 'enc-1' }

    const idToken = await getIdToken({ clientJwks: { keys: [publicJwk] }, idTokenEncryptedResponseAlg: 'RSA-OAEP' })

    expect(idToken.split('.')).toHaveLength(5)
    const { plaintext, protectedHeader } = await compactDecrypt(idToken, privateKey)
    expect(protectedHeader).toMatchObject({ alg: 'RSA-OAEP', cty: 'JWT' })
    const signed = new TextDecoder().decode(plaintext)
    expect(JSON.parse(Buffer.from(signed.split('.')[1], 'base64url').toString())).toMatchObject({
      sub: 'stub-user',
      aud: clientId,
    })
  })

  it('leaves the ID Token signed when no encryption algorithm is set', async () => {
    const idToken = await getIdToken({})
    expect(idToken.split('.')).toHaveLength(3)
  })
})
