# StubIdP

A mock OpenID Connect server for developers.

Stop waiting for identity providers. Start building.

---

## Why StubIdP?

Building apps with OAuth 2.0 / OpenID Connect authentication can be a frustrating process. StubIdP is a lightweight, fully-compliant OpenID Connect provider that runs locally or in your CI pipeline so you can stay focused on building your application.

## Quick Start

**Single client (local dev):**

```bash
npx @cerberauth/stubidp --redirect-uri http://localhost:8080/callback
```

`--client-id` and `--client-secret` are optional — a human-readable ID (e.g. `brave-falcon-3a9f12`) and a secure secret are generated and printed in the startup table when omitted.

**Central test IdP with dynamic client registration (RFC 7591/7592):**

```bash
npx @cerberauth/stubidp --enable-registration
```

Any service can register its own client via `POST /reg` without restarting the server.

Your OIDC provider is now live at `http://localhost:8484`

## Integration Examples

### better-auth

```bash
npx @cerberauth/stubidp --preset better-auth
```

```ts
import { betterAuth } from 'better-auth'

export const auth = betterAuth({
  socialProviders: {
    genericOAuth: {
      clientId: '<printed client ID>',
      clientSecret: '<printed client secret>',
      discoveryUrl: 'http://localhost:8484/.well-known/openid-configuration',
    },
  },
})
```

### next-auth

```bash
npx @cerberauth/stubidp --preset next-auth
```

Auth.js v5:

```ts
import NextAuth from 'next-auth'

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    {
      type: 'oidc',
      issuer: 'http://localhost:8484',
      clientId: '<printed client ID>',
      clientSecret: '<printed client secret>',
    },
  ],
})
```

## Configuration

### Environment Variables

All CLI flags can be set via environment variables instead:

