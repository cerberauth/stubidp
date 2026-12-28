import { trace, SpanStatusCode } from '@opentelemetry/api'
import { generateKeyPair, exportJWK } from 'jose'
import { ATTEST_CLIENT_AUTH_METHODS, attestClientAuthConfiguration, attestationSecrets } from './attestation.js'
import {
  assertFapiSigningAlg,
  fapiClientAuthMethods,
  fapiEnabledJWA,
  oidcProviderProfile,
  type FapiProfile,
} from './fapi.js'
import { resolveCimdClients } from './cimd-clients.js'
import { isEmail, isPhone } from './hint.js'
import { DEFAULT_MTLS_CERT_HEADER, certificateSubjectMatches, parseClientCertificate } from './mtls.js'
import {
  PRE_AUTHORIZED_CODE_GRANT_TYPE,
  credentialScopes,
  isOpenid4vciEnabled,
  openid4vciConfiguration,
  resolveCredentialConfigurations,
  type CredentialConfigurations,
} from './openid4vci.js'
import { isTelemetryEnabled } from './telemetry-settings.js'
import { logoutPage, logoutSuccessPage } from './views/index.js'
import {
  Provider,
  Configuration,
  ClientMetadata,
  SigningAlgorithmWithNone,
  AsymmetricSigningAlgorithm,
  ExternalSigningKey,
  errors,
} from 'oidc-provider'
import type { DatabaseInstance } from './db/db.js'
import { CIBA_GRANT_TYPE, cibaConfiguration } from './ciba.js'
import logger, { withRequestId } from './logger.js'

export interface DefaultUser {
  sub?: string
  name?: string
  given_name?: string
  family_name?: string
  middle_name?: string
  nickname?: string
  preferred_username?: string
  profile?: string
  picture?: string
  website?: string
  email?: string
  email_verified?: boolean
  gender?: string
  birthdate?: string
  zoneinfo?: string
  locale?: string
  phone_number?: string
  phone_number_verified?: boolean
  address?: Record<string, string>
  updated_at?: number
  [key: string]: unknown
}

export type ClientAuthMethod = NonNullable<ClientMetadata['token_endpoint_auth_method']>

export type EncryptionAlg = NonNullable<ClientMetadata['id_token_encrypted_response_alg']>

