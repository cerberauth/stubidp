import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import { CIMD_CLIENT_NAMES } from './cimd-clients.js'

const parser = yargs(hideBin(process.argv))
  .options({
    'client-id': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLIENT_ID',
      description: 'Client ID (auto-generated if omitted) [env: STUBIDP_CLIENT_ID]',
    },
    'client-secret': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLIENT_SECRET',
      description: 'Client Secret (auto-generated if omitted) [env: STUBIDP_CLIENT_SECRET]',
    },
    'redirect-uri': { type: 'string', demandOption: false, description: 'Redirect URI [env: STUBIDP_REDIRECT_URI]' },
    'jwks-file': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_JWKS_FILE',
      description: 'Path to a JWKS JSON file (key pair auto-generated if omitted) [env: STUBIDP_JWKS_FILE]',
    },
    'rate-limit-window-ms': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_RATE_LIMIT_WINDOW_MS',
      description:
        'Rate limit time window in milliseconds (default: 900000 = 15 min) [env: STUBIDP_RATE_LIMIT_WINDOW_MS]',
    },
    'rate-limit-max': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_RATE_LIMIT_MAX',
      description: 'Max requests per window per IP (default: 100) [env: STUBIDP_RATE_LIMIT_MAX]',
    },
    'rate-limit-disabled': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_RATE_LIMIT_DISABLED',
      description: 'Disable rate limiting [env: STUBIDP_RATE_LIMIT_DISABLED]',
    },
    'skip-prompt': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_SKIP_PROMPT',
      description:
        'Skip login/consent UI and auto-approve every interaction (for E2E/automation) [env: STUBIDP_SKIP_PROMPT]',
    },
    'default-user': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_DEFAULT_USER',
      description:
        'JSON object of OIDC claims for the stub user returned by every auth flow [env: STUBIDP_DEFAULT_USER]',
    },
    preset: {
      type: 'string',
      demandOption: false,
      choices: ['better-auth', 'next-auth'] as const,
      description: 'Preconfigure for a specific auth library (better-auth, next-auth)',
    },
    'enable-registration': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_REGISTRATION',
      description:
        'Enable dynamic client registration (RFC 7591) and management (RFC 7592) [env: STUBIDP_ENABLE_REGISTRATION]',
    },
    'registration-initial-access-token': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_REGISTRATION_INITIAL_ACCESS_TOKEN',
      description:
        'Bearer token required to register new clients via POST /register (omit for open registration) [env: STUBIDP_REGISTRATION_INITIAL_ACCESS_TOKEN]',
    },
    'trust-proxy': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_TRUST_PROXY',
      description:
        'Trust reverse proxy headers (X-Forwarded-*). Enable when running behind a proxy [env: STUBIDP_TRUST_PROXY]',
    },
    'https-redirect': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_HTTPS_REDIRECT',
      description:
        'Redirect HTTP requests to HTTPS and set CSP upgrade-insecure-requests [env: STUBIDP_HTTPS_REDIRECT]',
    },
    'security-headers': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_SECURITY_HEADERS',
      description:
        'Enable security headers (CSP, HSTS, etc.) via helmet. Enable when deployed [env: STUBIDP_SECURITY_HEADERS]',
    },
    'public-client': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_PUBLIC_CLIENT',
      description:
        'Configure as public client (no client_secret, token_endpoint_auth_method=none). For SPAs and native apps [env: STUBIDP_PUBLIC_CLIENT]',
    },
    'post-logout-redirect-uri': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_POST_LOGOUT_REDIRECT_URI',
      description: 'Allowed post-logout redirect URI [env: STUBIDP_POST_LOGOUT_REDIRECT_URI]',
    },
    'backchannel-logout-uri': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_BACKCHANNEL_LOGOUT_URI',
      description:
        'OIDC Back-Channel Logout URI of the static client, notified with a logout token when the session ends [env: STUBIDP_BACKCHANNEL_LOGOUT_URI]',
    },
    scopes: {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_SCOPES',
      description:
        'Comma-separated list of supported OIDC scopes (default: openid,offline_access,email,profile,phone,address) [env: STUBIDP_SCOPES]',
    },
    claims: {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLAIMS',
      description:
        'JSON object mapping scope names to claim arrays. Overrides auto-derived claims (e.g. \'{"openid":["sub"],"email":["email"]}\') [env: STUBIDP_CLAIMS]',
    },
    'access-token-format': {
      type: 'string',
      demandOption: false,
      choices: ['opaque', 'jwt'] as const,
      env: 'STUBIDP_ACCESS_TOKEN_FORMAT',
      description:
        'Access token format: opaque (default) or jwt. JWT access tokens include identity claims (sub, email, etc.) [env: STUBIDP_ACCESS_TOKEN_FORMAT]',
    },
    'access-token-ttl': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_ACCESS_TOKEN_TTL',
      description:
        'Access token lifetime in seconds, including client credentials tokens (default: 3600) [env: STUBIDP_ACCESS_TOKEN_TTL]',
    },
    'id-token-ttl': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_ID_TOKEN_TTL',
      description: 'ID token lifetime in seconds (default: 3600) [env: STUBIDP_ID_TOKEN_TTL]',
    },
    'refresh-token-ttl': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_REFRESH_TOKEN_TTL',
      description: 'Refresh token lifetime in seconds (default: 1209600 = 14 days) [env: STUBIDP_REFRESH_TOKEN_TTL]',
    },
    'session-ttl': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_SESSION_TTL',
      description: 'Login session lifetime in seconds (default: 1209600 = 14 days) [env: STUBIDP_SESSION_TTL]',
    },
    'interaction-path': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_INTERACTION_PATH',
      description:
        'Base path for the login/consent interaction UI (default: /interaction) [env: STUBIDP_INTERACTION_PATH]',
    },
    'disable-telemetry': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_DISABLE_TELEMETRY',
      description:
        'Disable CLI usage analytics and the Plausible telemetry script on the HTML pages (also disabled by DO_NOT_TRACK=1) [env: STUBIDP_DISABLE_TELEMETRY]',
    },
    'id-token-includes-userinfo-claims': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ID_TOKEN_INCLUDES_USERINFO_CLAIMS',
      description:
        'Include email/profile/etc. claims directly in the ID token instead of requiring a separate UserInfo call (default: false, spec-compliant) [env: STUBIDP_ID_TOKEN_INCLUDES_USERINFO_CLAIMS]',
    },
    'enable-cimd': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_CIMD',
      description:
        'Enable OAuth Client ID Metadata Document support (draft-03) — client_id is a URL pointing to a JSON metadata document [env: STUBIDP_ENABLE_CIMD]',
    },
    'cimd-trusted-origins': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CIMD_TRUSTED_ORIGINS',
      description:
        'Comma-separated list of trusted origins for client_id metadata documents — a value ending in "/" matches as a URL prefix, otherwise it must match the client_id exactly (default: https://cimd.cerberauth.com/t/) [env: STUBIDP_CIMD_TRUSTED_ORIGINS]',
    },
    'cimd-clients': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CIMD_CLIENTS',
      description: `Comma-separated well-known clients to trust the metadata documents of: ${CIMD_CLIENT_NAMES.join(', ')}. Enables CIMD [env: STUBIDP_CIMD_CLIENTS]`,
    },
    'enable-jwt-introspection': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_JWT_INTROSPECTION',
      description:
        'Enable JWT Response for OAuth Token Introspection (RFC 9701) — /token/introspection returns a signed JWT instead of plain JSON for clients configured with introspection_signed_response_alg [env: STUBIDP_ENABLE_JWT_INTROSPECTION]',
    },
    'introspection-signed-response-alg': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_INTROSPECTION_SIGNED_RESPONSE_ALG',
      description:
        'Signing algorithm used for JWT introspection responses on the static client (e.g. RS256). Requires --enable-jwt-introspection [env: STUBIDP_INTROSPECTION_SIGNED_RESPONSE_ALG]',
    },
    'enable-jwt-userinfo': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_JWT_USERINFO',
      description:
        'Enable JWT UserInfo responses (OIDC Core 5.3.2) — /me returns a signed JWT instead of plain JSON for clients configured with userinfo_signed_response_alg [env: STUBIDP_ENABLE_JWT_USERINFO]',
    },
    'userinfo-signed-response-alg': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_USERINFO_SIGNED_RESPONSE_ALG',
      description:
        'Signing algorithm used for JWT UserInfo responses on the static client (e.g. RS256). Requires --enable-jwt-userinfo [env: STUBIDP_USERINFO_SIGNED_RESPONSE_ALG]',
    },
    'rar-types': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_RAR_TYPES',
      description:
        'Comma-separated authorization details types accepted for Rich Authorization Requests (RFC 9396), e.g. payment_initiation,account_information. Setting it enables RAR [env: STUBIDP_RAR_TYPES]',
    },
    'enable-jarm': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_JARM',
      description:
        'Enable JWT Secured Authorization Response Mode (JARM) — accepts response_mode=jwt, query.jwt, fragment.jwt and form_post.jwt on /auth [env: STUBIDP_ENABLE_JARM]',
    },
    'enable-web-message': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_WEB_MESSAGE',
      description:
        'Enable OAuth 2.0 Web Message Response Mode — accepts response_mode=web_message on /auth [env: STUBIDP_ENABLE_WEB_MESSAGE]',
    },
    'enable-rp-metadata-choices': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_RP_METADATA_CHOICES',
      description:
        'Enable OIDC Relying Party Metadata Choices 1.0 — registering clients can list several acceptable values (*_supported) per metadata [env: STUBIDP_ENABLE_RP_METADATA_CHOICES]',
    },
    'enable-mtls': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_MTLS',
      description:
        'Enable Mutual TLS client authentication and certificate-bound access tokens (RFC 8705); a proxy verifies the client certificate and forwards it in a header [env: STUBIDP_ENABLE_MTLS]',
    },
    'mtls-cert-header': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_MTLS_CERT_HEADER',
      description:
        'Header carrying the client certificate forwarded by the TLS-terminating proxy (default: x-ssl-client-cert). Requires --enable-mtls [env: STUBIDP_MTLS_CERT_HEADER]',
    },
    'mtls-bound-access-tokens': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_MTLS_BOUND_ACCESS_TOKENS',
      description:
        'Bind the access tokens of the static client to its client certificate (RFC 8705 section 3). Implies --enable-mtls [env: STUBIDP_MTLS_BOUND_ACCESS_TOKENS]',
    },
    'enable-ciba': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_CIBA',
      description:
        'Enable Client Initiated Backchannel Authentication (CIBA, poll mode) — the login_hint names the user and the request is approved automatically [env: STUBIDP_ENABLE_CIBA]',
    },
    'ciba-approval-delay': {
      type: 'number',
      demandOption: false,
      env: 'STUBIDP_CIBA_APPROVAL_DELAY',
      description:
        'Seconds the stub authentication device waits before approving a CIBA request (default: 0). Requires --enable-ciba [env: STUBIDP_CIBA_APPROVAL_DELAY]',
    },
    'enable-openid4vci': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_OPENID4VCI',
      description:
        'Enable OpenID for Verifiable Credential Issuance (OpenID4VCI): issue SD-JWT VC credentials of the user to wallets [env: STUBIDP_ENABLE_OPENID4VCI]',
    },
    'credential-configurations': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CREDENTIAL_CONFIGURATIONS',
      description:
        'JSON object of the credential configurations to offer by id, each a dc+sd-jwt configuration with a vct and the scope that requests it. Setting it enables OpenID4VCI [env: STUBIDP_CREDENTIAL_CONFIGURATIONS]',
    },
    'enable-attest-client-auth': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_ATTEST_CLIENT_AUTH',
      description:
        'Enable OAuth 2.0 Attestation-Based Client Authentication (attest_jwt_client_auth) and the /challenge endpoint [env: STUBIDP_ENABLE_ATTEST_CLIENT_AUTH]',
    },
    'attester-jwks': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_ATTESTER_JWKS',
      description:
        'JWKS JSON of the trusted attester that signs Client Attestations. Without it (or --attester-jwks-uri), any well-formed attestation is accepted. Implies --enable-attest-client-auth [env: STUBIDP_ATTESTER_JWKS]',
    },
    'attester-jwks-uri': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_ATTESTER_JWKS_URI',
      description:
        'JWKS URI of the trusted attester that signs Client Attestations. Implies --enable-attest-client-auth [env: STUBIDP_ATTESTER_JWKS_URI]',
    },
    'client-auth-method': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLIENT_AUTH_METHOD',
      choices: [
        'none',
        'client_secret_basic',
        'client_secret_post',
        'client_secret_jwt',
        'private_key_jwt',
        'tls_client_auth',
        'self_signed_tls_client_auth',
        'attest_jwt_client_auth',
        'attest_jwt_client_auth_dpop',
      ],
      description:
        'How the static client authenticates at the token endpoint (default: client_secret_basic, or none without a secret). The attest_jwt_* methods imply --enable-attest-client-auth [env: STUBIDP_CLIENT_AUTH_METHOD]',
    },
    'fapi-profile': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_FAPI_PROFILE',
      choices: ['2.0', '1.0-advanced'],
      description:
        'Enforce a Financial-grade API profile: 2.0 (FAPI 2.0 Security Profile) or 1.0-advanced (FAPI 1.0 Advanced). The static client then needs --client-jwks (private_key_jwt) [env: STUBIDP_FAPI_PROFILE]',
    },
    'dpop-nonce': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_DPOP_NONCE',
      description:
        'Require the server-provided nonce in the DPoP proofs of clients (RFC 9449 section 8) [env: STUBIDP_DPOP_NONCE]',
    },
    'enable-jwe': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_JWE',
      description:
        'Enable JWE encryption (RFC 7516) — ID Token, UserInfo and introspection responses are encrypted for clients with a registered encryption key. Implied by the --*-encrypted-response-alg options [env: STUBIDP_ENABLE_JWE]',
    },
    'id-token-encrypted-response-alg': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_ID_TOKEN_ENCRYPTED_RESPONSE_ALG',
      description:
        'Key management algorithm (e.g. RSA-OAEP, ECDH-ES) used to encrypt ID Tokens for the static client. Needs --client-jwks or --client-jwks-uri with an encryption key [env: STUBIDP_ID_TOKEN_ENCRYPTED_RESPONSE_ALG]',
    },
    'userinfo-encrypted-response-alg': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_USERINFO_ENCRYPTED_RESPONSE_ALG',
      description:
        'Key management algorithm used to encrypt UserInfo responses for the static client. Requires --enable-jwt-userinfo [env: STUBIDP_USERINFO_ENCRYPTED_RESPONSE_ALG]',
    },
    'introspection-encrypted-response-alg': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_INTROSPECTION_ENCRYPTED_RESPONSE_ALG',
      description:
        'Key management algorithm used to encrypt introspection responses for the static client. Requires --enable-jwt-introspection [env: STUBIDP_INTROSPECTION_ENCRYPTED_RESPONSE_ALG]',
    },
    'enable-jar': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_ENABLE_JAR',
      description:
        'Enable JWT-Secured Authorization Request (JAR, RFC 9101) — accepts the request parameter on /auth [env: STUBIDP_ENABLE_JAR]',
    },
    'request-object-signing-alg': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_REQUEST_OBJECT_SIGNING_ALG',
      description:
        'Signing algorithm used for Request Objects on the static client (e.g. RS256, HS256). Requires --enable-jar [env: STUBIDP_REQUEST_OBJECT_SIGNING_ALG]',
    },
    'require-signed-request-object': {
      type: 'boolean',
      demandOption: false,
      env: 'STUBIDP_REQUIRE_SIGNED_REQUEST_OBJECT',
      description:
        'Require authorization requests to use signed Request Objects (RFC 9101). Requires --enable-jar [env: STUBIDP_REQUIRE_SIGNED_REQUEST_OBJECT]',
    },
    'client-jwks': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLIENT_JWKS',
      description:
        'Inline JWKS JSON document for the static client public keys (e.g. to verify asymmetric JAR request objects) [env: STUBIDP_CLIENT_JWKS]',
    },
    'client-jwks-file': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLIENT_JWKS_FILE',
      description: 'Path to a JWKS JSON file for the static client public keys [env: STUBIDP_CLIENT_JWKS_FILE]',
    },
    'client-jwks-uri': {
      type: 'string',
      demandOption: false,
      env: 'STUBIDP_CLIENT_JWKS_URI',
      description: 'URL pointing to the JWKS document for the static client public keys [env: STUBIDP_CLIENT_JWKS_URI]',
    },
  })
  .env('STUBIDP')

export const argv = parser.parseSync()

/**
 * Every option stubidp defines (and yargs' built-in --help and --version). None
 * has a built-in default, so an option is in `argv` only when the user set it,
 * through a flag or a STUBIDP_* variable.
 */
export const optionNames: readonly string[] = Object.keys((parser as unknown as YargsWithOptions).getOptions().key)

/** yargs exposes the options it knows through getOptions(), which its typings leave out. */
interface YargsWithOptions {
  getOptions(): { key: Record<string, unknown> }
}