| Variable                                    | Default                           | Description                                                                                                          |
| ------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `STUBIDP_CLIENT_ID`                         | auto-generated                    | OAuth 2.0 client ID (equivalent to `--client-id`)                                                                    |
| `STUBIDP_CLIENT_SECRET`                     | auto-generated                    | OAuth 2.0 client secret (equivalent to `--client-secret`)                                                            |
| `STUBIDP_PUBLIC_CLIENT`                     | `false`                           | Configure as public client (no `client_secret`, `token_endpoint_auth_method=none`). For SPAs and native apps         |
| `STUBIDP_REDIRECT_URI`                      | -                                 | Redirect URI (equivalent to `--redirect-uri`)                                                                        |
| `STUBIDP_JWKS_FILE`                         | -                                 | Path to JWKS JSON file (equivalent to `--jwks-file`). Generate one with `stubidp-jwks`                               |
| `STUBIDP_JWKS`                              | -                                 | Inline JWKS JSON (private keys), an alternative to `--jwks-file`. Generate with `stubidp-jwks`                       |
| `STUBIDP_ISSUER`                            | `http://localhost:{STUBIDP_PORT}` | Issuer URL embedded in tokens                                                                                        |
| `STUBIDP_PORT`                              | `8484`                            | HTTP server port                                                                                                     |
| `STUBIDP_LOG_LEVEL`                         | `info`                            | Logging verbosity                                                                                                    |
| `STUBIDP_DATABASE_DIALECT`                  | -                                 | Database type: `postgresql` or `sqlite`                                                                              |
| `STUBIDP_DATABASE_URL`                      | -                                 | Connection string or file path                                                                                       |
| `STUBIDP_SKIP_PROMPT`                       | `false`                           | Set to `true` to skip login/consent UI and auto-approve every interaction                                            |
| `STUBIDP_DEFAULT_USER`                      | —                                 | JSON object of OIDC claims returned for every authenticated user                                                     |
| `STUBIDP_RATE_LIMIT_WINDOW_MS`              | `900000`                          | Rate limit time window in milliseconds (15 min)                                                                      |
| `STUBIDP_RATE_LIMIT_MAX`                    | `100`                             | Max requests per IP per window (equivalent to `--rate-limit-max`)                                                    |
| `STUBIDP_RATE_LIMIT_DISABLED`               | `false`                           | Set to `true` to disable rate limiting (equivalent to `--rate-limit-disabled`)                                       |
| `STUBIDP_ENABLE_REGISTRATION`               | `false`                           | Enable dynamic client registration RFC 7591/7592 (`POST /reg`, `GET/PUT/DELETE /reg/:id`)                            |
| `STUBIDP_REGISTRATION_INITIAL_ACCESS_TOKEN` | —                                 | Bearer token required to call `POST /reg` (open registration when omitted)                                           |
| `STUBIDP_TRUST_PROXY`                       | `false`                           | Trust reverse proxy headers (`X-Forwarded-*`). Enable when running behind a proxy                                    |
| `STUBIDP_HTTPS_REDIRECT`                    | `false`                           | Redirect HTTP requests to HTTPS and set CSP `upgrade-insecure-requests`                                              |
| `STUBIDP_SECURITY_HEADERS`                  | `false`                           | Enable security headers (CSP, HSTS, etc.) via helmet. Enable when deployed, not for local dev                        |
| `STUBIDP_POST_LOGOUT_REDIRECT_URI`          | —                                 | Allowed post-logout redirect URI returned to the RP after logout (equivalent to `--post-logout-redirect-uri`)        |
| `STUBIDP_BACKCHANNEL_LOGOUT_URI`            | —                                 | Back-Channel Logout URI of the static client (equivalent to `--backchannel-logout-uri`)                              |
| `STUBIDP_ACCESS_TOKEN_FORMAT`               | `opaque`                          | Access token format: `opaque` or `jwt`. JWT access tokens carry identity claims (`sub`, `email`, etc.)               |
| `STUBIDP_ACCESS_TOKEN_TTL`                  | `3600`                            | Access token lifetime in seconds (also applies to client credentials tokens). Useful to test expiry/refresh handling |
| `STUBIDP_ID_TOKEN_TTL`                      | `3600`                            | ID token lifetime in seconds. Useful to test expiry/refresh handling                                                 |
| `STUBIDP_REFRESH_TOKEN_TTL`                 | `1209600`                         | Refresh token lifetime in seconds (14 days). Useful to test expiry/refresh handling                                  |
| `STUBIDP_SESSION_TTL`                       | `1209600`                         | Login session lifetime in seconds (14 days). Useful to test expiry/refresh handling                                  |
| `STUBIDP_ID_TOKEN_INCLUDES_USERINFO_CLAIMS` | `false`                           | Include email/profile/etc. claims directly in the ID token instead of requiring a `/me` call                         |
| `STUBIDP_INTERACTION_PATH`                  | `/interaction`                    | Base path for the login/consent UI (equivalent to `--interaction-path`)                                              |
| `STUBIDP_DISABLE_TELEMETRY`                 | `false`                           | Set to `true` to disable telemetry (equivalent to `--disable-telemetry`)                                             |
| `STUBIDP_ENABLE_CIMD`                       | `false`                           | Enable OAuth Client ID Metadata Document support (draft-03)                                                          |
| `STUBIDP_CIMD_TRUSTED_ORIGINS`              | `https://cimd.cerberauth.com/t/`  | Comma-separated trusted origins (prefix if ending in `/`, else exact match) for `client_id` metadata documents       |
| `STUBIDP_CIMD_CLIENTS`                      | -                                 | Comma-separated well-known clients to trust, e.g. `claude,codex` (enables CIMD)                                      |
| `STUBIDP_ENABLE_JWT_INTROSPECTION`          | `false`                           | Enable JWT Response for OAuth Token Introspection (RFC 9701)                                                         |
| `STUBIDP_INTROSPECTION_SIGNED_RESPONSE_ALG` | -                                 | Signing algorithm (e.g. `RS256`) for JWT introspection responses on the static client                                |
| `STUBIDP_ENABLE_JWT_USERINFO`               | `false`                           | Enable JWT UserInfo responses (OIDC Core 5.3.2)                                                                      |
| `STUBIDP_USERINFO_SIGNED_RESPONSE_ALG`      | -                                 | Signing algorithm (e.g. `RS256`) for JWT UserInfo responses on the static client                                     |
| `STUBIDP_ENABLE_JAR`                        | `false`                           | Enable JWT-Secured Authorization Request (JAR, RFC 9101)                                                             |
| `STUBIDP_RAR_TYPES`                         | -                                 | Comma-separated authorization details types accepted for Rich Authorization Requests (RFC 9396)                      |
| `STUBIDP_ENABLE_JARM`                       | `false`                           | Enable JWT Secured Authorization Response Mode (JARM)                                                                |
| `STUBIDP_ENABLE_WEB_MESSAGE`                | `false`                           | Enable OAuth 2.0 Web Message Response Mode (`response_mode=web_message`)                                             |
| `STUBIDP_ENABLE_RP_METADATA_CHOICES`        | `false`                           | Enable OIDC Relying Party Metadata Choices 1.0 for registering clients                                               |
| `STUBIDP_ENABLE_MTLS`                       | `false`                           | Enable Mutual TLS client authentication and certificate-bound access tokens (RFC 8705)                               |
| `STUBIDP_MTLS_CERT_HEADER`                  | `x-ssl-client-cert`               | Header carrying the client certificate forwarded by the TLS-terminating proxy                                        |
| `STUBIDP_MTLS_BOUND_ACCESS_TOKENS`          | `false`                           | Bind the access tokens of the static client to its client certificate (implies `STUBIDP_ENABLE_MTLS`)                |
| `STUBIDP_ENABLE_CIBA`                       | `false`                           | Enable Client Initiated Backchannel Authentication (CIBA, poll mode)                                                 |
| `STUBIDP_CIBA_APPROVAL_DELAY`               | `0`                               | Seconds the stub authentication device waits before approving a CIBA request                                         |
| `STUBIDP_ENABLE_ATTEST_CLIENT_AUTH`         | `false`                           | Enable OAuth 2.0 Attestation-Based Client Authentication and the `/challenge` endpoint                               |
| `STUBIDP_ATTESTER_JWKS`                     | -                                 | JWKS JSON of the trusted attester; without it any well-formed attestation is accepted (implies the above)            |
| `STUBIDP_ATTESTER_JWKS_URI`                 | -                                 | JWKS URI of the trusted attester, as an alternative to `STUBIDP_ATTESTER_JWKS` (implies the above)                   |
| `STUBIDP_FAPI_PROFILE`                      | -                                 | Enforce a FAPI profile: `2.0` (FAPI 2.0 Security Profile) or `1.0-advanced` (FAPI 1.0 Advanced)                      |
| `STUBIDP_DPOP_NONCE`                        | `false`                           | Require the server-provided nonce in the DPoP proofs of clients                                                      |
| `STUBIDP_CLIENT_AUTH_METHOD`                | -                                 | How the static client authenticates, e.g. `attest_jwt_client_auth` (default `client_secret_basic`, or `none`)        |

