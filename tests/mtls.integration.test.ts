import { describe, it, expect, afterEach } from 'vitest'
import { X509Certificate, hash } from 'node:crypto'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'
import { CLIENT_CERT_PEM } from './mtls-fixture.js'

const redirectUri = 'http://localhost:3000/cb'
const cert = new X509Certificate(CLIENT_CERT_PEM)
const thumbprint = hash('sha256', cert.raw, 'base64url')
const certHeader = encodeURIComponent(CLIENT_CERT_PEM)

describe('Mutual TLS client authentication and certificate-bound tokens (RFC 8705)', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function start(options: Partial<AppOptions>): Promise<string> {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({ enableRegistration: true, ...options })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    return `http://localhost:${address.port}`
  }

  async function register(baseUrl: string, metadata: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri], grant_types: ['client_credentials'], ...metadata }),
    })
    return { status: res.status, body: (await res.json()) as Record<string, string> }
  }

  function post(baseUrl: string, path: string, params: Record<string, string>, headers: Record<string, string> = {}) {
    return fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params),
    })
  }

  const selfSignedJwks = () => ({
    keys: [
      { ...cert.publicKey.export({ format: 'jwk' }), x5c: [CLIENT_CERT_PEM.replace(/-----[A-Z ]+-----|\s/g, '')] },
    ],
  })

  it('authenticates a self_signed_tls_client_auth client and binds its access token to the certificate', async () => {
    const baseUrl = await start({ enableMtls: true })
    const { body: client } = await register(baseUrl, {
      token_endpoint_auth_method: 'self_signed_tls_client_auth',
      tls_client_certificate_bound_access_tokens: true,
      jwks: selfSignedJwks(),
    })

    const params = { grant_type: 'client_credentials', client_id: client.client_id }
    const withoutCert = await post(baseUrl, '/token', params)
    expect(withoutCert.status).toBe(401)
    expect(((await withoutCert.json()) as { error: string }).error).toBe('invalid_client')

    const res = await post(baseUrl, '/token', params, { 'x-ssl-client-cert': certHeader })
    expect(res.status).toBe(200)
    const { access_token } = (await res.json()) as { access_token: string }

    const introspection = await post(
      baseUrl,
      '/token/introspection',
      { token: access_token, client_id: client.client_id },
      { 'x-ssl-client-cert': certHeader },
    )
    expect(await introspection.json()).toMatchObject({ active: true, cnf: { 'x5t#S256': thumbprint } })
  })

  it('authenticates a tls_client_auth client on the subject DN of the certificate', async () => {
    const baseUrl = await start({ enableMtls: true })
    const matching = await register(baseUrl, {
      token_endpoint_auth_method: 'tls_client_auth',
      tls_client_auth_subject_dn: 'CN=stubidp-test-client,O=CerberAuth',
    })
    const other = await register(baseUrl, {
      token_endpoint_auth_method: 'tls_client_auth',
      tls_client_auth_subject_dn: 'CN=someone-else',
    })

    const headers = { 'x-ssl-client-cert': certHeader }
    const ok = await post(
      baseUrl,
      '/token',
      { grant_type: 'client_credentials', client_id: matching.body.client_id },
      headers,
    )
    expect(ok.status).toBe(200)
    const denied = await post(
      baseUrl,
      '/token',
      { grant_type: 'client_credentials', client_id: other.body.client_id },
      headers,
    )
    expect(denied.status).toBe(401)
  })

  it('reads the certificate from the configured header', async () => {
    const baseUrl = await start({ enableMtls: true, mtlsCertHeader: 'x-client-cert' })
    const { body: client } = await register(baseUrl, {
      token_endpoint_auth_method: 'self_signed_tls_client_auth',
      jwks: selfSignedJwks(),
    })
    const params = { grant_type: 'client_credentials', client_id: client.client_id }
    expect((await post(baseUrl, '/token', params, { 'x-ssl-client-cert': certHeader })).status).toBe(401)
    expect((await post(baseUrl, '/token', params, { 'x-client-cert': certHeader })).status).toBe(200)
  })

  it('binds the access tokens of the static client when asked to', async () => {
    const baseUrl = await start({
      clientId: 'static-client',
      clientSecret: 'static-secret',
      redirectUri,
      grantTypes: ['client_credentials'],
      mtlsBoundAccessTokens: true,
    })
    const basic = `Basic ${Buffer.from('static-client:static-secret').toString('base64')}`

    const res = await post(
      baseUrl,
      '/token',
      { grant_type: 'client_credentials' },
      { authorization: basic, 'x-ssl-client-cert': certHeader },
    )
    expect(res.status).toBe(200)
    const { access_token } = (await res.json()) as { access_token: string }
    const introspection = await post(baseUrl, '/token/introspection', { token: access_token }, { authorization: basic })
    expect(await introspection.json()).toMatchObject({ active: true, cnf: { 'x5t#S256': thumbprint } })

    const withoutCert = await post(baseUrl, '/token', { grant_type: 'client_credentials' }, { authorization: basic })
    expect(withoutCert.status).toBe(400)
  })

  it('does not accept the mutual TLS client authentication methods when disabled', async () => {
    const baseUrl = await start({})
    const { status } = await register(baseUrl, {
      token_endpoint_auth_method: 'self_signed_tls_client_auth',
      jwks: selfSignedJwks(),
    })
    expect(status).toBe(400)
  })
})
