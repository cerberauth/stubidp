import { describe, it, expect, afterEach } from 'vitest'
import type { Server } from 'node:http'
import type { AppOptions } from '../src/server.js'

const redirectUri = 'http://localhost:3000/cb'

describe('Relying Party Metadata Choices', () => {
  let server: Server | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  async function register(options: Partial<AppOptions>, metadata: Record<string, unknown>) {
    const { createApp } = await import('../src/server.js')
    const app = await createApp({ enableRegistration: true, ...options })
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve)
    })
    const address = server!.address()
    if (typeof address === 'string' || address === null) throw new Error('failed to determine test server address')
    const res = await fetch(`http://localhost:${address.port}/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri], ...metadata }),
    })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }

  it('resolves each choice list to a value StubIdP supports', async () => {
    const { status, body } = await register(
      { enableRpMetadataChoices: true },
      {
        id_token_signing_alg_values_supported: ['ES256', 'RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
      },
    )
    expect(status).toBe(201)
    // ES256 has no key behind it in the default JWKS, so the first supported choice is RS256
    expect(body.id_token_signed_response_alg).toBe('RS256')
    expect(body.token_endpoint_auth_method).toBe('client_secret_post')
  })

  it('rejects choices that the provider cannot satisfy', async () => {
    const { status, body } = await register(
      { enableRpMetadataChoices: true },
      { id_token_signing_alg_values_supported: ['PS256', 'ES256'] },
    )
    expect(status).toBe(400)
    expect(body.error).toBe('invalid_client_metadata')
  })

  it('does not apply the choices when the feature is disabled', async () => {
    const { status, body } = await register({}, { id_token_signing_alg_values_supported: ['PS256', 'ES256'] })
    expect(status).toBe(201)
    expect(body.id_token_signed_response_alg).toBe('RS256')
    expect(body).not.toHaveProperty('id_token_signing_alg_values_supported')
  })
})
