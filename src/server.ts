import { trace, SpanStatusCode } from '@opentelemetry/api'
import express, { Express, Request, RequestHandler, Response, NextFunction } from 'express'
import { rateLimit } from 'express-rate-limit'
import type { Provider } from 'oidc-provider'
import helmet from 'helmet'
import { createHash } from 'node:crypto'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { DatabaseInstance } from './db/db.js'
import { PLAUSIBLE_ORIGIN, isTelemetryEnabled } from './telemetry-settings.js'
import { accessLog } from './access-log.js'
import { livenessHandler, pingDb, readinessHandler } from './health.js'
import { createCredentialOfferRouter } from './credential-offer.js'
import { createInteractionRouter } from './interactions.js'
import { createChildLogger, withRequestId } from './logger.js'
import { resolveCredentialConfigurations } from './openid4vci.js'
import { createProvider, ProviderOptions } from './provider.js'
import { requestContext } from './request-context.js'
import { errorPage, homePage } from './views/index.js'
import { THEME_SCRIPT } from './views/layout.js'

const THEME_SCRIPT_CSP_HASH = `'sha256-${createHash('sha256').update(THEME_SCRIPT).digest('base64')}'`

const log = createChildLogger({ component: 'http' })

function cacheControl(
  options: {
    maxAge?: number
    staleWhileRevalidate?: number
    pathRules?: Record<string, { maxAge: number; staleWhileRevalidate?: number }>
  } = {},
) {
  return (_req: Request, res: Response, next: NextFunction) => {
    let maxAge = options.maxAge
    let staleWhileRevalidate = options.staleWhileRevalidate

    if (options.pathRules) {
      const path = _req.path
      for (const [pathPattern, rule] of Object.entries(options.pathRules)) {
        if (path === pathPattern) {
          maxAge = rule.maxAge
          staleWhileRevalidate = rule.staleWhileRevalidate
          break
        }
      }
    }

    if (maxAge === undefined) {
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate')
    } else {
      let header = `public, max-age=${maxAge}`
      if (staleWhileRevalidate) {
        header += `, stale-while-revalidate=${staleWhileRevalidate}`
      }
      res.set('Cache-Control', header)
    }
    next()
  }
}

interface ExposedError extends Error {
  status?: number
  statusCode?: number
  expose?: boolean
  error?: string
  error_description?: string
}

export interface RateLimitOptions {
  windowMs?: number
  max?: number
  disabled?: boolean
}

export interface AppOptions extends ProviderOptions {
  onRequest?: RequestHandler
  onProvider?: (provider: Provider) => void
  rateLimit?: RateLimitOptions
  skipPrompt?: boolean
  trustProxy?: boolean
  httpsRedirect?: boolean
  securityHeaders?: boolean
}

