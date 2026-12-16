import { describe, it, expect, afterEach, beforeAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import { SignJWT, exportJWK, generateKeyPair, type JWK, type CryptoKey } from 'jose'
import type { AppOptions } from '../src/server.js'

const issuer = 'http://localhost:8484'
const clientId = 'attested-client'
const redirectUri = 'http://localhost:3000/cb'

describe('Attestation-Based Client Authentication', () => {
  let server: Server | undefined
  let attesterKey: CryptoKey
  let attesterJwks: { keys: JWK[] }
  let instanceKey: CryptoKey
  let instanceJwk: JWK

  beforeAll(async () => {
    const attester = await generateKeyPair('ES256')
    attesterKey = attester.privateKey
    attesterJwks = { keys: [{ ...(await exportJWK(attester.publicKey)), alg: 'ES256', use: 'sig', kid: 'attester' }] }
    const instance = await generateKeyPair('ES256')
    instanceKey = instance.privateKey
    instanceJwk = await exportJWK(instance.publicKey)
  })

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions>): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({ clientId, redirectUri, enableRegistration: true, attesterJwks, ...options })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  async function challenge(baseUrl: string): Promise<string> {
    const res = await fetch(`${baseUrl}/challenge`, { method: 'POST' })
    return ((await res.json()) as { attestation_challenge: string }).attestation_challenge
  }

  /** The two headers a client instance sends: its attestation, and the proof it holds the attested key. */
  async function attestationHeaders(
    baseUrl: string,
    { subject = clientId, signWith = attesterKey } = {},
  ): Promise<Record<string, string>> {
    const attestation = await new SignJWT({ cnf: { jwk: instanceJwk } })
      .setProtectedHeader({ alg: 'ES256', typ: 'oauth-client-attestation+jwt', kid: 'attester' })
      .setIssuer('https://attester.example.com')
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(signWith)
    const pop = await new SignJWT({ challenge: await challenge(baseUrl) })
      .setProtectedHeader({ alg: 'ES256', typ: 'oauth-client-attestation-pop+jwt' })
      .setIssuer(clientId)
      .setAudience(issuer)
      .setJti(randomUUID())
      .setIssuedAt()
      .sign(instanceKey)
    return { 'oauth-client-attestation': attestation, 'oauth-client-attestation-pop': pop }
  }

  const token = (baseUrl: string, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId }),
    })

  it('advertises the attestation client authentication methods', async () => {
    const baseUrl = await start({})
    const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-configuration`)).json()) as Record<
      string,
      unknown
    >
    expect(metadata.token_endpoint_auth_methods_supported).toEqual(
      expect.arrayContaining(['attest_jwt_client_auth', 'attest_jwt_client_auth_dpop']),
    )
  })

  it('authenticates the static public client with an attestation signed by a trusted attester', async () => {
    const baseUrl = await start({})
    const res = await token(baseUrl, await attestationHeaders(baseUrl))
    expect(res.status).toBe(200)
    expect(((await res.json()) as { access_token: string }).access_token).toBeTruthy()
  })

  it('rejects a client that sends no attestation', async () => {
    const baseUrl = await start({})
    expect((await token(baseUrl)).status).toBe(401)
  })

  it('rejects an attestation signed by an attester it does not trust', async () => {
    const baseUrl = await start({})
    const { privateKey } = await generateKeyPair('ES256')
    const res = await token(baseUrl, await attestationHeaders(baseUrl, { signWith: privateKey }))
    expect(res.status).toBe(401)
  })

  it('rejects an attestation issued for another client', async () => {
    const baseUrl = await start({})
    const res = await token(baseUrl, await attestationHeaders(baseUrl, { subject: 'someone-else' }))
    expect(res.status).toBe(401)
  })

  it('rejects a proof of possession without the server challenge', async () => {
    const baseUrl = await start({})
    const headers = await attestationHeaders(baseUrl)
    const pop = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', typ: 'oauth-client-attestation-pop+jwt' })
      .setIssuer(clientId)
      .setAudience(issuer)
      .setJti(randomUUID())
      .setIssuedAt()
      .sign(instanceKey)
    const res = await token(baseUrl, { ...headers, 'oauth-client-attestation-pop': pop })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('use_attestation_challenge')
  })

  it('validates an attestation sent next to a client secret', async () => {
    const baseUrl = await start({ clientSecret: 'attested-secret' })
    const basic = `Basic ${Buffer.from(`${clientId}:attested-secret`).toString('base64')}`
    const params = new URLSearchParams({ grant_type: 'client_credentials' })
    const send = (headers: Record<string, string>) =>
      fetch(`${baseUrl}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic, ...headers },
        body: params,
      })

    expect((await send({})).status).toBe(200)
    expect((await send(await attestationHeaders(baseUrl))).status).toBe(200)
    const { privateKey } = await generateKeyPair('ES256')
    expect((await send(await attestationHeaders(baseUrl, { signWith: privateKey }))).status).not.toBe(200)
  })

  it('lets a dynamically registered client choose attestation authentication', async () => {
    const baseUrl = await start({})
    const res = await fetch(`${baseUrl}/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: 'attest_jwt_client_auth' }),
    })
    expect(res.status).toBe(201)
  })

  it('does not know the attestation methods when no attester is configured', async () => {
    const baseUrl = await start({ attesterJwks: undefined })
    const res = await fetch(`${baseUrl}/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: 'attest_jwt_client_auth' }),
    })
    expect(res.status).toBe(400)
  })
})
