import { createHash, randomBytes } from 'node:crypto'
import { SignJWT, decodeProtectedHeader, importJWK, type JWK } from 'jose'
import type {
  AsymmetricSigningAlgorithm,
  Configuration,
  OpenID4VCICredentialConfiguration,
  OpenID4VCIIssueCredential,
} from 'oidc-provider'

export const PRE_AUTHORIZED_CODE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:pre-authorized_code'
/** What the SD-JWT VC credentials of StubIdP are good for when no credential configuration is given. */
const DEFAULT_VCT = 'urn:cerberauth:stubidp:credential:stub'
const CREDENTIAL_LIFETIME_SECONDS = 365 * 24 * 60 * 60

type OpenID4VCIConfiguration = NonNullable<NonNullable<Configuration['features']>['openid4vci']>
export type CredentialConfigurations = Readonly<Record<string, OpenID4VCICredentialConfiguration>>

export interface Openid4vciOptions {
  /** Credential configurations the issuer offers, by id. A stub SD-JWT VC credential when left out. */
  credentialConfigurations?: CredentialConfigurations
  enableOpenid4vci?: boolean
}

export function isOpenid4vciEnabled(options: Openid4vciOptions): boolean {
  return options.enableOpenid4vci ?? !!options.credentialConfigurations
}

function defaultCredentialConfigurations(): CredentialConfigurations {
  return {
    StubCredential: {
      format: 'dc+sd-jwt',
      vct: DEFAULT_VCT,
      scope: 'stub_credential',
      cryptographic_binding_methods_supported: ['jwk'],
      proof_types_supported: {
        jwt: { proof_signing_alg_values_supported: ['ES256', 'ES384', 'PS256', 'RS256', 'EdDSA'] },
      },
    },
  }
}

/** The credential configurations of the issuer, `undefined` while OpenID4VCI is off. */
export function resolveCredentialConfigurations(options: Openid4vciOptions): CredentialConfigurations | undefined {
  if (!isOpenid4vciEnabled(options)) return undefined
  const configurations = options.credentialConfigurations ?? defaultCredentialConfigurations()
  assertCredentialConfigurations(configurations)
  return configurations
}

/** StubIdP issues SD-JWT VC credentials: anything else has no signer behind it. */
export function assertCredentialConfigurations(configurations: CredentialConfigurations): void {
  const ids = Object.keys(configurations)
  if (ids.length === 0) throw new Error('credentialConfigurations must define at least one credential configuration')
  for (const [id, configuration] of Object.entries(configurations)) {
    if (configuration.format !== 'dc+sd-jwt') {
      throw new Error(
        `credential configuration ${id}: StubIdP issues dc+sd-jwt credentials, not ${configuration.format}`,
      )
    }
    if (typeof configuration.vct !== 'string' || !configuration.vct) {
      throw new Error(`credential configuration ${id}: vct must be a non-empty string`)
    }
    if (typeof configuration.scope !== 'string' || !configuration.scope) {
      throw new Error(`credential configuration ${id}: scope must be a non-empty string`)
    }
  }
}

/** The scopes the credential configurations are requested with. */
export function credentialScopes(configurations: CredentialConfigurations): string[] {
  return [...new Set(Object.values(configurations).flatMap((configuration) => configuration.scope ?? []))]
}

/**
 * The secret behind `c_nonce` values. They are derived from it rather than stored, so it follows the signing keys:
 * stable for as long as they are.
 */
function nonceSecret(jwks: NonNullable<Configuration['jwks']>): Buffer {
  return createHash('sha256').update('stubidp:c-nonce-secret:').update(JSON.stringify(jwks.keys)).digest()
}

/** A disclosure of an SD-JWT, and the digest of it that goes into the signed payload. */
function disclose(name: string, value: unknown): { disclosure: string; digest: string } {
  const salt = randomBytes(16).toString('base64url')
  const disclosure = Buffer.from(JSON.stringify([salt, name, value])).toString('base64url')
  return { disclosure, digest: createHash('sha256').update(disclosure).digest('base64url') }
}

/** The key each credential is bound to: one per proof of possession the wallet sent, none without proofs. */
function holderKeys(proofs: Parameters<OpenID4VCIIssueCredential>[1]['proofs']): (JWK | undefined)[] {
  if (!proofs) return [undefined]
  if (proofs.attestation) return proofs.attestation.attestedKeys.map((key) => key as JWK)
  return proofs.jwt.map((proof) => decodeProtectedHeader(proof).jwk)
}

export function openid4vciConfiguration(
  configurations: CredentialConfigurations,
  jwks: NonNullable<Configuration['jwks']>,
  alg: AsymmetricSigningAlgorithm,
): OpenID4VCIConfiguration {
  const signingJwk = jwks.keys.find((key) => 'd' in key || 'priv' in key) as JWK | undefined
  if (!signingJwk) throw new Error('OpenID4VCI needs a private signing key to issue credentials')
  const signingKey = importJWK(signingJwk, alg)

  return {
    enabled: true,
    ack: 'experimental-01',
    nonceSecret: nonceSecret(jwks),
    preAuthorizedCodeGrant: true,
    credentialConfigurationsSupported: configurations,
    async getKeyAttestationSignaturePublicKey() {
      throw new Error('key attestations are not supported by StubIdP')
    },
    async issueCredential(ctx, { credentialConfiguration, account, proofs }) {
      const { sub, ...claims } = await account.claims('userinfo', credentialConfiguration.scope ?? '', {}, [])
      const key = await signingKey
      const issuer = ctx.oidc.issuer
      const issuedAt = Math.floor(Date.now() / 1000)

      const credentials = await Promise.all(
        holderKeys(proofs).map(async (holderKey) => {
          // every claim can be disclosed on its own, only the subject is always readable
          const disclosures = Object.entries(claims)
            .filter(([, value]) => value !== undefined)
            .map(([name, value]) => disclose(name, value))
          const jwt = await new SignJWT({
            vct: credentialConfiguration.vct,
            sub,
            ...(holderKey ? { cnf: { jwk: holderKey } } : {}),
            _sd: disclosures.map(({ digest }) => digest).sort(),
            _sd_alg: 'sha-256',
          })
            .setProtectedHeader({ alg, typ: 'dc+sd-jwt', kid: signingJwk.kid })
            .setIssuer(issuer)
            .setIssuedAt(issuedAt)
            .setExpirationTime(issuedAt + CREDENTIAL_LIFETIME_SECONDS)
            .sign(key)
          return { credential: [jwt, ...disclosures.map(({ disclosure }) => disclosure), ''].join('~') }
        }),
      )
      return { credentials }
    },
  }
}
