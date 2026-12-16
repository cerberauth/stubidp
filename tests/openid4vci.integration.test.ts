import { describe, it, expect, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import type { Server } from 'node:http'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, type JWK, type CryptoKey } from 'jose'
import type { AppOptions } from '../src/server.js'

const issuer = 'http://localhost:8484'
const clientId = 'wallet'
const clientSecret = 'wallet-secret'
const redirectUri = 'http://localhost:3000/cb'
const PRE_AUTHORIZED = 'urn:ietf:params:oauth:grant-type:pre-authorized_code'
const basic = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`

interface Offer {
  error?: string
  credential_offer: {
    credential_issuer: string
    credential_configuration_ids: string[]
    grants: Record<string, { 'pre-authorized_code': string; tx_code?: { input_mode: string; length: number } }>
  }
  credential_offer_uri: string
}

interface IssuerMetadata {
  credential_issuer: string
  credential_endpoint: string
  nonce_endpoint: string
  credential_configurations_supported: Record<string, Record<string, unknown>>
}

describe('OpenID4VCI', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions> = {}): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      clientId,
      clientSecret,
      redirectUri,
      skipPrompt: true,
      defaultUser: { sub: 'jane', email: 'jane@example.com', given_name: 'Jane' },
      enableOpenid4vci: true,
      ...options,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  const formPost = (url: string, params: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params),
    })

  async function createOffer(baseUrl: string, body: Record<string, unknown> = {}) {
    const res = await fetch(`${baseUrl}/credential-offer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, body: (await res.json()) as Offer }
  }

  /** The wallet side: a proof of possession of a fresh key, with the nonce of the issuer. */
  async function walletProof(baseUrl: string) {
    const { privateKey, publicKey } = await generateKeyPair('ES256')
    const jwk = await exportJWK(publicKey)
    const nonce = ((await (await fetch(`${baseUrl}/challenge`, { method: 'POST' })).json()) as { c_nonce: string })
      .c_nonce
    const proof = await new SignJWT({ nonce })
      .setProtectedHeader({ alg: 'ES256', typ: 'openid4vci-proof+jwt', jwk })
      .setIssuer(clientId)
      .setAudience(issuer)
      .setIssuedAt()
      .sign(privateKey as CryptoKey)
    return { proof, jwk }
  }

  const credentialRequest = (baseUrl: string, accessToken: string, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/credential`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
    })

  async function readCredential(baseUrl: string, credential: string) {
    const [jwt, ...disclosures] = credential.split('~')
    const jwks = await (await fetch(`${baseUrl}/jwks`)).json()
    const { payload, protectedHeader } = await jwtVerify(jwt, createLocalJWKSet(jwks as { keys: JWK[] }), { issuer })
    const claims = Object.fromEntries(
      disclosures.filter(Boolean).map((disclosure) => {
        const [, name, value] = JSON.parse(Buffer.from(disclosure, 'base64url').toString()) as [string, string, unknown]
        expect(payload._sd).toContain(createHash('sha256').update(disclosure).digest('base64url'))
        return [name, value]
      }),
    )
    return { payload, protectedHeader, claims, endsWithSeparator: credential.endsWith('~') }
  }

  it('publishes the credential issuer metadata', async () => {
    const baseUrl = await start()
    const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-credential-issuer`)).json()) as IssuerMetadata
    expect(metadata.credential_issuer).toBe(issuer)
    expect(metadata.credential_endpoint).toBe(`${baseUrl}/credential`)
    expect(metadata.nonce_endpoint).toBe(`${baseUrl}/challenge`)
    expect(metadata.credential_configurations_supported.StubCredential).toMatchObject({
      format: 'dc+sd-jwt',
      scope: 'stub_credential',
    })
  })

  it('issues an SD-JWT VC through the pre-authorized code flow', async () => {
    const baseUrl = await start()
    const offer = await createOffer(baseUrl)
    expect(offer.status).toBe(201)
    expect(offer.body.credential_offer).toMatchObject({
      credential_issuer: issuer,
      credential_configuration_ids: ['StubCredential'],
    })
    expect(offer.body.credential_offer_uri).toMatch(/^openid-credential-offer:\/\/\?credential_offer=/)
    const code = offer.body.credential_offer.grants[PRE_AUTHORIZED]['pre-authorized_code']

    const token = await formPost(
      `${baseUrl}/token`,
      { grant_type: PRE_AUTHORIZED, 'pre-authorized_code': code },
      { authorization: basic },
    )
    expect(token.status).toBe(200)
    const { access_token } = (await token.json()) as { access_token: string }

    const { proof, jwk } = await walletProof(baseUrl)
    const res = await credentialRequest(baseUrl, access_token, {
      credential_configuration_id: 'StubCredential',
      proofs: { jwt: [proof] },
    })
    expect(res.status).toBe(200)
    const { credentials } = (await res.json()) as { credentials: { credential: string }[] }
    expect(credentials).toHaveLength(1)

    const { payload, protectedHeader, claims, endsWithSeparator } = await readCredential(
      baseUrl,
      credentials[0].credential,
    )
    expect(protectedHeader.typ).toBe('dc+sd-jwt')
    expect(payload).toMatchObject({ vct: 'urn:cerberauth:stubidp:credential:stub', sub: 'jane', _sd_alg: 'sha-256' })
    expect(payload.cnf).toEqual({ jwk })
    expect(claims).toMatchObject({ email: 'jane@example.com', given_name: 'Jane' })
    expect(endsWithSeparator).toBe(true)
  })

  it('does not honour a pre-authorized code twice', async () => {
    const baseUrl = await start()
    const offer = await createOffer(baseUrl)
    const params = {
      grant_type: PRE_AUTHORIZED,
      'pre-authorized_code': offer.body.credential_offer.grants[PRE_AUTHORIZED]['pre-authorized_code'],
    }
    expect((await formPost(`${baseUrl}/token`, params, { authorization: basic })).status).toBe(200)
    expect((await formPost(`${baseUrl}/token`, params, { authorization: basic })).status).toBe(400)
  })

  it('asks the wallet for the transaction code of the offer', async () => {
    const baseUrl = await start()
    const offer = await createOffer(baseUrl, { tx_code: '1234' })
    const grant = offer.body.credential_offer.grants[PRE_AUTHORIZED]
    expect(grant.tx_code).toEqual({ input_mode: 'numeric', length: 4 })

    const token = (txCode?: string) =>
      formPost(
        `${baseUrl}/token`,
        {
          grant_type: PRE_AUTHORIZED,
          'pre-authorized_code': grant['pre-authorized_code'],
          ...(txCode ? { tx_code: txCode } : {}),
        },
        { authorization: basic },
      )
    expect((await token()).status).toBe(400)
    expect((await token('0000')).status).toBe(400)
    // a wrong code revokes the pre-authorized code
    expect((await token('1234')).status).toBe(400)
  })

  it('issues the credential for the user the offer names', async () => {
    const baseUrl = await start()
    const offer = await createOffer(baseUrl, { sub: 'john' })
    const token = await formPost(
      `${baseUrl}/token`,
      {
        grant_type: PRE_AUTHORIZED,
        'pre-authorized_code': offer.body.credential_offer.grants[PRE_AUTHORIZED]['pre-authorized_code'],
      },
      { authorization: basic },
    )
    const { access_token } = (await token.json()) as { access_token: string }
    const { proof } = await walletProof(baseUrl)
    const res = await credentialRequest(baseUrl, access_token, {
      credential_configuration_id: 'StubCredential',
      proofs: { jwt: [proof] },
    })
    const { credentials } = (await res.json()) as { credentials: { credential: string }[] }
    expect((await readCredential(baseUrl, credentials[0].credential)).payload.sub).toBe('john')
  })

  it('issues an SD-JWT VC through the authorization code flow', async () => {
    const baseUrl = await start({ defaultUser: { sub: 'jane', email: 'jane@example.com' } })
    const cookies = new Map<string, string>()
    let location: string | null =
      `${baseUrl}/auth?` +
      new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: 'openid stub_credential',
      })
    let code: string | null = null
    for (let hop = 0; hop < 10 && !code; hop++) {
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
      if (location?.startsWith(redirectUri)) code = new URL(location).searchParams.get('code')
    }
    expect(code).toBeTruthy()

    const token = await formPost(
      `${baseUrl}/token`,
      { grant_type: 'authorization_code', code: code!, redirect_uri: redirectUri },
      { authorization: basic },
    )
    const { access_token } = (await token.json()) as { access_token: string }
    const { proof } = await walletProof(baseUrl)
    const res = await credentialRequest(baseUrl, access_token, {
      credential_configuration_id: 'StubCredential',
      proofs: { jwt: [proof] },
    })
    expect(res.status).toBe(200)
    const { credentials } = (await res.json()) as { credentials: { credential: string }[] }
    expect((await readCredential(baseUrl, credentials[0].credential)).claims).toMatchObject({
      email: 'jane@example.com',
    })
  })

  it('refuses a credential request without a valid proof', async () => {
    const baseUrl = await start()
    const offer = await createOffer(baseUrl)
    const token = await formPost(
      `${baseUrl}/token`,
      {
        grant_type: PRE_AUTHORIZED,
        'pre-authorized_code': offer.body.credential_offer.grants[PRE_AUTHORIZED]['pre-authorized_code'],
      },
      { authorization: basic },
    )
    const { access_token } = (await token.json()) as { access_token: string }
    const res = await credentialRequest(baseUrl, access_token, { credential_configuration_id: 'StubCredential' })
    expect(res.status).toBe(400)
  })

  it('offers the credential configurations it is given', async () => {
    const baseUrl = await start({
      credentialConfigurations: {
        EmployeeBadge: { format: 'dc+sd-jwt', vct: 'urn:example:employee', scope: 'employee_badge' },
      },
    })
    const metadata = (await (await fetch(`${baseUrl}/.well-known/openid-credential-issuer`)).json()) as IssuerMetadata
    expect(Object.keys(metadata.credential_configurations_supported)).toEqual(['EmployeeBadge'])

    const offer = await createOffer(baseUrl, { credential_configuration_id: 'EmployeeBadge' })
    expect(offer.body.credential_offer.credential_configuration_ids).toEqual(['EmployeeBadge'])
    const token = await formPost(
      `${baseUrl}/token`,
      {
        grant_type: PRE_AUTHORIZED,
        'pre-authorized_code': offer.body.credential_offer.grants[PRE_AUTHORIZED]['pre-authorized_code'],
      },
      { authorization: basic },
    )
    const { access_token } = (await token.json()) as { access_token: string }
    const res = await credentialRequest(baseUrl, access_token, { credential_configuration_id: 'EmployeeBadge' })
    expect(res.status).toBe(200)
    const { credentials } = (await res.json()) as { credentials: { credential: string }[] }
    expect((await readCredential(baseUrl, credentials[0].credential)).payload.vct).toBe('urn:example:employee')
  })

  it('rejects an unknown credential configuration for an offer', async () => {
    const baseUrl = await start()
    const offer = await createOffer(baseUrl, { credential_configuration_id: 'Nope' })
    expect(offer.status).toBe(400)
    expect(offer.body.error).toBe('invalid_request')
  })

  it('needs a client for the offer', async () => {
    const baseUrl = await start({ clientId: undefined, clientSecret: undefined, redirectUri: undefined })
    const offer = await createOffer(baseUrl)
    expect(offer.status).toBe(400)
  })

  it('only issues the formats it can sign', async () => {
    const { createProvider } = await import('../src/provider.js')
    await expect(
      createProvider({
        credentialConfigurations: { mdl: { format: 'mso_mdoc', doctype: 'org.iso.18013.5.1.mDL', scope: 'mdl' } },
      }),
    ).rejects.toThrow('dc+sd-jwt')
  })

  it('is off unless enabled', async () => {
    const baseUrl = await start({ enableOpenid4vci: false })
    expect((await fetch(`${baseUrl}/.well-known/openid-credential-issuer`)).status).toBe(404)
    expect((await fetch(`${baseUrl}/credential-offer`, { method: 'POST' })).status).toBe(404)
  })
})
