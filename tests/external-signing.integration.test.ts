import { describe, it, expect, afterEach } from 'vitest'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import type { Server } from 'node:http'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { ExternalSigningKey } from '../src/index.js'

const redirectUri = 'http://localhost:3000/cb'
const clientId = 'external-signing-client'
const clientSecret = 'external-signing-secret'

/** A key whose private half stays out of StubIdP: it only gets signatures from `signer`. */
class TestSigningKey extends ExternalSigningKey {
  signCalls = 0

  constructor(
    private readonly publicKey: KeyObject,
    private readonly signer: (data: Uint8Array) => Uint8Array,
  ) {
    super()
  }

  keyObject() {
    return this.publicKey
  }

  sign(data: Uint8Array) {
    this.signCalls++
    return this.signer(data)
  }
}

describe('External signing', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(key: ExternalSigningKey) {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      clientSecret,
      redirectUri,
      skipPrompt: true,
      defaultUser: { sub: 'stub-user' },
      jwks: { keys: [key] },
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  async function getCode(baseUrl: string): Promise<string> {
    const cookies = new Map<string, string>()
    let location: string | null =
      `${baseUrl}/auth?` +
      new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: 'openid' })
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
      if (location?.startsWith(redirectUri)) return new URL(location).searchParams.get('code')!
    }
    throw new Error('no authorization code')
  }

  async function idTokenFor(baseUrl: string): Promise<string> {
    const res = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: await getCode(baseUrl),
        redirect_uri: redirectUri,
      }),
    })
    expect(res.status).toBe(200)
    return ((await res.json()) as { id_token: string }).id_token
  }

  it('signs ID Tokens through the external key and publishes its public key', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = new TestSigningKey(publicKey, (data) => sign('sha256', data, privateKey))
    key.alg = 'RS256'
    key.kid = 'external-rsa'

    const baseUrl = await start(key)
    const jwks = (await (await fetch(`${baseUrl}/jwks`)).json()) as { keys: Record<string, unknown>[] }
    expect(jwks.keys).toHaveLength(1)
    expect(jwks.keys[0]).toMatchObject({ kid: 'external-rsa', kty: 'RSA', alg: 'RS256', use: 'sig' })
    expect(jwks.keys[0]).not.toHaveProperty('d')

    const idToken = await idTokenFor(baseUrl)
    expect(key.signCalls).toBeGreaterThan(0)
    const { payload, protectedHeader } = await jwtVerify(idToken, createLocalJWKSet(jwks as never), {
      issuer: 'http://localhost:8484',
      audience: clientId,
    })
    expect(protectedHeader).toMatchObject({ alg: 'RS256', kid: 'external-rsa' })
    expect(payload.sub).toBe('stub-user')
  })

  it('signs with an elliptic curve key too', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const key = new TestSigningKey(publicKey, (data) =>
      sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }),
    )
    key.alg = 'ES256'

    const baseUrl = await start(key)
    const jwks = await (await fetch(`${baseUrl}/jwks`)).json()
    const idToken = await idTokenFor(baseUrl)
    const { protectedHeader } = await jwtVerify(idToken, createLocalJWKSet(jwks as never))
    expect(protectedHeader.alg).toBe('ES256')
  })
})
