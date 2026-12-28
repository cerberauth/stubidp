import {
  chainProviders,
  counter,
  createClient,
  EnvConsentProvider,
  ErrorCategory,
  OperationKind,
  Outcome,
  outcomeForHttpStatus,
  StaticProvider,
  StopReason,
  Tier,
  type Client,
  type Service,
} from '@getargvio/argvio'
import type { EventEmitter } from 'node:events'
import type { RequestHandler } from 'express'
import type { Provider } from 'oidc-provider'
import type { AppOptions } from './server.js'
import { isTelemetryEnabled } from './telemetry-settings.js'

// CLI usage analytics for the `stubidp` command, sent to CerberAuth's
// collector, which forwards it to Argvio (https://github.com/getargvio).
// Reports that the command ran, which flags were passed (names only, never
// values) and how it exited. Interactive runs report at the Basic tier, CI
// runs at Anonymous. Shares the --disable-telemetry/STUBIDP_DISABLE_TELEMETRY/
// DO_NOT_TRACK opt-out with the Plausible page tracker (see
// telemetry-settings.ts); ARGVIO_DISABLED=1 is honored by the SDK too.
//
// Not to be confused with src/telemetry.ts, which exports the server's own
// traces/metrics/logs to a collector of the user's choosing.

const ENDPOINT = 'https://telemetry.cerberauth.com'

// StubIdP's public_ingest-scoped Argvio API key, selecting the "stubidp"
// tenant its usage analytics land in. It only allows sending usage data, so
// it is safe to embed; the collector forwards it to Argvio as is.
const API_KEY = 'argv_live_pub_qzKbHVg0P8zcY93ATt29GCe5aZVienlk'

const COMMAND_PATH = 'stubidp'

const TIMEOUT_MS = 1000

let client: Client | undefined
let service: Service | undefined
let flags: string[] = []
let inFlight = 0

const IN_FLIGHT_GAUGE = 'stubidp.requests-in-flight'

const grants = counter('oidc.grants', { dims: ['grant_type', 'outcome'] })
const events = counter('oidc.events', { dims: ['event', 'outcome'] })

const GRANT_TYPES: Readonly<Record<string, string>> = {
  authorization_code: 'authorization_code',
  refresh_token: 'refresh_token',
  client_credentials: 'client_credentials',
  'urn:ietf:params:oauth:grant-type:device_code': 'device_code',
  'urn:openid:params:grant-type:ciba': 'ciba',
  'urn:ietf:params:oauth:grant-type:token-exchange': 'token_exchange',
}

/**
 * Returns the names of the long flags in `args`, without their values, e.g.
 * `['--preset', 'next-auth', '--client-id=abc']` gives `['preset', 'client-id']`.
 */
export function flagNames(args: readonly string[]): string[] {
  const names = new Set<string>()
  for (const arg of args) {
    if (arg === '--') {
      break
    }
    if (arg.startsWith('--') && arg.length > 2) {
      names.add(arg.slice(2).split('=', 1)[0])
    }
  }
  return [...names]
}

/**
 * Counts the options the user set, out of `names`, in the parsed `values`. Only
 * the number is meant to leave the process, never an option name or value.
 * yargs' built-in `help` and `version` are not configuration.
 */
export function countSetOptions(values: Readonly<Record<string, unknown>>, names: readonly string[]): number {
  return names.filter((name) => name !== 'help' && name !== 'version' && values[name] !== undefined).length
}

/**
 * Records the `stubidp` invocation. Safe to call when telemetry is disabled.
 *
 * `customizedCount` is how many options the user set. It is a callback so it
 * runs only when the user's consent tier allows it, and only the number is sent.
 */