| `STUBIDP_ENABLE_OPENID4VCI` | `false` | Enable OpenID4VCI (SD-JWT VC credential issuance) |
| `STUBIDP_CREDENTIAL_CONFIGURATIONS` | - | JSON object of credential configurations by id; enables OpenID4VCI |
| `STUBIDP_ENABLE_JWE` | `false` | Enable JWE encryption (RFC 7516) for ID Token, UserInfo and introspection responses |
| `STUBIDP_ID_TOKEN_ENCRYPTED_RESPONSE_ALG` | - | Algorithm (e.g. `RSA-OAEP`) used to encrypt ID Tokens for the static client |
| `STUBIDP_USERINFO_ENCRYPTED_RESPONSE_ALG` | - | Algorithm used to encrypt UserInfo responses for the static client |
| `STUBIDP_INTROSPECTION_ENCRYPTED_RESPONSE_ALG` | - | Algorithm used to encrypt introspection responses for the static client |
| `STUBIDP_REQUEST_OBJECT_SIGNING_ALG` | - | Signing algorithm (e.g. `RS256`, `HS256`) for Request Objects on the static client |
| `STUBIDP_REQUIRE_SIGNED_REQUEST_OBJECT` | `false` | Require authorization requests to use signed Request Objects |
| `STUBIDP_CLIENT_JWKS` | - | Inline JWKS JSON document for the static client public keys |
| `STUBIDP_CLIENT_JWKS_FILE` | - | Path to a JWKS JSON file for the static client public keys |
| `STUBIDP_CLIENT_JWKS_URI` | - | URL pointing to the JWKS document for the static client public keys |

### Telemetry

