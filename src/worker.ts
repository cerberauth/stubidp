import { env } from 'cloudflare:workers'
import { httpServerHandler } from 'cloudflare:node'
import express, { type Express } from 'express'
import { drizzle } from 'drizzle-orm/d1'

import { configCacheKey, resolveConfig, type ConfigEnv } from './config.js'
import { purgeExpired } from './adapter.js'
import { createApp } from './server.js'

export interface Env {
  DB: D1Database
  // Cloudflare Rate Limiting binding (see `ratelimits` in wrangler.json), optional so the worker runs without it
  RATE_LIMITER?: RateLimit
  STUBIDP_RATE_LIMIT_DISABLED?: string
  STUBIDP_CLIENT_ID: string
  STUBIDP_CLIENT_SECRET: string
  STUBIDP_REDIRECT_URI: string
  STUBIDP_POST_LOGOUT_REDIRECT_URI?: string
  STUBIDP_BACKCHANNEL_LOGOUT_URI?: string
  STUBIDP_ISSUER?: string
  STUBIDP_JWKS?: string
  STUBIDP_HTTPS_REDIRECT?: string
  STUBIDP_ENABLE_REGISTRATION?: string
  STUBIDP_REGISTRATION_INITIAL_ACCESS_TOKEN?: string
  STUBIDP_SKIP_PROMPT?: string
  STUBIDP_SCOPES?: string
  STUBIDP_CLAIMS?: string
  STUBIDP_ACCESS_TOKEN_FORMAT?: string
  STUBIDP_ID_TOKEN_INCLUDES_USERINFO_CLAIMS?: string
  STUBIDP_ACCESS_TOKEN_TTL?: string
  STUBIDP_ID_TOKEN_TTL?: string
  STUBIDP_REFRESH_TOKEN_TTL?: string
  STUBIDP_SESSION_TTL?: string
  STUBIDP_DISABLE_TELEMETRY?: string
  STUBIDP_INTERACTION_PATH?: string
  STUBIDP_ENABLE_CIMD?: string
  STUBIDP_CIMD_TRUSTED_ORIGINS?: string
  STUBIDP_CIMD_CLIENTS?: string
  STUBIDP_ENABLE_JWT_INTROSPECTION?: string
  STUBIDP_ENABLE_JWT_USERINFO?: string
  STUBIDP_USERINFO_SIGNED_RESPONSE_ALG?: string
  STUBIDP_INTROSPECTION_SIGNED_RESPONSE_ALG?: string
  STUBIDP_ENABLE_JAR?: string
  STUBIDP_ENABLE_JARM?: string
  STUBIDP_ENABLE_WEB_MESSAGE?: string
  STUBIDP_ENABLE_RP_METADATA_CHOICES?: string
  STUBIDP_ENABLE_MTLS?: string
  STUBIDP_MTLS_CERT_HEADER?: string
  STUBIDP_MTLS_BOUND_ACCESS_TOKENS?: string
  STUBIDP_ENABLE_CIBA?: string
  STUBIDP_CIBA_APPROVAL_DELAY?: string
  STUBIDP_ENABLE_OPENID4VCI?: string
  STUBIDP_CREDENTIAL_CONFIGURATIONS?: string
  STUBIDP_ENABLE_ATTEST_CLIENT_AUTH?: string
  STUBIDP_ATTESTER_JWKS?: string
  STUBIDP_ATTESTER_JWKS_URI?: string
  STUBIDP_CLIENT_AUTH_METHOD?: string
  STUBIDP_FAPI_PROFILE?: string
  STUBIDP_DPOP_NONCE?: string
  STUBIDP_ENABLE_JWE?: string
  STUBIDP_ID_TOKEN_ENCRYPTED_RESPONSE_ALG?: string
  STUBIDP_USERINFO_ENCRYPTED_RESPONSE_ALG?: string
  STUBIDP_INTROSPECTION_ENCRYPTED_RESPONSE_ALG?: string
  STUBIDP_REQUEST_OBJECT_SIGNING_ALG?: string
  STUBIDP_REQUIRE_SIGNED_REQUEST_OBJECT?: string
  STUBIDP_CLIENT_JWKS?: string
  STUBIDP_CLIENT_JWKS_URI?: string
  STUBIDP_RAR_TYPES?: string
}

// Cached Express app per isolate, rebuilt whenever any STUBIDP_* binding changes
let cachedEntry: { key: string; app: Express } | null = null

async function ensureApp(currentEnv: Env): Promise<Express> {
  const key = configCacheKey(currentEnv as unknown as ConfigEnv)
  if (cachedEntry?.key === key) {
    return cachedEntry.app
  }

  // Worker bindings are not process.env, so they are resolved explicitly
  const app = await createApp({
    ...resolveConfig(currentEnv as unknown as ConfigEnv),
    db: drizzle(currentEnv.DB),
    securityHeaders: true,
    rateLimit: { disabled: true },
  })

  cachedEntry = { key, app }
  return app
}

const app = express()

// Paths that must stay reachable for relying parties and probes, mirrors the skip list of the Node rate limiter
const RATE_LIMIT_SKIPPED_PATHS = new Set(['/.well-known/openid-configuration', '/jwks', '/healthz', '/readyz'])

app.use(async (req, res, next) => {
  try {
    const { RATE_LIMITER, STUBIDP_RATE_LIMIT_DISABLED } = env as unknown as Env
    if (!RATE_LIMITER || STUBIDP_RATE_LIMIT_DISABLED === 'true' || RATE_LIMIT_SKIPPED_PATHS.has(req.path)) {
      next()
      return
    }

    // The limiter counts per key and per Cloudflare location, key on the client IP
    const key = req.get('cf-connecting-ip') ?? req.ip ?? 'unknown'
    const { success } = await RATE_LIMITER.limit({ key })
    if (success) {
      next()
      return
    }

    res.status(429).set('Retry-After', '60').json({
      error: 'too_many_requests',
      error_description: 'rate limit exceeded, retry later',
    })
  } catch (err) {
    next(err)
  }
})

app.use(async (req, res, next) => {
  try {
    const currentEnv = env as unknown as Env
    const handler = await ensureApp(currentEnv)
    handler(req, res, next)
  } catch (err) {
    next(err)
  }
})

const port = 8484
app.listen(port)

export default {
  ...httpServerHandler({ port }),
  // Cron trigger (see wrangler.json): drop expired sessions, codes and tokens from D1
  async scheduled(_controller, currentEnv, ctx) {
    ctx.waitUntil(purgeExpired(drizzle(currentEnv.DB)))
  },
} satisfies ExportedHandler<Env>
