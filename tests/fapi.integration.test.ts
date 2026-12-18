import { describe, it, expect, afterEach } from 'vitest'
import { X509Certificate, createHash, randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from 'jose'
import type { AppOptions } from '../src/server.js'
import { CLIENT_CERT_PEM } from './mtls-fixture.js'

const issuer = 'http://localhost:8484'
const clientId = 'bank-client'
const redirectUri = 'http://localhost:3000/cb'
const cert = new X509Certificate(CLIENT_CERT_PEM)
const certHeader = encodeURIComponent(CLIENT_CERT_PEM)

interface ClientKeys {
  privateKey: CryptoKey
  publicJwk: JWK
}

type Json = Record<string, unknown>

describe('FAPI profiles', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function clientKeys(alg = 'ES256'): Promise<ClientKeys> {
    const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true })
    return { privateKey, publicJwk: { ...(await exportJWK(publicKey)), kid: 'client-key', alg, use: 'sig' } }
  }

  async function start(options: Partial<AppOptions>): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      redirectUri,
      skipPrompt: true,
      defaultUser: { sub: 'jane' },
      ...options,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  const metadataOf = async (baseUrl: string) =>
    (await (await fetch(`${baseUrl}/.well-known/openid-configuration`)).json()) as Json

  const clientAssertion = (keys: ClientKeys, id = clientId) =>
    new SignJWT({ jti: randomBytes(8).toString('hex') })
      .setProtectedHeader({ alg: 'ES256', kid: 'client-key' })
      .setIssuer(id)
      .setSubject(id)
      .setAudience(issuer)
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(keys.privateKey)

  async function dpopProof(keys: ClientKeys, htu: string) {
    const jwk = { ...keys.publicJwk }
    delete jwk.kid
    return new SignJWT({ htm: 'POST', htu, jti: randomBytes(8).toString('hex') })
      .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk })
      .setIssuedAt()
      .sign(keys.privateKey)
  }

  const form = (url: string, params: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params),
    })

  const verifier = randomBytes(32).toString('base64url')
  const pkce = {
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }
  const authorizationRequest = { response_type: 'code', redirect_uri: redirectUri, scope: 'openid', ...pkce }

  /** Pushes a request, then follows the authorization endpoint to the redirect with the code. */
  async function authorize(baseUrl: string, keys: ClientKeys, request: Record<string, string> = authorizationRequest) {
    const par = await form(`${baseUrl}/request`, {
      ...request,
      client_id: clientId,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: await clientAssertion(keys),
    })
    expect(par.status).toBe(201)
    const { request_uri } = (await par.json()) as { request_uri: string }

    const cookies = new Map<string, string>()
    let location: string | null = `${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, request_uri })}`
    for (let hop = 0; hop < 10; hop++) {
      const cookie = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      const res: Response = await fetch(new URL(location!, baseUrl), {
        redirect: 'manual',
        headers: cookie ? { cookie } : {},
      })
      for (const setCookie of res.headers.getSetCookie()) {
        const [name, value] = setCookie.split(';')[0].split('=')
        cookies.set(name, value)
      }
      location = res.headers.get('location')
      if (!location || location.startsWith(redirectUri)) return location ? new URL(location) : undefined
    }
    throw new Error('too many redirects')
  }

  describe('2.0', () => {
    async function startFapi(keys: ClientKeys, options: Partial<AppOptions> = {}) {
      return start({ clientId, fapiProfile: '2.0', clientJwks: { keys: [keys.publicJwk] }, ...options })
    }

    it('advertises the restrictions of the profile', async () => {
      const metadata = await metadataOf(await startFapi(await clientKeys()))
      expect(metadata.require_pushed_authorization_requests).toBe(true)
      expect(metadata.token_endpoint_auth_methods_supported).toEqual(['private_key_jwt'])
      expect(metadata.response_types_supported).toEqual(['code'])
      expect(metadata.code_challenge_methods_supported).toEqual(['S256'])
      expect(metadata.token_endpoint_auth_signing_alg_values_supported).toEqual(
        expect.arrayContaining(['PS256', 'ES256']),
      )
      expect(metadata.token_endpoint_auth_signing_alg_values_supported).not.toContain('RS256')
      expect(metadata.id_token_signing_alg_values_supported).not.toContain('RS256')
      expect(metadata.id_token_signing_alg_values_supported).not.toContain('none')
      expect(metadata.grant_types_supported).not.toContain('urn:ietf:params:oauth:grant-type:device_code')
      expect(metadata.authorization_response_iss_parameter_supported).toBe(true)
    })

    it('generates an ES256 signing key', async () => {
      const baseUrl = await startFapi(await clientKeys())
      const { keys } = (await (await fetch(`${baseUrl}/jwks`)).json()) as { keys: Array<{ alg: string }> }
      expect(keys.map((key) => key.alg)).toEqual(['ES256'])
    })

    it('issues DPoP-bound tokens through a pushed, PKCE protected request', async () => {
      const keys = await clientKeys()
      const baseUrl = await startFapi(keys)

      const redirect = await authorize(baseUrl, keys)
      expect(redirect?.searchParams.get('iss')).toBe(issuer)
      const code = redirect!.searchParams.get('code')!

      const token = await form(
        `${baseUrl}/token`,
        {
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
          client_id: clientId,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: await clientAssertion(keys),
        },
        { dpop: await dpopProof(keys, `${baseUrl}/token`) },
      )
      expect(token.status).toBe(200)
      expect(await token.json()).toMatchObject({ token_type: 'DPoP', access_token: expect.any(String) })
    })

    it('refuses to issue tokens that are not sender-constrained', async () => {
      const keys = await clientKeys()
      const baseUrl = await startFapi(keys)
      const code = (await authorize(baseUrl, keys))!.searchParams.get('code')!

      const token = await form(`${baseUrl}/token`, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        client_id: clientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: await clientAssertion(keys),
      })
      expect(token.status).toBe(400)
      expect(((await token.json()) as Json).error).toBe('invalid_grant')
    })

    it('rejects an authorization request that was not pushed', async () => {
      const baseUrl = await startFapi(await clientKeys())
      const res = await fetch(
        `${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, ...authorizationRequest })}`,
        {
          redirect: 'manual',
        },
      )
      expect(res.headers.get('location') ?? (await res.text())).toMatch(/pushed|request_uri|invalid_request/i)
      expect(res.headers.get('location') ?? '').not.toContain('code=')
    })

    it('rejects a pushed request without PKCE', async () => {
      const keys = await clientKeys()
      const baseUrl = await startFapi(keys)
      const res = await form(`${baseUrl}/request`, {
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: 'openid',
        client_id: clientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: await clientAssertion(keys),
      })
      expect(res.status).toBe(400)
      expect(((await res.json()) as Json).error).toBe('invalid_request')
    })

    it('rejects a client assertion for another audience', async () => {
      const keys = await clientKeys()
      const baseUrl = await startFapi(keys)
      const assertion = await new SignJWT({ jti: 'x' })
        .setProtectedHeader({ alg: 'ES256' })
        .setIssuer(clientId)
        .setSubject(clientId)
        .setAudience(`${issuer}/token`)
        .setIssuedAt()
        .setExpirationTime('2m')
        .sign(keys.privateKey)
      const res = await form(`${baseUrl}/request`, {
        ...authorizationRequest,
        client_id: clientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
      })
      expect(res.status).toBe(401)
    })

    it('rejects a client secret', async () => {
      const keys = await clientKeys()
      const baseUrl = await startFapi(keys, { clientSecret: 'secret' })
      const res = await form(`${baseUrl}/request`, authorizationRequest, {
        authorization: `Basic ${Buffer.from(`${clientId}:secret`).toString('base64')}`,
      })
      expect(res.status).toBe(401)
    })

    it('needs keys for the static client', async () => {
      await expect(start({ clientId, fapiProfile: '2.0' })).rejects.toThrow(/STUBIDP_CLIENT_JWKS/)
    })

    it('does not accept a client secret method for the static client', async () => {
      await expect(
        start({ clientId, fapiProfile: '2.0', clientAuthMethod: 'client_secret_basic', clientSecret: 's' }),
      ).rejects.toThrow(/not allowed by the FAPI profile/)
    })

    it('rejects a signing key that is not PS256, ES256 or EdDSA', async () => {
      const { privateKey } = await generateKeyPair('RS256', { extractable: true })
      const jwks = { keys: [{ ...(await exportJWK(privateKey)), use: 'sig', alg: 'RS256' }] }
      await expect(startFapi(await clientKeys(), { jwks })).rejects.toThrow(/PS256, ES256, EdDSA/)
    })

    it('cannot be combined with attestation-based client authentication', async () => {
      await expect(startFapi(await clientKeys(), { enableAttestClientAuth: true })).rejects.toThrow(/attestation/)
    })

    it('requires the DPoP nonce when asked to', async () => {
      const keys = await clientKeys()
      const baseUrl = await startFapi(keys, { dpopNonce: true })
      const code = (await authorize(baseUrl, keys))!.searchParams.get('code')!

      const token = await form(
        `${baseUrl}/token`,
        {
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
          client_id: clientId,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: await clientAssertion(keys),
        },
        { dpop: await dpopProof(keys, `${baseUrl}/token`) },
      )
      expect(token.status).toBe(400)
      expect(((await token.json()) as Json).error).toBe('use_dpop_nonce')
      expect(token.headers.get('dpop-nonce')).toBeTruthy()
    })

    describe('registered clients', () => {
      async function register(baseUrl: string, metadata: Json) {
        const res = await fetch(`${baseUrl}/reg`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ redirect_uris: [redirectUri], ...metadata }),
        })
        return { status: res.status, body: (await res.json()) as Json }
      }

      it('get private_key_jwt and DPoP-bound tokens by default', async () => {
        const keys = await clientKeys()
        const baseUrl = await startFapi(keys, { clientId: undefined, enableRegistration: true })
        const { status, body } = await register(baseUrl, { jwks: { keys: [keys.publicJwk] } })
        expect(status).toBe(201)
        expect(body).toMatchObject({ token_endpoint_auth_method: 'private_key_jwt', dpop_bound_access_tokens: true })
      })

      it.each([
        ['a client secret', { token_endpoint_auth_method: 'client_secret_basic' }],
        ['no authentication', { token_endpoint_auth_method: 'none' }],
        ['bearer tokens', { dpop_bound_access_tokens: false }],
        ['a weak ID token algorithm', { id_token_signed_response_alg: 'RS256' }],
        ['a weak request object algorithm', { request_object_signing_alg: 'RS256' }],
        ['the implicit flow', { response_types: ['id_token'], grant_types: ['implicit'] }],
      ])('cannot register with %s', async (_what, metadata) => {
        const keys = await clientKeys()
        const baseUrl = await startFapi(keys, { clientId: undefined, enableRegistration: true, enableJar: true })
        const { status, body } = await register(baseUrl, { jwks: { keys: [keys.publicJwk] }, ...metadata })
        expect(status).toBe(400)
        expect(body.error).toBe('invalid_client_metadata')
      })

      it('can choose mutual TLS to constrain the sender of tokens', async () => {
        const baseUrl = await startFapi(await clientKeys(), {
          clientId: undefined,
          enableRegistration: true,
          enableMtls: true,
        })
        const { status, body } = await register(baseUrl, {
          token_endpoint_auth_method: 'self_signed_tls_client_auth',
          tls_client_certificate_bound_access_tokens: true,
          jwks: {
            keys: [
              {
                ...cert.publicKey.export({ format: 'jwk' }),
                x5c: [CLIENT_CERT_PEM.replace(/-----[A-Z ]+-----|\s/g, '')],
              },
            ],
          },
        })
        expect(status).toBe(201)
        expect(body).toMatchObject({ tls_client_certificate_bound_access_tokens: true })
      })
    })
  })

  describe('1.0-advanced', () => {
    const startAdvanced = (keys: ClientKeys, options: Partial<AppOptions> = {}) =>
      start({ clientId, fapiProfile: '1.0-advanced', clientJwks: { keys: [keys.publicJwk] }, ...options })

    it('advertises signed request objects, JARM and mutual TLS', async () => {
      const metadata = await metadataOf(await startAdvanced(await clientKeys()))
      expect(metadata.require_signed_request_object).toBe(true)
      expect(metadata.response_modes_supported).toContain('jwt')
      expect(metadata.response_types_supported).toEqual(expect.arrayContaining(['code', 'code id_token']))
      expect(metadata.response_types_supported).not.toContain('id_token')
      expect(metadata.token_endpoint_auth_methods_supported).toEqual(
        expect.arrayContaining(['private_key_jwt', 'tls_client_auth', 'self_signed_tls_client_auth']),
      )
      expect(metadata.token_endpoint_auth_methods_supported).not.toContain('client_secret_basic')
      expect(metadata.tls_client_certificate_bound_access_tokens).toBe(true)
    })

    it('binds the access tokens of the static client to its certificate', async () => {
      const keys = await clientKeys()
      const baseUrl = await startAdvanced(keys, { grantTypes: ['client_credentials'] })
      const res = await form(
        `${baseUrl}/token`,
        {
          grant_type: 'client_credentials',
          client_id: clientId,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: await clientAssertion(keys),
        },
        { 'x-ssl-client-cert': certHeader },
      )
      expect(res.status).toBe(200)
      const { access_token } = (await res.json()) as { access_token: string }
      const introspection = await form(
        `${baseUrl}/token/introspection`,
        {
          token: access_token,
          client_id: clientId,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: await clientAssertion(keys),
        },
        { 'x-ssl-client-cert': certHeader },
      )
      expect(await introspection.json()).toMatchObject({ active: true, cnf: { 'x5t#S256': expect.any(String) } })
    })

    it('rejects an authorization request without a request object', async () => {
      const baseUrl = await startAdvanced(await clientKeys())
      const res = await fetch(
        `${baseUrl}/auth?${new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: 'openid', response_mode: 'jwt', nonce: 'n', ...pkce })}`,
        { redirect: 'manual' },
      )
      // the error comes back as a signed response, since JARM is the response mode
      const response = new URL(res.headers.get('location')!).searchParams.get('response')!
      expect(JSON.parse(Buffer.from(response.split('.')[1], 'base64url').toString())).toMatchObject({
        error: 'invalid_request',
        error_description: expect.stringMatching(/Request Object/),
      })
    })

    it('rejects a client that does not bind its tokens to its certificate', async () => {
      const keys = await clientKeys()
      const baseUrl = await startAdvanced(keys, { clientId: undefined, enableRegistration: true })
      const res = await fetch(`${baseUrl}/reg`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          redirect_uris: [redirectUri],
          jwks: { keys: [keys.publicJwk] },
          tls_client_certificate_bound_access_tokens: false,
        }),
      })
      expect(res.status).toBe(400)
    })
  })
})