export interface ProviderOptions {
  enableRegistration?: boolean
  initialAccessToken?: boolean | string
  clientId?: string
  clientSecret?: string
  redirectUri?: string
  postLogoutRedirectUri?: string
  /** Back-Channel Logout endpoint of the static client, notified with a logout token when the session ends. */
  backchannelLogoutUri?: string
  grantTypes?: string[]
  db?: DatabaseInstance
  issuer?: string
  /** Signing keys. Entries can be `ExternalSigningKey` instances (KMS, HSM…), which turns external signing on. */
  jwks?: Configuration['jwks']
  scopes?: string[]
  claims?: Configuration['claims']
  defaultUser?: DefaultUser
  skipPrompt?: boolean
  accessTokenFormat?: 'opaque' | 'jwt'
  idTokenIncludesUserInfoClaims?: boolean
  interactionPath?: string
  enableCimd?: boolean
  cimdTrustedOrigins?: string[]
  /** Names of well-known clients whose metadata documents are trusted. Enables CIMD. See src/cimd-clients.ts. */
  cimdClients?: string[]
  enableJwtIntrospection?: boolean
  introspectionSignedResponseAlg?: SigningAlgorithmWithNone
  enableJwtUserinfo?: boolean
  userinfoSignedResponseAlg?: SigningAlgorithmWithNone
  enableJar?: boolean
  /** JWT Secured Authorization Response Mode (JARM): accept the `jwt`, `query.jwt`, `fragment.jwt` and `form_post.jwt` response modes. */
  enableJarm?: boolean
  /** OAuth 2.0 Web Message Response Mode (draft-sakimura-oauth-wmrm-01): accept the `web_message` response mode. */
  enableWebMessage?: boolean
  /** Relying Party Metadata Choices 1.0: let registering clients list several acceptable values (`*_supported`) per metadata. */
  enableRpMetadataChoices?: boolean
  /**
   * Mutual TLS client authentication and certificate-bound access tokens (RFC 8705). StubIdP does not terminate
   * TLS: a proxy in front verifies the client certificate and forwards it in `mtlsCertHeader`.
   */
  enableMtls?: boolean
  /** Header carrying the client certificate forwarded by the TLS-terminating proxy. Defaults to `x-ssl-client-cert`. */
  mtlsCertHeader?: string
  /** Bind the access tokens of the static client to its client certificate. Implies `enableMtls`. */
  mtlsBoundAccessTokens?: boolean
  /**
   * Client Initiated Backchannel Authentication (OIDC CIBA, poll mode). `login_hint` names the user and the
   * authentication device approves the request on its own. Adds the CIBA grant type to the static client.
   */
  enableCiba?: boolean
  /** Seconds the stub authentication device waits before approving a CIBA request. Defaults to `0` (immediately). */
  cibaApprovalDelay?: number
  /**
   * OpenID for Verifiable Credential Issuance (OpenID4VCI): StubIdP issues SD-JWT VC credentials of the user to
   * wallets, through the authorization code or the pre-authorized code flow. Implied by `credentialConfigurations`.
   */
  enableOpenid4vci?: boolean
  /** Credential configurations the issuer offers by id, each with the `scope` that requests it. */
  credentialConfigurations?: CredentialConfigurations
  /**
   * OAuth 2.0 Attestation-Based Client Authentication: clients authenticate with an `OAuth-Client-Attestation`
   * JWT and its proof of possession (`attest_jwt_client_auth`, `attest_jwt_client_auth_dpop`), and can fetch
   * challenges from the challenge endpoint. Implied by `attesterJwks`, `attesterJwksUri` and the attest
   * `clientAuthMethod`s.
   */
  enableAttestClientAuth?: boolean
  /** Keys of the trusted attester. Without them, any well-formed attestation is accepted. */
  attesterJwks?: Configuration['jwks']
  /** JWKS URI of the trusted attester, as an alternative to `attesterJwks`. */
  attesterJwksUri?: string
  /** How the static client authenticates at the token endpoint. Defaults to `client_secret_basic`, or `none` without a secret. */
  clientAuthMethod?: ClientAuthMethod
  /**
   * Financial-grade API profile. `2.0` (FAPI 2.0 Security Profile) requires pushed authorization requests, PKCE,
   * sender-constrained (DPoP or mutual TLS) access tokens and `private_key_jwt` or mutual TLS client authentication.
   * `1.0-advanced` (FAPI 1.0 Advanced) requires signed request objects, JARM or `s_hash`, mutual TLS bound
   * access tokens and the same client authentication. Both limit signatures to PS256, ES256 and EdDSA.
   */
  fapiProfile?: FapiProfile
  /** Require the server-provided nonce in the DPoP proofs of clients. */
  dpopNonce?: boolean
  /** Allow encrypted (JWE) ID Token, UserInfo and introspection responses for clients that register a key. */
  enableJwe?: boolean
  idTokenEncryptedResponseAlg?: EncryptionAlg
  userinfoEncryptedResponseAlg?: EncryptionAlg
  introspectionEncryptedResponseAlg?: EncryptionAlg
  requestObjectSigningAlg?: SigningAlgorithmWithNone
  requireSignedRequestObject?: boolean
  clientJwks?: Configuration['jwks']
  clientJwksUri?: string
  /** Authorization details types accepted for Rich Authorization Requests (RFC 9396). Enables RAR when non-empty. */
  rarTypes?: string[]
  accessTokenTtl?: number
  idTokenTtl?: number
  refreshTokenTtl?: number
  sessionTtl?: number
  /** Don't load the Plausible tracker on the HTML pages. See src/telemetry-settings.ts. */
  disableTelemetry?: boolean
}

const DEFAULT_CIMD_TRUSTED_ORIGINS = ['https://cimd.cerberauth.com/t/']

// seconds, same as oidc-provider's own defaults
const DEFAULT_ACCESS_TOKEN_TTL = 60 * 60
const DEFAULT_ID_TOKEN_TTL = 60 * 60
const DEFAULT_REFRESH_TOKEN_TTL = 14 * 24 * 60 * 60
const DEFAULT_SESSION_TTL = 14 * 24 * 60 * 60