export function startUsageAnalytics(
  version: string,
  disableTelemetry?: boolean,
  args: readonly string[] = process.argv.slice(2),
  customizedCount?: () => number,
  clientOptions: Partial<NonNullable<Parameters<typeof createClient>[3]>> = {},
): void {
  client = createClient(API_KEY, COMMAND_PATH, version, {
    endpoint: ENDPOINT,
    transport: 'http',
    disabled: !isTelemetryEnabled(disableTelemetry),
    consentProvider: chainProviders(new EnvConsentProvider(), new StaticProvider(Tier.Basic)),
    exportTimeoutMs: TIMEOUT_MS,
    shutdownTimeoutMs: TIMEOUT_MS,
    ...(customizedCount ? { configCustomizedCount: customizedCount } : {}),
    ...clientOptions,
  })
  flags = flagNames(args)
  client.recordSessionStart()
  client.recordCommandInvocation(COMMAND_PATH, flags)
  service = client.startService(COMMAND_PATH, {
    gauges: { [IN_FLIGHT_GAUGE]: { read: () => inFlight } },
  })
}

/**
 * Sends the settings the server runs with, as fixed values (`on`, `off`, a
 * backend or a preset name): never a URL, a path, an ID, a secret or a
 * number the user typed.
 */
export function reportServiceSettings(
  options: AppOptions,
  preset?: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  service?.reportSettings(serviceSettings(options, preset, env))
}

const onOff = (on: boolean | undefined): string => (on ? 'on' : 'off')

export function serviceSettings(
  options: AppOptions,
  preset?: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const dialect = env.STUBIDP_DATABASE_DIALECT
  return {
    storage: !dialect ? 'memory' : dialect === 'postgres' || dialect === 'sqlite' ? dialect : 'other',
    preset: preset === 'better-auth' || preset === 'next-auth' ? preset : preset ? 'other' : 'none',
    'access-token-format': options.accessTokenFormat === 'jwt' ? 'jwt' : 'opaque',
    registration: onOff(options.enableRegistration),
    'public-client': onOff(options.clientId !== undefined && options.clientSecret === undefined),
    'skip-prompt': onOff(options.skipPrompt),
    'default-user': onOff(options.defaultUser !== undefined),
    'custom-interaction-path': onOff(
      options.interactionPath !== undefined && options.interactionPath !== '/interaction',
    ),
    'trust-proxy': onOff(options.trustProxy),
    'https-redirect': onOff(options.httpsRedirect),
    'security-headers': onOff(options.securityHeaders),
    'rate-limit': onOff(options.rateLimit !== undefined && !options.rateLimit.disabled),
    'backchannel-logout': onOff(options.backchannelLogoutUri !== undefined),
    cimd: onOff(options.enableCimd ?? (options.cimdClients?.length ?? 0) > 0),
    jar: onOff(options.enableJar),
    jarm: onOff(options.enableJarm),
    'attest-client-auth': onOff(
      options.enableAttestClientAuth || options.attesterJwks !== undefined || options.attesterJwksUri !== undefined,
    ),
    fapi: options.fapiProfile ?? 'off',
    'dpop-nonce': onOff(options.dpopNonce),
    jwe: onOff(options.enableJwe),
    'jwt-introspection': onOff(options.enableJwtIntrospection),
    'jwt-userinfo': onOff(options.enableJwtUserinfo),
    rar: onOff((options.rarTypes?.length ?? 0) > 0),
  }
}

const INTERACTION_ACTIONS = new Set(['auto', 'login', 'confirm', 'abort'])

const EXACT_ROUTES: Readonly<Record<string, string>> = {
  '/': '/',
  '/healthz': '/healthz',
  '/readyz': '/readyz',
  '/.well-known/openid-configuration': '/.well-known/openid-configuration',
  '/jwks': '/jwks',
  '/auth': '/auth',
  '/token': '/token',
  '/me': '/me',
  '/reg': '/reg',
  '/request': '/request',
  '/backchannel': '/backchannel',
  '/challenge': '/challenge',
  '/device': '/device',
  '/device/auth': '/device/auth',
  '/session/end': '/session/end',
  '/token/introspection': '/token/introspection',
  '/token/revocation': '/token/revocation',
}

/**
 * The route template of a request path, from a fixed list: an interaction
 * UID, an authorization resume ID or a registered client's ID never reach
 * the name. A path no route of the server has is `undefined`.
 */