The `stubidp` command reports anonymous usage analytics (version, names of the flags passed but never their values, how many options were set, the settings it runs with as fixed values, its uptime and memory use, the OIDC routes it serves by template with their duration, how many token grants it handled by type and outcome, and your shell, terminal and Node.js version) to `telemetry.cerberauth.com`. The HTML pages (home, login, consent, sign-out) load a cookie-free [Plausible](https://plausible.io) script reporting page views and a few button clicks to `a.cerberauth.com`. Neither ever sends usernames, client IDs, scopes, secrets or tokens, and the page script does nothing on `localhost`. Disable it with `--disable-telemetry`, `STUBIDP_DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`. See [Telemetry](https://www.cerberauth.com/docs/stubidp/configuration/#telemetry) for details.

## Dynamic Client Registration

StubIdP supports [RFC 7591](https://www.rfc-editor.org/rfc/rfc7591) (Dynamic Client Registration) and [RFC 7592](https://www.rfc-editor.org/rfc/rfc7592) (Client Registration Management), making it suitable as a shared OIDC server for teams or multi-service test environments.

### Enable DCR

```bash
# Open registration — any caller can register a client
npx @cerberauth/stubidp --enable-registration

# Protected registration — callers must supply a bearer token
npx @cerberauth/stubidp --enable-registration --registration-initial-access-token mysecret
```

### Register a client

```bash
curl -X POST http://localhost:8484/reg \
  -H 'Content-Type: application/json' \
  -d '{
    "client_name": "my-service",
    "redirect_uris": ["http://localhost:3000/callback"],
    "grant_types": ["authorization_code", "refresh_token"],
    "response_types": ["code"]
  }'
```

The response includes `client_id`, `client_secret`, and a `registration_access_token` used for subsequent management calls.

### Manage a registered client

```bash
# Read
curl http://localhost:8484/reg/<client_id> \
  -H 'Authorization: Bearer <registration_access_token>'

# Update
curl -X PUT http://localhost:8484/reg/<client_id> \
  -H 'Authorization: Bearer <registration_access_token>' \
  -H 'Content-Type: application/json' \
  -d '{ "redirect_uris": ["http://localhost:3001/callback"], ... }'

# Delete
curl -X DELETE http://localhost:8484/reg/<client_id> \
  -H 'Authorization: Bearer <registration_access_token>'
```

## Client ID Metadata Documents (CIMD)

StubIdP supports the [OAuth Client ID Metadata Document](https://www.ietf.org/archive/id/draft-ietf-oauth-client-id-metadata-document-03.html)
draft — instead of pre-registering a client, the `client_id` sent in the authorization/token requests is itself an
HTTPS URL that resolves to a JSON document describing the client (`redirect_uris`, `client_name`, etc.), fetched by
StubIdP at request time.

### Enable CIMD

```bash
npx @cerberauth/stubidp --enable-cimd --redirect-uri http://localhost:3000/callback
```

By default only metadata documents served under `https://cimd.cerberauth.com/t/*` are accepted, so a request using
a `client_id` outside that prefix is rejected. Use [nacho](https://nacho.cerberauth.com) to publish a CIMD document
at that path.

### Trust well-known LLM and agent clients

Pass `--cimd-clients` (or `STUBIDP_CIMD_CLIENTS`) with the names of the clients that should be able to sign in. It
enables CIMD, so `--enable-cimd` is not needed:

```bash
npx @cerberauth/stubidp --cimd-clients claude,claude-code,codex
```

| Name          | Client                | `client_id`                                             |
| ------------- | --------------------- | ------------------------------------------------------- |
| `antigravity` | Google Antigravity    | `https://antigravity.google/oauth/client-metadata.json` |
| `chatgpt`     | ChatGPT               | `https://chatgpt.com/oauth/client.json`                 |
| `claude`      | Claude (web, desktop) | `https://claude.ai/oauth/mcp-oauth-client-metadata`     |
| `claude-code` | Claude Code           | `https://claude.ai/oauth/claude-code-client-metadata`   |
| `codex`       | OpenAI Codex          | `https://chatgpt.com/oauth/codex/client.json`           |
| `cursor`      | Cursor                | `https://cursor.com/oauth/mcp-client.json`              |
| `goose`       | goose                 | `https://goose-docs.ai/oauth/client-metadata.json`      |
| `vscode`      | Visual Studio Code    | `https://vscode.dev/oauth/client-metadata.json`         |
| `zed`         | Zed                   | `https://zed.dev/oauth/client-metadata.json`            |

All of them are enabled on `stubidp.cerberauth.com`. To ask for another client,
[open a request](https://github.com/cerberauth/stubidp/issues/new?template=cimd-client.yml).

StubIdP fetches each document from its publisher when the client signs in, so it needs outbound HTTPS access. Only the
listed clients are trusted: the default `https://cimd.cerberauth.com/t/` prefix is dropped unless you also list it in
`--cimd-trusted-origins`, whose entries are trusted in addition to the named clients.

`goose` and `zed` register loopback redirect URIs without a port and do not declare themselves native applications, so
StubIdP treats them as such to accept the port they listen on.

### Allow other document sources

Pass `--cimd-trusted-origins` (or `STUBIDP_CIMD_TRUSTED_ORIGINS`) with a comma-separated list of trusted origins to
accept `client_id` documents from elsewhere (e.g. your own metadata host). Each entry can be:

- a URL prefix, ending in `/`, matching any `client_id` under it (e.g. `https://example.com/oauth-clients/`)
- an exact `client_id` URL, matching only that one document (e.g. `https://example.com/clients/acme.json`)

```bash
npx @cerberauth/stubidp \
  --enable-cimd \
  --cimd-trusted-origins https://cimd.cerberauth.com/t/,https://example.com/oauth-clients/,https://example.com/clients/acme.json \
  --redirect-uri http://localhost:3000/callback
```

## JWT Token Introspection Responses

StubIdP supports [RFC 9701](https://www.rfc-editor.org/rfc/rfc9701) — instead of a plain JSON body, the
`/token/introspection` endpoint returns a signed JWT (`application/token-introspection+jwt`) for clients configured
with `introspection_signed_response_alg`.

### Enable JWT introspection

For the static client, pass `--introspection-signed-response-alg` along with `--enable-jwt-introspection`:

```bash
npx @cerberauth/stubidp \
  --enable-jwt-introspection \
  --introspection-signed-response-alg RS256 \
  --redirect-uri http://localhost:3000/callback
```

Dynamically registered clients (see [Dynamic Client Registration](#dynamic-client-registration)) can instead set
`introspection_signed_response_alg` themselves as part of their registration metadata.

Call the introspection endpoint with `Accept: application/token-introspection+jwt` to receive the signed response;
requests with `Accept: application/json` keep getting the plain JSON body.

## JWT UserInfo Responses

StubIdP supports [OIDC Core 5.3.2](https://openid.net/specs/openid-connect-core-1_0.html#UserInfoResponse) signed
UserInfo responses — instead of a plain JSON body, `/me` returns a signed JWT (`application/jwt`) for clients
configured with `userinfo_signed_response_alg`.

### Enable JWT UserInfo

For the static client, pass `--userinfo-signed-response-alg` along with `--enable-jwt-userinfo`:

```bash
npx @cerberauth/stubidp \
  --enable-jwt-userinfo \
  --userinfo-signed-response-alg RS256 \
  --redirect-uri http://localhost:3000/callback
```

Dynamically registered clients can instead set `userinfo_signed_response_alg` themselves as part of their registration
metadata. Clients without it keep getting the plain JSON body.

## Rich Authorization Requests (RAR)

StubIdP supports [RFC 9396](https://www.rfc-editor.org/rfc/rfc9396) — clients can send fine-grained `authorization_details` on `/auth`. Pass the accepted types with `--rar-types` to enable it:

```bash
npx @cerberauth/stubidp \
  --rar-types payment_initiation,account_information \
  --redirect-uri http://localhost:3000/callback
```

The details are shown on the consent page, stored in the grant, and returned as `authorization_details` from the token and introspection endpoints. Details of any other type are rejected with `invalid_authorization_details`. The resource defaults to the issuer when the request has no `resource` parameter.

## JWT Secured Authorization Response Mode (JARM)

StubIdP supports [JARM](https://openid.net/specs/oauth-v2-jarm.html) — the authorization response can be returned as a signed JWT. Pass `--enable-jarm` to accept the `jwt`, `query.jwt`, `fragment.jwt` and `form_post.jwt` response modes on `/auth`:

```bash
npx @cerberauth/stubidp \
  --enable-jarm \
  --redirect-uri http://localhost:3000/callback
```

The response parameters (`code`, `state`, `iss`, …) are then carried in a single signed `response` parameter. The JWT is signed with the server key unless a dynamically registered client sets `authorization_signed_response_alg`.

## OAuth Web Message Response Mode

StubIdP supports the [Web Message Response Mode](https://datatracker.ietf.org/doc/draft-sakimura-oauth-wmrm/) (draft 01, simple mode) — the authorization response is delivered to the opener window with `postMessage` instead of a redirect. Pass `--enable-web-message` to accept `response_mode=web_message` on `/auth`:

```bash
npx @cerberauth/stubidp \
  --enable-web-message \
  --redirect-uri http://localhost:3000
```

The response page posts `{ type: 'authorization_response', response }` to the window that opened it (or its parent), targeting the origin of the request's `redirect_uri`. Relay mode is not supported. When security headers are on, the `Cross-Origin-Opener-Policy` header is dropped so the popup keeps a reference to its opener.

## Relying Party Metadata Choices

StubIdP supports [OpenID Connect Relying Party Metadata Choices 1.0](https://openid.net/specs/openid-connect-rp-metadata-choices-1_0-final.html) — a client registering dynamically can list several acceptable values for a metadata instead of a single one. Pass `--enable-rp-metadata-choices` together with `--enable-registration`:

```bash
npx @cerberauth/stubidp \
  --enable-registration \
  --enable-rp-metadata-choices
```

A client then registers `id_token_signing_alg_values_supported: ["ES256", "RS256"]` instead of `id_token_signed_response_alg`, and StubIdP picks the first value it supports (`RS256` with the default key) — registration fails with `invalid_client_metadata` when none is supported. This works for the other `*_values_supported` and `*_methods_supported` metadata of the specification whose underlying feature is enabled (JWE, JAR, JARM, …).

## External Signing

When StubIdP is embedded as a library, the signing key does not have to live in the process. Put an `ExternalSigningKey` in `jwks.keys` instead of a private JWK and every token is signed through your own code — a KMS, an HSM or a remote signer. The public key is still published on the JWKS endpoint. External signing is switched on as soon as such a key is present.

```ts
import { createApp, ExternalSigningKey } from '@cerberauth/stubidp'

class KmsKey extends ExternalSigningKey {
  keyObject() {
    return publicKeyObject // the public key, as a node:crypto KeyObject
  }
  async sign(data: Uint8Array) {
    return await kms.sign(data) // signature of `data` for the algorithm of the key
  }
}

const key = new KmsKey()
key.alg = 'RS256'

const app = await createApp({ jwks: { keys: [key] } })
```

## Mutual TLS (RFC 8705)

StubIdP supports [OAuth 2.0 Mutual TLS](https://www.rfc-editor.org/rfc/rfc8705) — the `tls_client_auth` and `self_signed_tls_client_auth` client authentication methods, and access tokens bound to the client certificate (`cnf` → `x5t#S256`). StubIdP does not terminate TLS itself: put a reverse proxy in front that requests the client certificate and forwards it in a header (`x-ssl-client-cert` by default, `--mtls-cert-header` to change it). The proxy is the one verifying the certificate chain, and the header must not be settable by clients.

```bash
npx @cerberauth/stubidp \
  --enable-mtls \
  --enable-registration
```

With nginx, `proxy_set_header X-SSL-Client-Cert $ssl_client_escaped_cert;` is enough. URL-encoded PEM, PEM with folded newlines and base64 DER are all understood.

Clients register with `token_endpoint_auth_method` set to `tls_client_auth` (plus one of `tls_client_auth_subject_dn`, `tls_client_auth_san_dns`, `tls_client_auth_san_uri`, `tls_client_auth_san_ip` or `tls_client_auth_san_email`) or `self_signed_tls_client_auth` (with the certificate in the `x5c` of a `jwks` key), and with `tls_client_certificate_bound_access_tokens: true` to get bound access tokens. For the static client, `--mtls-bound-access-tokens` binds its access tokens to the certificate presented at the token endpoint.

## Client Initiated Backchannel Authentication (CIBA)

StubIdP supports [OpenID Connect CIBA](https://openid.net/specs/openid-client-initiated-backchannel-authentication-core-1_0.html) in poll mode — a client asks for the authentication of a user on `/backchannel`, then polls `/token` with the returned `auth_req_id` until the user has approved. Pass `--enable-ciba`:

```bash
npx @cerberauth/stubidp \
  --enable-ciba \
  --redirect-uri http://localhost:3000/callback
```

The `login_hint` (or `login_hint_token`) of the request is the user: there is no real authentication device, so StubIdP approves the request on its own and the next poll returns the tokens. To exercise the `authorization_pending` branch of your client, make the stub device wait with `--ciba-approval-delay 10` (seconds) — it runs on a timer, so it is meant for the Node.js server rather than the Worker.

```bash
curl -u "$CLIENT_ID:$CLIENT_SECRET" http://localhost:8484/backchannel \
  -d scope=openid -d login_hint=jane@example.com
curl -u "$CLIENT_ID:$CLIENT_SECRET" http://localhost:8484/token \
  -d grant_type=urn:openid:params:grant-type:ciba -d auth_req_id=<auth_req_id>
```

The static client gets the `urn:openid:params:grant-type:ciba` grant type (it must have a client secret) and the `poll` delivery mode; dynamically registered clients ask for both in their metadata. Ping and push modes are not supported.

## FAPI profiles

StubIdP can enforce a [Financial-grade API](https://openid.net/wg/fapi/) profile, to test FAPI clients without a bank or the conformance suite. Pass `--fapi-profile 2.0` for the [FAPI 2.0 Security Profile](https://openid.net/specs/fapi-security-profile-2_0-final.html), or `--fapi-profile 1.0-advanced` for [FAPI 1.0 Advanced](https://openid.net/specs/openid-financial-api-part-2-1_0-final.html):

```bash
npx @cerberauth/stubidp \
  --fapi-profile 2.0 \
  --client-jwks-file ./client-jwks.json \
  --redirect-uri http://localhost:3000/callback
```

Requests that do not follow the profile are rejected, whatever the client (the static one or one registered through `--enable-registration`):

|                         | `2.0`                                                                                | `1.0-advanced`                                                           |
| ----------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Authorization requests  | pushed (PAR) only                                                                    | signed request object (JAR) required, `nonce` or `state` required        |
| Authorization responses | `code`, with `iss`                                                                   | `code` with JARM (`response_mode=jwt`), or `code id_token` with `s_hash` |
| PKCE                    | `S256` required                                                                      | `S256` required on pushed requests                                       |
| Client authentication   | `private_key_jwt`, or mutual TLS with `--enable-mtls`                                | `private_key_jwt` or mutual TLS                                          |
| Access tokens           | DPoP-bound by default, or bound to a certificate (`--enable-mtls`)                   | bound to the client certificate (mutual TLS is on)                       |
| Signatures              | PS256, ES256 or EdDSA, and an ES256 key is generated when `--jwks-file` is not given | same                                                                     |

The device flow is off. Clients registering with a client secret, no authentication, bearer tokens or another algorithm get `invalid_client_metadata`; the ones that do not say get `private_key_jwt` and sender-constrained tokens. With `1.0-advanced`, JAR, JARM and mutual TLS are switched on, and a proxy has to forward the client certificate as described in [Mutual TLS](#mutual-tls-rfc-8705).

The static client cannot use a secret or `none`, so it authenticates with `private_key_jwt` and needs its keys: `--client-jwks`, `--client-jwks-file` or `--client-jwks-uri` (or `--client-auth-method self_signed_tls_client_auth`, with the certificate in the `x5c` of the keys). Its client secret is ignored. If your signing keys come from `--jwks-file`, they must use PS256, ES256 or EdDSA. Add `--dpop-nonce` to require the server-provided nonce in DPoP proofs (`DPoP-Nonce` header, `use_dpop_nonce` error), which FAPI 2.0 allows. It cannot be combined with attestation-based client authentication.

Not covered: FAPI 1.0 Message Signing, and the checks of the conformance suite that are about the client or about TLS (cipher suites, certificate chains).

## Attestation-Based Client Authentication

StubIdP supports [OAuth 2.0 Attestation-Based Client Authentication](https://datatracker.ietf.org/doc/draft-ietf-oauth-attestation-based-client-auth/) (draft-12), the way wallets of OpenID4VC and EUDI authenticate: the client sends an `OAuth-Client-Attestation` JWT signed by its attester, and an `OAuth-Client-Attestation-PoP` JWT signed with the key the attestation binds it to. Pass `--enable-attest-client-auth`, and `--client-auth-method attest_jwt_client_auth` to make the static client use it:

```bash
npx @cerberauth/stubidp \
  --enable-attest-client-auth \
  --client-auth-method attest_jwt_client_auth \
  --redirect-uri http://localhost:3000/callback
```

- **Trust**: by default StubIdP accepts any well-formed attestation whose signature checks out with the key it carries (`x5c` leaf certificate or `jwk` header), so a test wallet needs no real attester. To check attestations against a known attester, pass its keys with `--attester-jwks` (JSON) or `--attester-jwks-uri`: the signing key is then selected by `kid`, and attestations signed by anyone else are rejected.
- **Challenges**: the PoP must carry a `challenge` issued by StubIdP. Fetch one with `POST /challenge` (`attestation_challenge` in the body, `OAuth-Client-Attestation-Challenge` in the headers), or read it off the `use_attestation_challenge` error of a first attempt and retry. Each PoP `jti` can be used once. Challenges are derived from the signing keys: set `--jwks` (`STUBIDP_JWKS`) on the Worker, or its isolates will not agree on them.
- **Endpoints**: the method works at the token, pushed authorization request, introspection and revocation endpoints, and the CORS headers expose `OAuth-Client-Attestation-Challenge` and `DPoP-Nonce`.
- **Clients**: dynamically registered clients set `token_endpoint_auth_method` to `attest_jwt_client_auth` (the attestation `sub` is the `client_id`) or `attest_jwt_client_auth_dpop` (a single DPoP proof acting as the PoP, which requires a DPoP nonce).

Key attestations in OpenID4VCI credential proofs are not supported.

## OpenID4VCI

StubIdP can act as a credential issuer for [OpenID for Verifiable Credential Issuance](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html) (experimental): a wallet gets an access token, then asks the credential endpoint for an SD-JWT VC credential holding the claims of the user. Pass `--enable-openid4vci`:

```bash
npx @cerberauth/stubidp \
  --enable-openid4vci \
  --default-user '{"sub":"jane","email":"jane@example.com","given_name":"Jane"}' \
  --redirect-uri http://localhost:3000/callback
```

The issuer metadata is published at `/.well-known/openid-credential-issuer`, with the credential at `/credential` and the nonce (`c_nonce`) at `/challenge`. By default it offers one `StubCredential` configuration (`dc+sd-jwt`, requested with the `stub_credential` scope); every claim of the user is a selective disclosure, signed with the server key and bound to the key of the wallet proof (`proofs.jwt`). Offer your own with `--credential-configurations`, a JSON object of `dc+sd-jwt` configurations that each have a `vct` and a `scope`; `mso_mdoc` and other formats are not supported.

- **Authorization code flow**: the wallet is a client (the static one, or a registered one) and requests the `scope` of the credential configuration.
- **Pre-authorized code flow**: `POST /credential-offer` creates a Credential Offer for the static client (or the `client_id` given), and returns the `credential_offer` with the `openid-credential-offer://` link that carries it. The body is optional: `credential_configuration_id`, `sub` (the user to issue to) and `tx_code` (a transaction code the wallet has to send).

```bash
curl -X POST http://localhost:8484/credential-offer -H 'content-type: application/json' -d '{"tx_code":"1234"}'
```

Key attestations in proofs are not supported.

## JWE Encryption

StubIdP can encrypt ID Tokens, UserInfo and introspection responses ([RFC 7516](https://www.rfc-editor.org/rfc/rfc7516)). The responses are signed first, then encrypted with a public key of the client, so the client must have an encryption key (`use: enc`) in its JWKS.

For the static client, pass the key with `--client-jwks` (or `--client-jwks-uri`) and choose the algorithm:

```bash
npx @cerberauth/stubidp \
  --client-jwks "$(cat client-public-jwks.json)" \
  --id-token-encrypted-response-alg RSA-OAEP \
  --redirect-uri http://localhost:3000/callback
```

The content encryption algorithm defaults to `A128CBC-HS256`. Encrypted UserInfo and introspection responses additionally require JWT UserInfo / JWT introspection to be enabled (`--enable-jwt-userinfo`, `--enable-jwt-introspection`). Dynamically registered clients set `id_token_encrypted_response_alg`, `id_token_encrypted_response_enc` and the other `*_encrypted_response_*` metadata themselves; pass `--enable-jwe` to allow it.

## JWT-Secured Authorization Requests (JAR)

StubIdP supports [RFC 9101](https://www.rfc-editor.org/rfc/rfc9101) (JWT-Secured Authorization Request, JAR) — authorization request parameters can be passed as a signed JWT in the `request` parameter on `/auth`.

### Enable JAR

Pass `--enable-jar` to enable JAR support:

```bash
npx @cerberauth/stubidp \
  --enable-jar \
  --redirect-uri http://localhost:3000/callback
```

### Static client with symmetric signing (HS256)

When using HMAC-SHA algorithms such as `HS256`, StubIdP verifies the Request Object using the client secret:

```bash
npx @cerberauth/stubidp \
  --enable-jar \
  --client-secret mysecret \
  --redirect-uri http://localhost:3000/callback
```

### Static client with asymmetric signing (RS256)

When using asymmetric signing (e.g. `RS256`), provide the client's public keys via `--client-jwks` or `--client-jwks-file`:

```bash
npx @cerberauth/stubidp \
  --enable-jar \
  --request-object-signing-alg RS256 \
  --client-jwks-file ./client-jwks.json \
  --redirect-uri http://localhost:3000/callback
```

### Require signed request objects

To require that all authorization requests must be sent as signed Request Objects (rejecting plain query parameters):

```bash
npx @cerberauth/stubidp \
  --enable-jar \
  --require-signed-request-object \
  --redirect-uri http://localhost:3000/callback
```

Dynamically registered clients (see [Dynamic Client Registration](#dynamic-client-registration)) can also configure `request_object_signing_alg`, `require_signed_request_object`, and `jwks` via `/reg`.

## E2E Testing and Automation

StubIdP supports fully headless authentication for use in E2E test suites, CI pipelines, and other automation scenarios.

### Skip login, consent, and logout UI

Pass `--skip-prompt` (or set `STUBIDP_SKIP_PROMPT=true`) to make StubIdP auto-approve every login, consent, and logout interaction. The OIDC redirect chain completes transparently — your test runner receives the authorization code or post-logout redirect without any browser interaction.

```bash
STUBIDP_SKIP_PROMPT=true stubidp --redirect-uri http://localhost:3000/callback
```

To also redirect back to your app after logout, pass `--post-logout-redirect-uri` (or set `STUBIDP_POST_LOGOUT_REDIRECT_URI`):

```bash
STUBIDP_SKIP_PROMPT=true \
STUBIDP_POST_LOGOUT_REDIRECT_URI=http://localhost:3000 \
stubidp --redirect-uri http://localhost:3000/callback
```

To test [Back-Channel Logout](https://openid.net/specs/openid-connect-backchannel-1_0.html), pass `--backchannel-logout-uri` (or set `STUBIDP_BACKCHANNEL_LOGOUT_URI`). StubIdP POSTs a signed `logout_token` to it when the session ends:

```bash
stubidp --redirect-uri http://localhost:3000/callback \
  --backchannel-logout-uri http://localhost:3000/backchannel-logout
```

### Configure stub user claims

Use `--default-user` (or `STUBIDP_DEFAULT_USER`) to specify the OIDC claims returned in every ID token and UserInfo response. The `sub` field also sets the subject identifier used during auto-login.

```bash
STUBIDP_DEFAULT_USER='{"sub":"alice","name":"Alice Example","email":"alice@example.com","email_verified":true}' \
STUBIDP_SKIP_PROMPT=true \
stubidp --redirect-uri http://localhost:3000/callback
```

### Use `login_hint` as subject

When `--skip-prompt` is set but no `--default-user` is configured, StubIdP requires a `login_hint` parameter in the authorization request. The value must be a valid email address or E.164 phone number — it becomes the subject (`sub`) and also auto-populates the matching claim (`email` or `phone_number`).

```bash
# Client sends: ?login_hint=alice@example.com
STUBIDP_SKIP_PROMPT=true \
stubidp --redirect-uri http://localhost:3000/callback
# → sub: "alice@example.com", email: "alice@example.com"
```

This lets E2E tests drive different user identities per-request without restarting StubIdP or changing server configuration.

### JWT access tokens

By default access tokens are opaque; identity claims are only available via `GET /me`. Pass `--access-token-format jwt` (or `STUBIDP_ACCESS_TOKEN_FORMAT=jwt`) to instead issue access tokens as signed JWTs carrying `sub` and the configured identity claims (`email`, `profile`, etc.) directly, so resource servers can validate them locally.

```bash
STUBIDP_ACCESS_TOKEN_FORMAT=jwt stubidp --redirect-uri http://localhost:3000/callback
```

### Token and session lifetimes

StubIdP is a dev stub, so lifetimes default to long-ish values and exist mainly so you can exercise expiry handling. Set `--access-token-ttl`, `--id-token-ttl`, `--refresh-token-ttl` or `--session-ttl` (env: `STUBIDP_ACCESS_TOKEN_TTL`, `STUBIDP_ID_TOKEN_TTL`, `STUBIDP_REFRESH_TOKEN_TTL`, `STUBIDP_SESSION_TTL`) to a number of seconds. For example, short-lived access tokens to test silent refresh:

```bash
STUBIDP_ACCESS_TOKEN_TTL=30 stubidp --redirect-uri http://localhost:3000/callback
```

### Identity claims in the ID token

By default (spec-compliant), the ID token only carries `sub` — claims like `email` and `profile` are only returned via `GET /me`. Pass `--id-token-includes-userinfo-claims` (or `STUBIDP_ID_TOKEN_INCLUDES_USERINFO_CLAIMS=true`) to have StubIdP put those claims directly in the ID token as well, for clients that don't call UserInfo.

```bash
STUBIDP_ID_TOKEN_INCLUDES_USERINFO_CLAIMS=true \
STUBIDP_DEFAULT_USER='{"sub":"alice","email":"alice@example.com","email_verified":true}' \
stubidp --redirect-uri http://localhost:3000/callback
```

### Headless endpoint (selective use)

If you need UI available by default but headless completion in specific tests, navigate to `GET /interaction/:uid/auto` instead of `/interaction/:uid` to auto-complete the current step without any flags. This path moves with `--interaction-path` / `STUBIDP_INTERACTION_PATH` if set.

## Docker

Official images are published on every release:

```bash
docker run -p 8484:8484 cerberauth/stubidp:latest --redirect-uri http://localhost:3000/callback
```

Also available at `ghcr.io/cerberauth/stubidp`. Pin a version tag (`:v1`, `:v1.2`, ...) instead of `:latest` for
reproducible CI runs.

```yaml
services:
  stubidp:
    image: cerberauth/stubidp:latest
    ports:
      - '8484:8484'
    environment:
      STUBIDP_SKIP_PROMPT: 'true'
```

## Important Notes

- **For development and testing only** - StubIdP is not hardened for production identity management
- **No user management** - StubIdP handles OAuth/OIDC flows; your app handles user authentication

## Cloudflare Workers

Deploy StubIdP as a globally distributed OIDC server on Cloudflare Workers.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cerberauth/stubidp)

### Zero-config deployment

- **`STUBIDP_ISSUER`** is derived automatically from the incoming request URL — no placeholder to update.
- **D1 database** is created and migrated automatically when you use the Deploy button or the GitHub Actions workflow.

### One-click deploy (Deploy to Cloudflare button)

Click the button above. Cloudflare will:

1. Fork / clone the repository to your account.
2. Prompt you to create a new D1 database.
3. Deploy the Worker — the issuer URL is detected at runtime.

After deployment you can override the default client credentials (`STUBIDP_CLIENT_ID`, `STUBIDP_CLIENT_SECRET`, `STUBIDP_REDIRECT_URI`, `STUBIDP_POST_LOGOUT_REDIRECT_URI`) in the Cloudflare dashboard under **Workers & Pages → stubidp → Settings → Variables**.

### Automatic deploy via GitHub Actions

Add the following secrets to your forked repository (**Settings → Secrets and variables → Actions**):

| Secret / Variable       | Type     | Description                                                                                                                                     |
| ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Secret   | API token with _Workers Scripts: Edit_ and _D1: Edit_ permissions                                                                               |
| `CLOUDFLARE_ACCOUNT_ID` | Secret   | Your Cloudflare account ID                                                                                                                      |
| `STUBIDP_ISSUER`        | Variable | _(Optional)_ Override the issuer URL. When omitted the worker derives it from the request URL (e.g. `https://stubidp.<subdomain>.workers.dev`). |

Every push to `main` (or a manual trigger) will:

1. Create the `stubidp-db` D1 database if it does not exist yet.
2. Apply any pending migrations.
3. Deploy the Worker.

### Manual setup (CLI)

```bash
# 1. Create the D1 database and note the returned database_id
npx wrangler d1 create stubidp-db

# 2. Patch wrangler.json with the real database_id, then apply migrations
npx wrangler d1 migrations apply stubidp-db --remote

# 3. Deploy (issuer is detected from the worker URL automatically)
npm run worker:deploy
```

### Persistent signing key

Without a configured key (`STUBIDP_JWKS`, or `--jwks-file` on the CLI) StubIdP generates a random signing key per isolate, and the Worker gets a new one whenever an isolate restarts, so tokens issued before a restart or redeploy stop validating (`/session/end` fails with `could not validate id_token_hint`). Generate a key once and store it as a secret:

```bash
npm run jwks:generate -- --out jwks.json
npx wrangler secret put STUBIDP_JWKS < jwks.json
```

The file contains a private key, do not commit it. For the Node CLI, run `stubidp-jwks --out jwks.json` and pass `--jwks-file jwks.json`.

### Local Development

```bash
cp .dev.vars .dev.vars.local  # optional: override vars locally
npm run worker:migrate:local
npm run worker:dev             # runs at http://localhost:8787
```

> **Note:** The Workers deployment mounts OIDC at the root (`/`).
> OIDC discovery: `https://<worker>.workers.dev/.well-known/openid-configuration`

## Agent Skills

This repo ships two Agent Skills under [`skills/`](skills/) — portable `SKILL.md` packages that teach a coding agent
how to set up and drive StubIdP without re-deriving CLI flags, env vars, or endpoint shapes from scratch. The format
is open and not tied to any one tool — Claude Code, Cursor, OpenCode, Codex, and other agents that support
`SKILL.md` packages can all use them.

| Skill                                               | Triggers on                                                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`local-oidc-provider`](skills/local-oidc-provider) | First-time setup — no real IdP credentials yet, IAM-blocked, offline dev, wiring an app's OIDC client for the first time                                     |
| [`stubidp`](skills/stubidp)                         | Everything past first setup — headless/automated E2E login (Playwright, Cypress), GitHub Actions/CI, Docker, dynamic client registration, Cloudflare Workers |

### Install

The easiest way, for any agent, is `npx skills` — it detects which agent you're using and installs into the right directory automatically:

```sh
npx skills add cerberauth/stubidp --skill local-oidc-provider
npx skills add cerberauth/stubidp --skill stubidp
```

**Manual install, Claude Code:** auto-discovers skills from `.claude/skills/` (project) or `~/.claude/skills/`
(personal) — a plain top-level `skills/` directory isn't picked up on its own.

Inside a `stubidp` checkout:

```sh
ln -s ../skills .claude/skills
```

In any other project, to use these skills everywhere:

```sh
cp -r skills/local-oidc-provider skills/stubidp ~/.claude/skills/
```

**Manual install, other agents** — consult your tool's docs for where it looks for `SKILL.md` packages; the files
here follow the same open format, no StubIdP-specific conventions.

Then ask your agent things like "I need a local OIDC provider for testing" or "set up StubIdP in my GitHub Actions
workflow" — the matching skill triggers automatically. Each `SKILL.md` includes a decision table for which recipe to
use; `stubidp/references/cli-flags.md` and `stubidp/references/endpoints.md` cover the full CLI flag and OIDC
endpoint reference.

## Contributing

Contributions welcome! Please feel free to submit a Pull Request.

## License

This repository is licensed under the MIT License @ [CerberAuth](https://www.cerberauth.com/).