export async function createApp(options: AppOptions): Promise<Express> {
  const app: Express = express()
  app.use(requestContext())
  app.use(accessLog())
  if (options.onRequest) {
    app.use(options.onRequest)
  }

  const telemetry = isTelemetryEnabled(options.disableTelemetry)
  const oidc: Provider = await createProvider(options)
  options.onProvider?.(oidc)
  const discoveryPath = '/.well-known/openid-configuration'
  const jwksPath = oidc.pathFor('jwks', { mountPath: '' })

  let resolvedDb: DatabaseInstance | null = options.db ?? null
  if (!resolvedDb && process.env.STUBIDP_DATABASE_DIALECT) {
    const { db } = await import('./db/db.js')
    resolvedDb = db
  }

  const readinessChecks: Record<string, () => Promise<void>> = {
    oidc: async () => {
      if (!oidc.issuer) throw new Error('provider not initialized')
    },
  }
  if (resolvedDb) {
    const db = resolvedDb
    readinessChecks.db = () => pingDb(db)
  }

  app.get('/healthz', livenessHandler)
  app.get('/readyz', readinessHandler(readinessChecks))

  if (options.securityHeaders) {
    const directives = helmet.contentSecurityPolicy.getDefaultDirectives()
    delete directives['form-action']
    delete directives['upgrade-insecure-requests']
    directives['script-src'] = ["'self'", THEME_SCRIPT_CSP_HASH]
    if (telemetry) {
      directives['connect-src'] = ["'self'", PLAUSIBLE_ORIGIN]
    }
    if (options.httpsRedirect) {
      directives['upgrade-insecure-requests'] = []
    }
    app.use(
      helmet({
        contentSecurityPolicy: {
          useDefaults: false,
          directives,
        },
        // a popup response page must keep its cross-origin `window.opener` to postMessage the response back
        crossOriginOpenerPolicy: options.enableWebMessage ? false : undefined,
      }),
    )
  }

  if (process.env.STUBIDP_SERVE_STATIC) {
    const __dirname =
      import.meta.url && import.meta.url.startsWith('file:') ? path.dirname(fileURLToPath(import.meta.url)) : undefined
    if (!__dirname) {
      throw new Error('unable to determine __dirname')
    }

    app.use(express.static(path.join(__dirname, process.env.STUBIDP_SERVE_STATIC)))
  }

  const rl = options.rateLimit ?? { disabled: true }
  if (!rl.disabled) {
    app.use(
      rateLimit({
        windowMs: rl.windowMs ?? 15 * 60 * 1000,
        limit: rl.max ?? 100,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        skip: (req) => req.path === discoveryPath || req.path === jwksPath,
      }),
    )
  }

  if (options.trustProxy) {
    app.enable('trust proxy')
    oidc.proxy = true
  }

  if (options.httpsRedirect) {
    app.use((req, res, next) => {
      if (req.secure) {
        next()
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        res.redirect(`https://${req.get('host')}${req.originalUrl}`)
      } else {
        res.status(400).json({
          error: 'invalid_request',
          error_description: 'do yourself a favor and only use https',
        })
      }
    })
  }

  const interactionPath = (options.interactionPath ?? '/interaction').replace(/\/$/, '')

  app.get('/', cacheControl({ maxAge: 86400 }), (_req, res) => {
    res.type('html').send(homePage(oidc.issuer, { telemetry }))
  })
  app.use(
    interactionPath,
    cacheControl(),
    createInteractionRouter(oidc, {
      skipPrompt: options.skipPrompt,
      defaultUser: options.defaultUser,
      interactionPath,
      telemetry,
    }),
  )
  const credentialConfigurations = resolveCredentialConfigurations(options)
  if (credentialConfigurations) {
    app.use(
      '/credential-offer',
      cacheControl(),
      createCredentialOfferRouter(oidc, {
        credentialConfigurations,
        clientId: options.clientId,
        defaultSub: options.defaultUser?.sub,
      }),
    )
  }
  app.use(
    '/',
    cacheControl({
      pathRules: {
        [discoveryPath]: { maxAge: 86400, staleWhileRevalidate: 3600 },
        [jwksPath]: { maxAge: 3600, staleWhileRevalidate: 900 },
      },
    }),
    oidc.callback(),
  )

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: ExposedError, req: Request, res: Response, _next: NextFunction) => {
    const status = err.statusCode ?? err.status ?? 500
    const exposed = Boolean(err.expose) && status >= 400 && status < 500
    const error = exposed ? (err.error ?? 'invalid_request') : 'server_error'
    const description = exposed ? (err.error_description ?? err.message) : 'oops! something went wrong'
    const fields = withRequestId({
      err,
      path: req.path,
      method: req.method,
      status: exposed ? status : 500,
      error,
      errorDescription: description,
    })

    if (status >= 500 || !exposed) {
      log.error(fields, 'unhandled request error')
    } else {
      log.warn(fields, 'request error')
    }

    const span = trace.getActiveSpan()
    span?.recordException(err)
    span?.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
    span?.setAttribute('error.type', error)

    if (res.headersSent) {
      res.end()
      return
    }

    res.status(exposed ? status : 500)
    if (req.accepts(['json', 'html']) === 'html') {
      res.type('html').send(
        errorPage({
          status: exposed ? status : 500,
          error,
          description: exposed ? description : undefined,
          requestId: res.getHeader('x-request-id')?.toString(),
          telemetry,
        }),
      )
      return
    }
    res.json({ error, error_description: description })
  })

  return app
}
