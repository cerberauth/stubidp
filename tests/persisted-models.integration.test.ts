import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'

/**
 * Pushed authorization requests and DPoP proof replay detection have models of their own in oidc-provider. Those
 * only fail against a real database, when the adapter does not know the model, so this runs the flows on SQLite.
 */
describe('models persisted through the SQLite adapter', () => {
  let server: Server
  let baseUrl: string
  const basic = `Basic ${Buffer.from('persisted-client:persisted-secret').toString('base64')}`

  beforeAll(async () => {
    process.env.STUBIDP_DATABASE_DIALECT = 'sqlite'
    const db = drizzle(new Database(':memory:'))
    migrate(db, { migrationsFolder: './migrations/sqlite' })

    const { createApp } = await import('../src/server.js')
    const app = await createApp({
      db,
      clientId: 'persisted-client',
      clientSecret: 'persisted-secret',
      redirectUri: 'http://localhost:3000/cb',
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

  it('stores a pushed authorization request and resolves its request_uri', async () => {
    const par = await fetch(`${baseUrl}/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
      body: new URLSearchParams({
        client_id: 'persisted-client',
        response_type: 'code',
        redirect_uri: 'http://localhost:3000/cb',
        scope: 'openid',
      }),
    })
    expect(par.status).toBe(201)
    const { request_uri } = (await par.json()) as { request_uri: string }

    const auth = await fetch(`${baseUrl}/auth?${new URLSearchParams({ client_id: 'persisted-client', request_uri })}`, {
      redirect: 'manual',
    })
    expect(auth.status).toBe(303)
    expect(auth.headers.get('location')).toContain('/interaction/')
  })

  it('rejects a DPoP proof that is replayed', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256')
    const jwk = await exportJWK(publicKey)
    const proof = () =>
      new SignJWT({ htm: 'POST', htu: `${baseUrl}/token` })
        .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk })
        .setJti(randomUUID())
        .setIssuedAt()
        .sign(privateKey)
    const token = (dpop: string) =>
      fetch(`${baseUrl}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic, dpop },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
      })

    const used = await proof()
    const first = await token(used)
    expect(first.status).toBe(200)
    expect(((await first.json()) as { token_type: string }).token_type).toBe('DPoP')

    const replay = await token(used)
    expect(replay.status).toBe(400)
    expect(((await replay.json()) as { error: string }).error).toBe('invalid_grant')

    // a proof with a new jti is still accepted: only the replay was refused
    expect((await token(await proof())).status).toBe(200)
  })
})
