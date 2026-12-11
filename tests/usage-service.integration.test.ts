import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StaticProvider, Tier } from '@getargvio/argvio'

import { createApp } from '../src/server.js'
import {
  reportServiceSettings,
  routeTemplate,
  serviceSettings,
  startUsageAnalytics,
  stopUsageAnalytics,
  usageProvider,
  usageRequests,
} from '../src/usage-analytics.js'

describe('routeTemplate', () => {
  it('names the routes of the server by template, never by ID', () => {
    expect(routeTemplate('/token')).toBe('/token')
    expect(routeTemplate('/.well-known/openid-configuration')).toBe('/.well-known/openid-configuration')
    expect(routeTemplate('/auth/9a1f2c')).toBe('/auth/{uid}')
    expect(routeTemplate('/reg/client-secret-id')).toBe('/reg/{id}')
    expect(routeTemplate('/interaction/9a1f2c')).toBe('/interaction/{uid}')
    expect(routeTemplate('/interaction/9a1f2c/login')).toBe('/interaction/{uid}/login')
    expect(routeTemplate('/interaction/9a1f2c/whatever')).toBeUndefined()
    expect(routeTemplate('/session/end/confirm')).toBe('/session/end/*')
  })

  it('follows a custom interaction path without sending it', () => {
    expect(routeTemplate('/login-here/abc', '/login-here/')).toBe('/interaction/{uid}')
  })

  it('does not name a path the server has no route for', () => {
    expect(routeTemplate('/output.css')).toBeUndefined()
    expect(routeTemplate('/users/42')).toBeUndefined()
  })
})

describe('serviceSettings', () => {
  it('reports fixed values only', () => {
    const settings = serviceSettings(
      {
        accessTokenFormat: 'jwt',
        enableRegistration: true,
        clientId: 'brave-badger-1a2b3c',
        redirectUri: 'https://internal.example.com/cb',
        interactionPath: '/secret-login',
        rateLimit: { max: 7, disabled: false },
        rarTypes: ['payment'],
      },
      'next-auth',
      { STUBIDP_DATABASE_DIALECT: 'postgres', STUBIDP_DATABASE_URL: 'postgres://u:pw@db.internal/x' },
    )
    expect(settings).toMatchObject({
      storage: 'postgres',
      preset: 'next-auth',
      'access-token-format': 'jwt',
      registration: 'on',
      'public-client': 'on',
      'custom-interaction-path': 'on',
      'rate-limit': 'on',
      rar: 'on',
      jwe: 'off',
    })
    for (const [key, value] of Object.entries(settings)) {
      expect(`${key}=${value}`).toMatch(/^[a-z0-9][a-z0-9._-]*=[a-z0-9][a-z0-9._-]*$/)
    }
    expect(JSON.stringify(settings)).not.toMatch(/internal|secret|payment|brave/)
  })

  it('treats a missing rate-limit option as off, as the server does', () => {
    expect(serviceSettings({})['rate-limit']).toBe('off')
    expect(serviceSettings({ rateLimit: {} })['rate-limit']).toBe('on')
  })
})

describe('service run', () => {
  let collector: Server | undefined
  let bodies: Record<string, string>
  let app: Server | undefined

  beforeEach(() => {
    bodies = {}
    delete process.env.DO_NOT_TRACK
    delete process.env.ARGVIO_DISABLED
  })

  afterEach(() => {
    collector?.close()
    app?.close()
  })

  it('reports the lifecycle, the settings and the operations without request content', async () => {
    collector = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        bodies[req.url ?? ''] = (bodies[req.url ?? ''] ?? '') + Buffer.concat(chunks).toString('latin1')
        res.end('{}')
      })
    })
    await new Promise<void>((resolve) => collector!.listen(0, resolve))
    const collectorPort = (collector.address() as { port: number }).port

    startUsageAnalytics('0.0.0-test', false, [], undefined, {
      endpoint: `http://127.0.0.1:${collectorPort}`,
      consentProvider: new StaticProvider(Tier.Basic),
      installIdPath: join(mkdtempSync(join(tmpdir(), 'stubidp-install-')), 'install-id'),
    })

    const options = { clientId: 'brave-badger-1a2b3c', redirectUri: 'http://localhost:3000/cb' }
    const served = await createApp({ ...options, onRequest: usageRequests(), onProvider: usageProvider })
    reportServiceSettings(options, 'next-auth')
    await new Promise<void>((resolve) => {
      app = served.listen(0, resolve)
    })
    const port = (app!.address() as { port: number }).port

    await fetch(`http://127.0.0.1:${port}/.well-known/openid-configuration`)
    await fetch(`http://127.0.0.1:${port}/auth/secret-uid-123`)
    await fetch(`http://127.0.0.1:${port}/not-a-route/secret-path-456`)
    await fetch(`http://127.0.0.1:${port}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=secret-code-789',
    })
    await stopUsageAnalytics()

    const logs = bodies['/v1/logs'] ?? ''
    const metrics = bodies['/v1/metrics'] ?? ''
    for (const want of [
      'cli.service.started',
      'cli.service.config',
      'cli.setting.preset',
      'next-auth',
      'cli.service.stopped',
      'shutdown',
    ]) {
      expect(logs, want).toContain(want)
    }
    for (const want of [
      'cli.operation.duration',
      'oidc.grants',
      'oidc.events',
      'authorization_code',
      'POST /token',
      'GET /.well-known/openid-configuration',
      'GET /auth/{uid}',
      'unmatched',
    ]) {
      expect(metrics, want).toContain(want)
    }
    expect(logs + metrics).not.toMatch(/secret-uid-123|secret-path-456|secret-code-789|brave-badger/)
  })
})
