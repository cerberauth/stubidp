import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from 'jose'
import type { AppOptions } from '../src/server.js'

const issuer = 'http://localhost:8484'
const clientId = 'wallet'
const redirectUri = 'http://localhost:3000/cb'

interface Keys {
  privateKey: CryptoKey
  publicJwk: JWK
}

async function newKeys(kid: string): Promise<Keys> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  return { privateKey, publicJwk: { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' } }
}

describe('Attestation-Based Client Authentication', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions> = {}): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      redirectUri,
      enableAttestClientAuth: true,
      clientAuthMethod: 'attest_jwt_client_auth',
      ...options,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  /** The attester signs the attestation of the wallet instance, which holds `instance`. */
  async function attestation(
    attester: Keys,
    instance: Keys,
    { sub = clientId, signedWithHeaderKey = false }: { sub?: string; signedWithHeaderKey?: boolean } = {},
  ) {
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT({ cnf: { jwk: instance.publicJwk } })
      .setProtectedHeader({
        alg: 'ES256',
        typ: 'oauth-client-attestation+jwt',
        ...(signedWithHeaderKey ? { jwk: attester.publicJwk } : { kid: attester.publicJwk.kid }),
      })
      .setIssuer('https://attester.example.com')
      .setSubject(sub)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(attester.privateKey)
  }

  async function pop(
    instance: Keys,
    { challenge, aud = issuer, jti = crypto.randomUUID() }: Record<string, string> = {},
  ) {
    return new SignJWT({ ...(challenge ? { challenge } : {}), jti })
      .setProtectedHeader({ alg: 'ES256', typ: 'oauth-client-attestation-pop+jwt' })
      .setIssuer(clientId)
      .setAudience(aud)
      .setIssuedAt()
      .sign(instance.privateKey)
  }

  const form = (url: string, params: Record<string, string>, headers: Record<string, string>) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params),
    })

  async function challenge(baseUrl: string): Promise<string> {
    const res = await fetch(`${baseUrl}/challenge`, { method: 'POST' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { attestation_challenge: string }
    expect(res.headers.get('oauth-client-attestation-challenge')).toBe(body.attestation_challenge)
    return body.attestation_challenge
  }

  const clientCredentials = (baseUrl: string, headers: Record<string, string>, path = '/token') =>
    form(`${baseUrl}${path}`, { grant_type: 'client_credentials' }, headers)

  it('advertises the method and the challenge endpoint', async () => {
    const baseUrl = await start()
    const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-configuration`)).json()) as Record<
      string,
      unknown
    >
    expect(metadata.token_endpoint_auth_methods_supported).toContain('attest_jwt_client_auth')
    expect(metadata.token_endpoint_auth_methods_supported).toContain('attest_jwt_client_auth_dpop')
    expect(metadata.challenge_endpoint).toBe(`${baseUrl}/challenge`)
    expect(metadata.client_attestation_signing_alg_values_supported).toContain('ES256')
  })

  it('is off by default', async () => {
    const baseUrl = await start({ enableAttestClientAuth: undefined, clientAuthMethod: undefined, clientSecret: 's' })
    const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-configuration`)).json()) as Record<
      string,
      unknown
    >
    expect(metadata.token_endpoint_auth_methods_supported).not.toContain('attest_jwt_client_auth')
    expect((await fetch(`${baseUrl}/challenge`, { method: 'POST' })).status).toBe(404)
  })

  it('refuses an attest method without the feature', async () => {
    await expect(start({ enableAttestClientAuth: false })).rejects.toThrow(/requires STUBIDP_ENABLE_ATTEST_CLIENT_AUTH/)
  })

  it('authenticates the client with a signed attestation and a proof of possession', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')
    const headers = async () => ({
      'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
      'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
    })

    const res = await clientCredentials(baseUrl, await headers())
    expect(res.status).toBe(200)
    expect(((await res.json()) as { access_token: string }).access_token).toBeTruthy()
  })

  it('asks for a challenge when the proof of possession has none', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')
    const attestationJwt = await attestation(attester, instance, { signedWithHeaderKey: true })

    const first = await clientCredentials(baseUrl, {
      'oauth-client-attestation': attestationJwt,
      'oauth-client-attestation-pop': await pop(instance),
    })
    expect(first.status).toBe(400)
    expect(((await first.json()) as { error: string }).error).toBe('use_attestation_challenge')
    const next = first.headers.get('oauth-client-attestation-challenge')
    expect(next).toBeTruthy()

    const retry = await clientCredentials(baseUrl, {
      'oauth-client-attestation': attestationJwt,
      'oauth-client-attestation-pop': await pop(instance, { challenge: next! }),
    })
    expect(retry.status).toBe(200)
  })

  it('rejects a proof of possession signed with another key', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')
    const stranger = await newKeys('stranger')

    const res = await clientCredentials(baseUrl, {
      'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
      'oauth-client-attestation-pop': await pop(stranger, { challenge: await challenge(baseUrl) }),
    })
    expect(res.status).toBe(401)
    expect(((await res.json()) as { error: string }).error).toBe('invalid_client')
  })

  it('rejects a proof of possession for another audience', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')

    const res = await clientCredentials(baseUrl, {
      'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
      'oauth-client-attestation-pop': await pop(instance, {
        challenge: await challenge(baseUrl),
        aud: 'https://other.example.com',
      }),
    })
    expect(res.status).toBe(401)
  })

  it('rejects a replayed proof of possession', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')
    const headers = {
      'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
      'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
    }

    expect((await clientCredentials(baseUrl, headers)).status).toBe(200)
    const replay = await clientCredentials(baseUrl, headers)
    expect(replay.status).toBe(401)
  })

  it('rejects an attestation about another client', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')

    const res = await clientCredentials(baseUrl, {
      'oauth-client-attestation': await attestation(attester, instance, {
        sub: 'someone-else',
        signedWithHeaderKey: true,
      }),
      'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
    })
    expect(res.status).toBe(401)
  })

  it('rejects a request without proof of possession', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')

    const res = await clientCredentials(baseUrl, {
      'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
    })
    expect(res.status).toBe(401)
  })

  it('rejects a challenge that was not issued by the server', async () => {
    const baseUrl = await start()
    const attester = await newKeys('attester')
    const instance = await newKeys('instance')

    const res = await clientCredentials(baseUrl, {
      'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
      'oauth-client-attestation-pop': await pop(instance, { challenge: 'made-up' }),
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('use_attestation_challenge')
  })

  describe('with a trusted attester', () => {
    it('accepts attestations signed by its key and rejects the others', async () => {
      const attester = await newKeys('attester')
      const baseUrl = await start({ attesterJwks: { keys: [attester.publicJwk] } })
      const instance = await newKeys('instance')
      const rogue = await newKeys('attester')

      const trusted = await clientCredentials(baseUrl, {
        'oauth-client-attestation': await attestation(attester, instance),
        'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
      })
      expect(trusted.status).toBe(200)

      const untrusted = await clientCredentials(baseUrl, {
        'oauth-client-attestation': await attestation(rogue, instance),
        'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
      })
      expect(untrusted.status).toBe(401)
    })

    it('does not trust the key an attestation brings along', async () => {
      const attester = await newKeys('attester')
      const baseUrl = await start({ attesterJwks: { keys: [attester.publicJwk] } })
      const instance = await newKeys('instance')
      const rogue = await newKeys('attester')

      const res = await clientCredentials(baseUrl, {
        'oauth-client-attestation': await attestation(rogue, instance, { signedWithHeaderKey: true }),
        'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
      })
      expect(res.status).toBe(401)
    })

    it('is implied by the attester keys', async () => {
      const attester = await newKeys('attester')
      const baseUrl = await start({
        enableAttestClientAuth: undefined,
        clientAuthMethod: undefined,
        attesterJwks: { keys: [attester.publicJwk] },
      })
      expect((await fetch(`${baseUrl}/challenge`, { method: 'POST' })).status).toBe(200)
    })
  })

  describe('at the other client authenticated endpoints', () => {
    async function headersFor(baseUrl: string) {
      const attester = await newKeys('attester')
      const instance = await newKeys('instance')
      return async () => ({
        'oauth-client-attestation': await attestation(attester, instance, { signedWithHeaderKey: true }),
        'oauth-client-attestation-pop': await pop(instance, { challenge: await challenge(baseUrl) }),
      })
    }

    it('introspects and revokes tokens', async () => {
      const baseUrl = await start()
      const headers = await headersFor(baseUrl)
      const { access_token } = (await (await clientCredentials(baseUrl, await headers())).json()) as {
        access_token: string
      }

      const introspection = await form(`${baseUrl}/token/introspection`, { token: access_token }, await headers())
      expect(introspection.status).toBe(200)
      expect(((await introspection.json()) as { active: boolean }).active).toBe(true)

      const revocation = await form(`${baseUrl}/token/revocation`, { token: access_token }, await headers())
      expect(revocation.status).toBe(200)
      const after = await form(`${baseUrl}/token/introspection`, { token: access_token }, await headers())
      expect(((await after.json()) as { active: boolean }).active).toBe(false)
    })

    it('pushes authorization requests', async () => {
      const baseUrl = await start()
      const headers = await headersFor(baseUrl)

      const res = await form(
        `${baseUrl}/request`,
        {
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: 'openid',
          code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
          code_challenge_method: 'S256',
        },
        await headers(),
      )
      expect(res.status).toBe(201)
      expect(((await res.json()) as { request_uri: string }).request_uri).toMatch(/^urn:ietf:params:oauth:request_uri:/)
    })

    it('exposes the challenge header to browsers', async () => {
      const baseUrl = await start()
      const headers = await headersFor(baseUrl)

      const res = await clientCredentials(baseUrl, { ...(await headers()), origin: 'http://localhost:3000' })
      expect(res.status).toBe(200)
      expect(res.headers.get('access-control-expose-headers')).toMatch(/OAuth-Client-Attestation-Challenge/i)
    })
  })
})
