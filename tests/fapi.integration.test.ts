import { describe, it, expect, afterEach, beforeAll } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import { SignJWT, exportJWK, generateKeyPair, decodeProtectedHeader, decodeJwt, type JWK, type CryptoKey } from 'jose'
import type { AppOptions } from '../src/server.js'

const issuer = 'http://localhost:8484'
const clientId = 'fapi-client'
const redirectUri = 'http://localhost:3000/cb'

describe('FAPI profiles', () => {
  let server: Server | undefined
  let clientKey: CryptoKey
  let clientJwks: { keys: JWK[] }

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('PS256')
    clientKey = privateKey
    clientJwks = { keys: [{ ...(await exportJWK(publicKey)), alg: 'PS256', use: 'sig', kid: 'client-key' }] }
  })

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions>): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      redirectUri,
      clientJwks,
      skipPrompt: true,
      defaultUser: { sub: 'stub-user' },
      ...options,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  const assertion = () =>
    new SignJWT({})
      .setProtectedHeader({ alg: 'PS256', kid: 'client-key' })
      .setIssuer(clientId)
      .setSubject(clientId)
      .setAudience(issuer)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime('1m')
      .sign(clientKey)

  async function clientAuth() {
    return {
      client_id: clientId,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: await assertion(),
    }
  }

  const post = (url: string, params: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params),
    })

  /** Follows the redirects of an authorization request until the redirect back to the client. */
  async function followToClient(baseUrl: string, url: string): Promise<URL> {
    const cookies = new Map<string, string>()
    let location: string | null = url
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
      if (location?.startsWith(redirectUri)) return new URL(location)
    }
    throw new Error('no redirect to the client')
  }

  describe('2.0', () => {
    const verifier = 'a'.repeat(64)
    const challenge = createHash('sha256').update(verifier).digest('base64url')

    it('publishes FAPI-grade metadata and a PS256 key', async () => {
      const baseUrl = await start({ fapiProfile: '2.0' })
      const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-configuration`)).json()) as Record<
        string,
        unknown
      >
      expect(metadata.token_endpoint_auth_methods_supported).toEqual(['private_key_jwt'])
      expect(metadata.token_endpoint_auth_signing_alg_values_supported).toEqual(['PS256', 'ES256', 'EdDSA'])
      // only the algorithms the signing key can produce are advertised for the tokens StubIdP signs
      expect(metadata.id_token_signing_alg_values_supported).toEqual(['PS256'])
      expect(metadata.pushed_authorization_request_endpoint).toBeTruthy()
      expect(metadata.code_challenge_methods_supported).toEqual(['S256'])
      const jwks = (await (await fetch(`${baseUrl}/jwks`)).json()) as { keys: { alg: string }[] }
      expect(jwks.keys.map((key) => key.alg)).toEqual(['PS256'])
    })

    it('completes the flow with PAR, private_key_jwt, PKCE and DPoP', async () => {
      const baseUrl = await start({ fapiProfile: '2.0' })

      const par = await post(`${baseUrl}/request`, {
        ...(await clientAuth()),
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: 'openid',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
      expect(par.status).toBe(201)
      const { request_uri } = (await par.json()) as { request_uri: string }

      const back = await followToClient(
        baseUrl,
        `${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, request_uri })}`,
      )
      const code = back.searchParams.get('code')!
      expect(code).toBeTruthy()
      expect(back.searchParams.get('iss')).toBe(issuer)

      const dpopKeys = await generateKeyPair('ES256')
      const dpop = await new SignJWT({ htm: 'POST', htu: `${baseUrl}/token` })
        .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk: await exportJWK(dpopKeys.publicKey) })
        .setJti(randomUUID())
        .setIssuedAt()
        .sign(dpopKeys.privateKey)
      const token = await post(
        `${baseUrl}/token`,
        {
          ...(await clientAuth()),
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        },
        { dpop },
      )
      expect(token.status).toBe(200)
      const tokens = (await token.json()) as { token_type: string; id_token: string }
      expect(tokens.token_type).toBe('DPoP')
      expect(decodeProtectedHeader(tokens.id_token).alg).toBe('PS256')
    })

    it('requires pushed authorization requests', async () => {
      const baseUrl = await start({ fapiProfile: '2.0' })
      const res = await fetch(
        `${baseUrl}/auth?${new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: 'openid',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        })}`,
        { redirect: 'manual' },
      )
      expect(res.headers.get('location') ?? (await res.text())).toContain('Pushed+Authorization+Request')
    })

    it('does not accept client secrets', async () => {
      const baseUrl = await start({ fapiProfile: '2.0' })
      const res = await post(
        `${baseUrl}/token`,
        { grant_type: 'authorization_code', code: 'x', redirect_uri: redirectUri },
        { authorization: `Basic ${Buffer.from(`${clientId}:secret`).toString('base64')}` },
      )
      expect(res.status).toBe(401)
    })

    it('rejects a signing key a FAPI profile does not allow', async () => {
      const { privateKey } = await generateKeyPair('RS256', { extractable: true })
      const { createProvider } = await import('../src/provider.js')
      await expect(
        createProvider({ fapiProfile: '2.0', jwks: { keys: [{ ...(await exportJWK(privateKey)), alg: 'RS256' }] } }),
      ).rejects.toThrow('PS256')
    })

    it('needs the keys of the static client', async () => {
      const { createProvider } = await import('../src/provider.js')
      await expect(createProvider({ fapiProfile: '2.0', clientId, redirectUri })).rejects.toThrow('clientJwks')
    })
  })

  describe('1.0-final', () => {
    async function requestObject(params: Record<string, string>) {
      return new SignJWT({ ...params, client_id: clientId })
        .setProtectedHeader({ alg: 'PS256', kid: 'client-key' })
        .setIssuer(clientId)
        .setAudience(issuer)
        .setIssuedAt()
        .setNotBefore('0s')
        .setExpirationTime('5m')
        .sign(clientKey)
    }

    const authParams = {
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid',
      state: 'abc',
      nonce: 'n-0S6_WzA2Mj',
    }

    it('answers a signed request object with a JWT authorization response', async () => {
      const baseUrl = await start({ fapiProfile: '1.0-final' })
      const request = await requestObject({ ...authParams, response_mode: 'jwt' })
      const back = await followToClient(
        baseUrl,
        `${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, request, response_type: 'code', scope: 'openid' })}`,
      )
      const response = back.searchParams.get('response')!
      expect(decodeProtectedHeader(response).alg).toBe('PS256')
      expect(decodeJwt(response)).toMatchObject({ iss: issuer, aud: clientId, state: 'abc' })
      expect(decodeJwt(response).code).toBeTruthy()
    })

    it('rejects an authorization request without a request object', async () => {
      const baseUrl = await start({ fapiProfile: '1.0-final' })
      const res = await fetch(`${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, ...authParams })}`, {
        redirect: 'manual',
      })
      expect(res.headers.get('location') ?? '').toMatch(/error=/)
    })

    it('rejects a plain response mode', async () => {
      const baseUrl = await start({ fapiProfile: '1.0-final' })
      const request = await requestObject({ ...authParams, response_mode: 'query' })
      const res = await fetch(
        `${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, request, response_type: 'code', scope: 'openid' })}`,
        { redirect: 'manual' },
      )
      expect(res.headers.get('location') ?? '').toMatch(/error=/)
    })
  })
})