function resolveTtl(name: string, option: number | undefined, fallback: number) {
  const value = option ?? fallback
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer number of seconds, got: ${option}`)
  }
  return value
}

const DEFAULT_ALG_BY_CURVE: Record<string, AsymmetricSigningAlgorithm> = {
  'P-256': 'ES256',
  'P-384': 'ES384',
  'P-521': 'ES512',
  Ed25519: 'Ed25519',
}

/** The algorithm of the first signing key in the JWKS, inferred from its type when it has no `alg`. */
function signingAlgFor(jwks: NonNullable<Configuration['jwks']>): AsymmetricSigningAlgorithm {
  const key = jwks.keys.find((k) => k.use === undefined || k.use === 'sig')
  if (key?.alg) return key.alg as AsymmetricSigningAlgorithm
  if (key && 'crv' in key && typeof key.crv === 'string' && DEFAULT_ALG_BY_CURVE[key.crv]) {
    return DEFAULT_ALG_BY_CURVE[key.crv]
  }
  return 'RS256'
}

function identityClaimsFor(sub: string, defaultUser?: DefaultUser) {
  return {
    ...defaultUser,
    sub,
    ...(defaultUser?.email === undefined && isEmail(sub) ? { email: sub } : {}),
    ...(defaultUser?.phone_number === undefined && isPhone(sub) ? { phone_number: sub } : {}),
  }
}

export async function createProvider(options: ProviderOptions): Promise<Provider> {
  const issuer = options.issuer ?? 'http://localhost:8484'
  const telemetry = isTelemetryEnabled(options.disableTelemetry)

  let jwks = options.jwks
  if (!jwks) {
    // RS256 is not one of the signing algorithms of the FAPI profiles
    const alg = options.fapiProfile ? 'ES256' : 'RS256'
    const { privateKey } = await generateKeyPair(alg, { extractable: true })
    const privateJwk = await exportJWK(privateKey)
    jwks = { keys: [{ ...privateJwk, use: 'sig', alg }] }
  }

  // keys held by an external signer (KMS, HSM…) need the oidc-provider feature that accepts them
  const enableExternalSigning = jwks.keys.some((key) => key instanceof ExternalSigningKey)
  const enableCiba = options.enableCiba ?? false
  const cibaApprovalDelay = options.cibaApprovalDelay ?? 0
  if (!Number.isInteger(cibaApprovalDelay) || cibaApprovalDelay < 0) {
    throw new Error(`STUBIDP_CIBA_APPROVAL_DELAY must be a non-negative integer number of seconds`)
  }
  const enableOpenid4vci = isOpenid4vciEnabled(options)
  const { attesterJwks, attesterJwksUri, clientAuthMethod } = options
  const enableAttestClientAuth =
    options.enableAttestClientAuth ??
    (!!attesterJwks ||
      !!attesterJwksUri ||
      (clientAuthMethod !== undefined && (ATTEST_CLIENT_AUTH_METHODS as readonly string[]).includes(clientAuthMethod)))
  if (clientAuthMethod?.startsWith('attest_') && !enableAttestClientAuth) {
    throw new Error(`STUBIDP_CLIENT_AUTH_METHOD ${clientAuthMethod} requires STUBIDP_ENABLE_ATTEST_CLIENT_AUTH`)
  }
  const fapiProfile = options.fapiProfile
  if (fapiProfile && enableAttestClientAuth) {
    throw new Error('STUBIDP_FAPI_PROFILE cannot be combined with attestation-based client authentication')
  }
  const grantTypes = options.grantTypes ?? [
    'authorization_code',
    'refresh_token',
    // FAPI is about the authorization code flow: no device flow or shared secret grants for the static client
    ...(fapiProfile ? [] : ['client_credentials', 'urn:ietf:params:oauth:grant-type:device_code']),
    // CIBA clients authenticate, so a public static client cannot use it
    ...(enableCiba && options.clientSecret ? [CIBA_GRANT_TYPE] : []),
    ...(enableOpenid4vci ? [PRE_AUTHORIZED_CODE_GRANT_TYPE] : []),
  ]

  const {
    introspectionSignedResponseAlg,
    userinfoSignedResponseAlg,
    requestObjectSigningAlg,
    clientJwks,
    clientJwksUri,
  } = options
  // FAPI 1.0 Advanced asks for signed request objects, and for JARM or an `s_hash` in the ID token
  const requireSignedRequestObject = options.requireSignedRequestObject ?? fapiProfile === '1.0-advanced'
  const enableJarm = options.enableJarm ?? fapiProfile === '1.0-advanced'
  const enableWebMessage = options.enableWebMessage ?? false
  const enableRpMetadataChoices = options.enableRpMetadataChoices ?? false
  // FAPI 1.0 Advanced only knows mutual TLS to constrain the sender of access tokens
  const mtlsBoundAccessTokens = fapiProfile === '1.0-advanced' || (options.mtlsBoundAccessTokens ?? false)
  const enableMtls = fapiProfile === '1.0-advanced' || (options.enableMtls ?? mtlsBoundAccessTokens)
  const mtlsCertHeader = options.mtlsCertHeader ?? DEFAULT_MTLS_CERT_HEADER
  const { idTokenEncryptedResponseAlg, userinfoEncryptedResponseAlg, introspectionEncryptedResponseAlg } = options
  // choosing an encryption algorithm implies JWE
  const enableJwe =
    options.enableJwe ??
    (!!idTokenEncryptedResponseAlg || !!userinfoEncryptedResponseAlg || !!introspectionEncryptedResponseAlg)

  // setting a request object algorithm or requiring signed request objects implies JAR
  const enableJar = options.enableJar ?? (!!requestObjectSigningAlg || requireSignedRequestObject)

  const hasStaticClient = !!(options.clientId && options.redirectUri)
  // a FAPI client cannot use a secret or no authentication: it needs keys, or a certificate
  const staticAuthMethod: ClientAuthMethod | undefined =
    clientAuthMethod ?? (fapiProfile && (clientJwks || clientJwksUri) ? 'private_key_jwt' : undefined)
  if (fapiProfile && hasStaticClient) {
    if (!staticAuthMethod) {
      throw new Error(
        'STUBIDP_FAPI_PROFILE needs keys for the static client (STUBIDP_CLIENT_JWKS or STUBIDP_CLIENT_JWKS_URI) to ' +
          'authenticate with private_key_jwt: a client secret or no authentication is not allowed. ' +
          'Use STUBIDP_ENABLE_REGISTRATION to register FAPI clients instead.',
      )
    }
    if (!fapiClientAuthMethods(enableMtls).includes(staticAuthMethod)) {
      throw new Error(
        `STUBIDP_CLIENT_AUTH_METHOD ${staticAuthMethod} is not allowed by the FAPI profile, use ${fapiClientAuthMethods(enableMtls).join(' or ')}`,
      )
    }
  }

  const staticClient = hasStaticClient
    ? [
        {
          client_id: options.clientId!,
          ...(options.clientSecret && (!staticAuthMethod || staticAuthMethod.startsWith('client_secret_'))
            ? { client_secret: options.clientSecret }
            : {}),
          ...(staticAuthMethod
            ? { token_endpoint_auth_method: staticAuthMethod }
            : options.clientSecret
              ? {}
              : { token_endpoint_auth_method: 'none' as const }),
          redirect_uris: [options.redirectUri!],
          ...(options.postLogoutRedirectUri ? { post_logout_redirect_uris: [options.postLogoutRedirectUri] } : {}),
          ...(options.backchannelLogoutUri
            ? { backchannel_logout_uri: options.backchannelLogoutUri, backchannel_logout_session_required: true }
            : {}),
          response_types: ['code'] as ['code'],
          ...(mtlsBoundAccessTokens ? { tls_client_certificate_bound_access_tokens: true } : {}),
          ...(fapiProfile === '2.0' && !mtlsBoundAccessTokens ? { dpop_bound_access_tokens: true } : {}),
          ...(enableCiba && grantTypes.includes(CIBA_GRANT_TYPE)
            ? { backchannel_token_delivery_mode: 'poll' as const }
            : {}),
          grant_types: grantTypes,
          ...(introspectionSignedResponseAlg
            ? { introspection_signed_response_alg: introspectionSignedResponseAlg }
            : {}),
          ...(userinfoSignedResponseAlg ? { userinfo_signed_response_alg: userinfoSignedResponseAlg } : {}),
          ...(idTokenEncryptedResponseAlg ? { id_token_encrypted_response_alg: idTokenEncryptedResponseAlg } : {}),
          ...(userinfoEncryptedResponseAlg ? { userinfo_encrypted_response_alg: userinfoEncryptedResponseAlg } : {}),
          ...(introspectionEncryptedResponseAlg
            ? { introspection_encrypted_response_alg: introspectionEncryptedResponseAlg }
            : {}),
          ...(requestObjectSigningAlg ? { request_object_signing_alg: requestObjectSigningAlg } : {}),
          ...(requireSignedRequestObject ? { require_signed_request_object: true } : {}),
          ...(clientJwks ? { jwks: clientJwks } : {}),
          ...(clientJwksUri ? { jwks_uri: clientJwksUri } : {}),
        },
      ]
    : []

  const accessTokenFormat = options.accessTokenFormat ?? 'opaque'
  const signingAlg = signingAlgFor(jwks)
  if (fapiProfile) assertFapiSigningAlg(signingAlg)

  const idTokenIncludesUserInfoClaims = options.idTokenIncludesUserInfoClaims ?? false

  const interactionPath = (options.interactionPath ?? '/interaction').replace(/\/$/, '')

  const rarTypes = options.rarTypes ?? []

  const enableJwtIntrospection = options.enableJwtIntrospection ?? false
  const enableJwtUserinfo = options.enableJwtUserinfo ?? false
  const cimdClients = resolveCimdClients(options.cimdClients ?? [])
  const enableCimd = options.enableCimd ?? cimdClients.length > 0
  // naming clients trusts those only, not the default origin on top of them
  const cimdTrustedOrigins = [
    ...(options.cimdTrustedOrigins ?? (cimdClients.length > 0 ? [] : DEFAULT_CIMD_TRUSTED_ORIGINS)),
    ...cimdClients.map((client) => client.clientId),
  ]
  const nativeLoopbackClientIds = new Set(
    cimdClients.filter((client) => client.nativeLoopback).map((client) => client.clientId),
  )

  const accessTokenTtl = resolveTtl('STUBIDP_ACCESS_TOKEN_TTL', options.accessTokenTtl, DEFAULT_ACCESS_TOKEN_TTL)
  const idTokenTtl = resolveTtl('STUBIDP_ID_TOKEN_TTL', options.idTokenTtl, DEFAULT_ID_TOKEN_TTL)
  const refreshTokenTtl = resolveTtl('STUBIDP_REFRESH_TOKEN_TTL', options.refreshTokenTtl, DEFAULT_REFRESH_TOKEN_TTL)
  const sessionTtl = resolveTtl('STUBIDP_SESSION_TTL', options.sessionTtl, DEFAULT_SESSION_TTL)

  const credentialConfigurations = resolveCredentialConfigurations(options)
  const credentialScopeList = credentialConfigurations ? credentialScopes(credentialConfigurations) : []
  // the scopes that request the credentials are scopes of the server too
  const resolvedScopes = [
    ...new Set([
      ...(options.scopes ?? ['openid', 'offline_access', 'email', 'profile', 'phone', 'address']),
      ...credentialScopeList,
    ]),
  ]

  const allDefaultClaims: Configuration['claims'] = {
    openid: ['sub'],
    email: ['email', 'email_verified'],
    profile: [
      'name',
      'given_name',
      'family_name',
      'middle_name',
      'nickname',
      'preferred_username',
      'profile',
      'picture',
      'website',
      'gender',
      'birthdate',
      'zoneinfo',
      'locale',
      'updated_at',
    ],
    phone: ['phone_number', 'phone_number_verified'],
    address: ['address'],
  }

  const resolvedClaims: Configuration['claims'] =
    options.claims ??
    (Object.fromEntries(
      Object.entries(allDefaultClaims).filter(([scope]) => resolvedScopes.includes(scope)),
    ) as Configuration['claims'])

  // oidc-provider refuses outgoing requests to special-use addresses (localhost, private networks) to prevent
  // SSRF. The static client's back-channel logout URI comes from the operator, so it is trusted to point at a
  // local app; URIs of dynamically registered clients keep the protection.
  const trustedBackchannelLogoutUri = options.backchannelLogoutUri && new URL(options.backchannelLogoutUri).href
  const trustedFetch: Configuration['fetch'] = (url, init) =>
    globalThis.fetch(
      url,
      // `dispatcher` is the undici option oidc-provider sets; dropping it falls back to the default agent
      String(url) === trustedBackchannelLogoutUri ? ({ ...init, dispatcher: undefined } as RequestInit) : init,
    )

  const configuration: Configuration = {
    // oidc-provider only accepts the mutual TLS and attestation methods when they are listed next to its defaults
    ...(fapiProfile
      ? { clientAuthMethods: fapiClientAuthMethods(enableMtls) }
      : enableMtls || enableAttestClientAuth
        ? {
            clientAuthMethods: [
              'none',
              'client_secret_basic',
              'client_secret_jwt',
              'client_secret_post',
              'private_key_jwt',
              ...(enableMtls ? ['tls_client_auth', 'self_signed_tls_client_auth'] : []),
              ...(enableAttestClientAuth ? ATTEST_CLIENT_AUTH_METHODS : []),
            ] as NonNullable<Configuration['clientAuthMethods']>,
          }
        : {}),
    fetch: trustedFetch,
    scopes: resolvedScopes,
    claims: resolvedClaims,
    clients: staticClient,
    jwks,
    clientDefaults: {
      grant_types: ['authorization_code'],
      id_token_signed_response_alg: signingAlg,
      response_types: ['code'],
      token_endpoint_auth_method: fapiProfile ? 'private_key_jwt' : 'client_secret_basic',
      // access tokens must be sender-constrained: by DPoP unless mutual TLS is the way to, where the client picks
      ...(fapiProfile === '2.0' && !enableMtls ? { dpop_bound_access_tokens: true } : {}),
      ...(fapiProfile === '1.0-advanced' ? { tls_client_certificate_bound_access_tokens: true } : {}),
      ...(rarTypes.length > 0 ? { authorization_details_types: rarTypes } : {}),
      ...(enableJarm ? { authorization_signed_response_alg: signingAlg } : {}),
    },
    ...(fapiProfile
      ? {
          // FAPI is the authorization code flow, 1.0 Advanced also allowing the hybrid `code id_token` one
          responseTypes: fapiProfile === '2.0' ? ['code' as const] : ['code id_token' as const, 'code' as const],
          enabledJWA: fapiEnabledJWA(),
          extraClientMetadata: {
            // listed so that the sender constraint is checked on every client, registered or not
            properties: ['dpop_bound_access_tokens'],
            validator(_ctx: unknown, _key: string, _value: unknown, metadata: Record<string, unknown>) {
              const bound =
                fapiProfile === '1.0-advanced'
                  ? metadata.tls_client_certificate_bound_access_tokens
                  : metadata.dpop_bound_access_tokens || metadata.tls_client_certificate_bound_access_tokens
              if (!bound) {
                throw new errors.InvalidClientMetadata(
                  fapiProfile === '1.0-advanced'
                    ? 'the FAPI profile requires tls_client_certificate_bound_access_tokens'
                    : 'the FAPI profile requires dpop_bound_access_tokens or tls_client_certificate_bound_access_tokens',
                )
              }
            },
          },
        }
      : {}),
    // opt-in: keep requested claims in the ID token instead of splitting them
    // off to the UserInfo endpoint, so clients get email/profile without a /me call
    conformIdTokenClaims: !idTokenIncludesUserInfoClaims,
    features: {
      devInteractions: { enabled: false },
      claimsParameter: { enabled: true },
      backchannelLogout: { enabled: true },
      rpInitiatedLogout: {
        enabled: true,
        async logoutSource(ctx, form) {
          const clientId = ctx.oidc.client?.clientId
          if (options.skipPrompt) {
            const { session, provider } = ctx.oidc
            if (!session) {
              ctx.body = logoutPage({ clientId, form, telemetry })
              return
            }

            const { accountId } = session
            if (accountId) {
              await Promise.all(
                Object.keys(session.authorizations ?? {}).map(async (cid) => {
                  const client = await provider.Client.find(cid)
                  const backchannel = (client as unknown as Record<string, unknown>)?.backchannelLogout
                  const sid = session.sidFor(cid)
                  if (client?.backchannelLogoutUri && typeof backchannel === 'function' && sid) {
                    await (backchannel as (accountId: string, sid: string) => Promise<void>)
                      .call(client, accountId, sid)
                      .then(() => provider.emit('backchannel.success', ctx, client, accountId, sid))
                      .catch((err: unknown) => provider.emit('backchannel.error', ctx, err, client, accountId, sid))
                  }
                }),
              )
            }

            const postLogoutRedirectUri = session.state?.postLogoutRedirectUri as string | undefined
            const stateParam = session.state?.state as string | undefined
            await session.destroy()

            let target: string
            if (postLogoutRedirectUri) {
              const url = new URL(postLogoutRedirectUri)
              if (stateParam) url.searchParams.set('state', stateParam)
              target = url.href
            } else {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              target = (ctx.oidc as any).urlFor('end_session_success')
            }
            ctx.redirect(target)
            return
          }
          ctx.body = logoutPage({ clientId, form, telemetry })
        },
        async postLogoutSuccessSource(ctx) {
          const clientId = ctx.oidc.client?.clientId
          ctx.body = logoutSuccessPage({ clientId, telemetry })
        },
      },
      registration: options.enableRegistration
        ? {
            enabled: true,
            initialAccessToken: options.initialAccessToken ?? false,
          }
        : { enabled: false },
      registrationManagement: options.enableRegistration
        ? {
            enabled: true,
            rotateRegistrationAccessToken: false,
          }
        : { enabled: false },
      // RAR requires resource indicators, so the resource defaults to the issuer for opaque tokens too
      resourceIndicators:
        accessTokenFormat === 'jwt' || rarTypes.length > 0 || credentialConfigurations
          ? {
              enabled: true,
              defaultResource: (ctx) => {
                // an access token for a credential is only good at the credential endpoint, which is its audience
                const requested = String(ctx.oidc?.params?.scope ?? '').split(' ')
                if (credentialScopeList.some((scope) => requested.includes(scope))) return ctx.oidc.urlFor('credential')
                return accessTokenFormat === 'jwt' || rarTypes.length > 0 ? issuer : undefined
              },
              useGrantedResource: () => true,
              getResourceServerInfo: async (_ctx, resourceIndicator) => ({
                scope: resolvedScopes.join(' '),
                audience: resourceIndicator,
                ...(accessTokenFormat === 'jwt'
                  ? { accessTokenFormat: 'jwt' as const, jwt: { sign: { alg: signingAlg } } }
                  : {}),
              }),
            }
          : { enabled: false },
      deviceFlow: {
        enabled: !fapiProfile,
      },
      fapi: fapiProfile ? { enabled: true, profile: oidcProviderProfile(fapiProfile) } : { enabled: false },
      pushedAuthorizationRequests: {
        enabled: true,
        // FAPI 2.0 only takes authorization requests that were pushed
        requirePushedAuthorizationRequests: fapiProfile === '2.0',
      },
      clientCredentials: {
        enabled: true,
      },
      revocation: {
        enabled: true,
      },
      introspection: {
        enabled: true,
      },
      jwtIntrospection: {
        enabled: enableJwtIntrospection,
      },
      encryption: { enabled: enableJwe },
      jwtUserinfo: {
        enabled: enableJwtUserinfo,
      },
      jwtResponseModes: { enabled: enableJarm },
      webMessageResponseMode: enableWebMessage ? { enabled: true, ack: 'individual-draft-01' } : { enabled: false },
      rpMetadataChoices: { enabled: enableRpMetadataChoices },
      externalSigningSupport: enableExternalSigning ? { enabled: true, ack: 'experimental-01' } : { enabled: false },
      mTLS: enableMtls
        ? {
            enabled: true,
            tlsClientAuth: true,
            selfSignedTlsClientAuth: true,
            certificateBoundAccessTokens: true,
            getCertificate: (ctx) => parseClientCertificate(ctx.get(mtlsCertHeader)),
            // the proxy in front of StubIdP is the one verifying the certificate chain
            certificateAuthorized: () => true,
            certificateSubjectMatches: (ctx, property, expected) => {
              const cert = parseClientCertificate(ctx.get(mtlsCertHeader))
              return cert !== undefined && certificateSubjectMatches(cert, property, expected)
            },
          }
        : { enabled: false },
      ciba: enableCiba ? cibaConfiguration(() => provider, cibaApprovalDelay) : { enabled: false },
      requestObjects: {
        enabled: enableJar,
        requireSignedRequestObject,
      },
      richAuthorizationRequests: {
        enabled: rarTypes.length > 0,
        // a stub accepts any well-formed detail of the configured types
        types: Object.fromEntries(rarTypes.map((type) => [type, { validate() {} }])),
        authorizationDetailsForGrantSource: (ctx) => ctx.oidc.grant?.rar,
        authorizationDetailsForAccessToken: (_ctx, _token, source) => source?.rar,
        authorizationDetailsForIntrospection: (_ctx, token) => token.rar,
      },
      clientIdMetadataDocument: enableCimd
        ? {
            enabled: true,
            ack: 'draft-03',
            async allowFetch(_ctx, clientId) {
              return cimdTrustedOrigins.some((origin) =>
                origin.endsWith('/') ? clientId.startsWith(origin) : clientId === origin,
              )
            },
            async allowClient(_ctx, client) {
              // the port of a loopback redirect URI is only ignored for native clients
              if (nativeLoopbackClientIds.has(client.clientId)) Object.assign(client, { applicationType: 'native' })
              return true
            },
          }
        : { enabled: false },
    },
    ttl: {
      AccessToken: accessTokenTtl,
      ClientCredentials: accessTokenTtl,
      IdToken: idTokenTtl,
      RefreshToken: refreshTokenTtl,
      Session: sessionTtl,
      PreAuthorizedCode: 10 * 60,
      Grant: Math.max(sessionTtl, refreshTokenTtl),
      Interaction: 60 * 60,
    },
    interactions: {
      url: async (_ctx, interaction) => `${interactionPath}/${interaction.uid}`,
    },
    findAccount: async (_ctx, sub) => ({
      accountId: sub,
      claims: async () => identityClaimsFor(sub, options.defaultUser),
    }),
    async extraTokenClaims(_ctx, token) {
      if (token.kind !== 'AccessToken' || !token.accountId) {
        return undefined
      }
      return identityClaimsFor(token.accountId, options.defaultUser)
    },
    clientBasedCORS(_ctx, origin, client) {
      if (!origin) {
        return true
      }

      const origins = client.redirectUris
        ?.map((uri) => {
          try {
            return new URL(uri).origin
          } catch {
            return null
          }
        })
        .filter(Boolean) as string[] | undefined
      if (!origins?.length) {
        return true
      }

      return origins.includes(origin)
    },
  }

  // assigned apart because the typings tie the attestation feature to a DPoP nonce secret. Attestation challenges
  // and DPoP nonces go through the same challenge endpoint, so DPoP needs one too.
  if (enableAttestClientAuth) {
    Object.assign(configuration.features!, {
      attestClientAuth: attestClientAuthConfiguration(jwks, { attesterJwks, attesterJwksUri }),
    })
  }
  if (enableAttestClientAuth || options.dpopNonce) {
    Object.assign(configuration.features!, {
      dPoP: {
        enabled: true,
        nonceSecret: attestationSecrets(jwks).nonceSecret,
        ...(options.dpopNonce ? { requireNonce: () => true } : {}),
      },
    })
  }

  if (credentialConfigurations) {
    // assigned apart because the typings only accept the feature as a whole, with the helpers it needs
    Object.assign(configuration.features!, {
      openid4vci: openid4vciConfiguration(credentialConfigurations, jwks, signingAlg),
    })
  }

  if (options.db) {
    const { DrizzleAdapter } = await import('./adapter.js')
    const db = options.db
    configuration.adapter = (name: string) => new DrizzleAdapter(db, name)
  } else if (process.env.STUBIDP_DATABASE_DIALECT) {
    const { DrizzleAdapter } = await import('./adapter.js')
    const { db } = await import('./db/db.js')
    configuration.adapter = (name: string) => new DrizzleAdapter(db, name)
  } else {
    const { MemoryAdapter } = await import('./memory-adapter.js')
    configuration.adapter = (name: string) => new MemoryAdapter(name)
  }

  const provider = new Provider(issuer, configuration)

  provider.on('server_error', (ctx, err) => {
    logger.error(withRequestId({ err, path: ctx.path, method: ctx.method }), 'oidc-provider server error')

    const span = trace.getActiveSpan()
    span?.recordException(err)
    span?.setStatus({ code: SpanStatusCode.ERROR, message: err.message })
  })

  return provider
}