export function routeTemplate(path: string, interactionPath = '/interaction'): string | undefined {
  const exact = EXACT_ROUTES[path]
  if (exact) {
    return exact
  }
  const interaction = interactionPath.replace(/\/$/, '')
  if (interaction && path.startsWith(`${interaction}/`)) {
    const [, action] = path.slice(interaction.length + 1).split('/')
    return action === undefined
      ? '/interaction/{uid}'
      : INTERACTION_ACTIONS.has(action)
        ? `/interaction/{uid}/${action}`
        : undefined
  }
  if (path.startsWith('/auth/')) return '/auth/{uid}'
  if (path.startsWith('/reg/')) return '/reg/{id}'
  if (path.startsWith('/session/end/')) return '/session/end/*'
  if (path.startsWith('/device/')) return '/device/*'
  return undefined
}

/**
 * Express middleware recording every request as an operation named after its
 * route template, and counting the requests in flight. Does nothing until
 * `startUsageAnalytics` has run, or when telemetry is disabled.
 */
export function usageRequests(interactionPath?: string): RequestHandler {
  return (req, res, next) => {
    const current = client
    if (!current || current.disabled) {
      next()
      return
    }
    const begun = performance.now()
    let done = false
    inFlight++
    const finish = (canceled: boolean): void => {
      if (done) return
      done = true
      inFlight--
      const route = routeTemplate(req.path, interactionPath)
      current.recordOperation(
        route ? `${req.method.toUpperCase()} ${route}` : 'unmatched',
        OperationKind.Http,
        canceled ? Outcome.Canceled : outcomeForHttpStatus(res.statusCode),
        performance.now() - begun,
      )
    }
    res.once('finish', () => finish(false))
    res.once('close', () => finish(res.writableFinished !== true))
    next()
  }
}

const PROVIDER_EVENTS: readonly (readonly [string, string, string])[] = [
  ['authorization.success', 'authorization', 'success'],
  ['authorization.error', 'authorization', 'error'],
  ['end_session.success', 'end_session', 'success'],
  ['end_session.error', 'end_session', 'error'],
  ['registration_create.success', 'registration', 'success'],
  ['revocation.error', 'revocation', 'error'],
  ['introspection.error', 'introspection', 'error'],
  ['userinfo.error', 'userinfo', 'error'],
  ['server_error', 'server', 'error'],
]

function grantTypeOf(ctx: unknown): string {
  const grantType = (ctx as { oidc?: { params?: { grant_type?: unknown } } } | undefined)?.oidc?.params?.grant_type
  return (typeof grantType === 'string' && GRANT_TYPES[grantType]) || 'other'
}

/** Counts the token grants and the OIDC outcomes the provider reports, by fixed kinds. */
export function usageProvider(provider: Provider): void {
  const emitter = provider as unknown as EventEmitter
  emitter.on('grant.success', (ctx) => grants.add(1, { grant_type: grantTypeOf(ctx), outcome: 'success' }))
  emitter.on('grant.error', (ctx) => grants.add(1, { grant_type: grantTypeOf(ctx), outcome: 'error' }))
  for (const [name, event, outcome] of PROVIDER_EVENTS) {
    emitter.on(name, () => events.add(1, { event, outcome }))
  }
}

/**
 * Records how the process is exiting and flushes, never throwing. Pass an
 * error category when exiting on an error.
 */
export async function stopUsageAnalytics(error?: ErrorCategory): Promise<void> {
  if (!client) {
    return
  }
  const current = client
  const run = service
  client = undefined
  service = undefined
  if (error) {
    current.recordError(COMMAND_PATH, error)
  }
  await run?.stop(error ? StopReason.Error : StopReason.Shutdown, error ? 1 : 0)
  try {
    await current.shutdown(TIMEOUT_MS)
  } catch {
    // best-effort: the collector may be unreachable, nothing more to do here
  }
}

export { ErrorCategory }
