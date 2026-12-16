import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Server } from 'node:http'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'

const PRE_AUTHORIZED = 'urn:ietf:params:oauth:grant-type:pre-authorized_code'

/** The pre-authorized code and the nonce of the issuer survive the trip through a real database. */
describe('OpenID4VCI on a SQLite database', () => {
  let server: Server
  let baseUrl: string

  beforeAll(async () => {
    process.env.STUBIDP_DATABASE_DIALECT = 'sqlite'
    const db = drizzle(new Database(':memory:'))
    migrate(db, { migrationsFolder: './migrations/sqlite' })

    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      db,
      clientId: 'wallet',
      redirectUri: 'http://localhost:3000/cb',
      defaultUser: { sub: 'jane', email: 'jane@example.com' },
      enableOpenid4vci: true,
    })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    baseUrl = `http://localhost:${address.port}`
  })

  afterAll(() => {
    server?.close()
    delete process.env.STUBIDP_DATABASE_DIALECT
  })

  it('issues a credential for a public wallet through the pre-authorized code flow', async () => {
    const offer = (await (await fetch(`${baseUrl}/credential-offer`, { method: 'POST' })).json()) as {
      credential_offer: { grants: Record<string, { 'pre-authorized_code': string }> }
    }
    const token = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: PRE_AUTHORIZED,
        client_id: 'wallet',
        'pre-authorized_code': offer.credential_offer.grants[PRE_AUTHORIZED]['pre-authorized_code'],
      }),
    })
    expect(token.status).toBe(200)
    const { access_token } = (await token.json()) as { access_token: string }

    const { privateKey, publicKey } = await generateKeyPair('ES256')
    const { c_nonce } = (await (await fetch(`${baseUrl}/challenge`, { method: 'POST' })).json()) as {
      c_nonce: string
    }
    const proof = await new SignJWT({ nonce: c_nonce })
      .setProtectedHeader({ alg: 'ES256', typ: 'openid4vci-proof+jwt', jwk: await exportJWK(publicKey) })
      .setAudience('http://localhost:8484')
      .setIssuedAt()
      .sign(privateKey)
    const res = await fetch(`${baseUrl}/credential`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${access_token}` },
      body: JSON.stringify({ credential_configuration_id: 'StubCredential', proofs: { jwt: [proof] } }),
    })
    expect(res.status).toBe(200)
    const { credentials } = (await res.json()) as { credentials: { credential: string }[] }
    expect(credentials[0].credential.split('~')[0].split('.')).toHaveLength(3)
  })
})
