import { createHash } from 'node:crypto'
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  importJWK,
  importX509,
  type CryptoKey,
  type JWK,
  type JWSHeaderParameters,
} from 'jose'
import type { Configuration } from 'oidc-provider'

export const ATTEST_CLIENT_AUTH_METHODS = ['attest_jwt_client_auth', 'attest_jwt_client_auth_dpop'] as const

export interface AttestClientAuthOptions {
  /** Keys of the trusted attester. Without `attesterJwks` or `attesterJwksUri`, any well-formed attestation is accepted. */
  attesterJwks?: Configuration['jwks']
  attesterJwksUri?: string
}

/** A stable secret per label, derived from the signing keys so that every Worker isolate agrees on it. */
function secretFor(jwks: NonNullable<Configuration['jwks']>, label: string): Buffer {
  return createHash('sha256').update(`stubidp:${label}:`).update(JSON.stringify(jwks.keys)).digest()
}

/** The secret behind the challenges of the challenge endpoint, and the one behind the DPoP nonces it is used with. */
export function attestationSecrets(jwks: NonNullable<Configuration['jwks']>) {
  return {
    challengeSecret: secretFor(jwks, 'attest-challenge-secret'),
    nonceSecret: secretFor(jwks, 'dpop-nonce-secret'),
  }
}

function pem(x5c: string): string {
  return `-----BEGIN CERTIFICATE-----\n${x5c.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----`
}

/**
 * The key that verifies the signature of a Client Attestation JWT. With a trusted attester (`attesterJwks`,
 * `attesterJwksUri`) it is the attester's key, selected by `kid`. Without one the stub trusts the attestation
 * as long as it is well formed and signed with the key it carries itself (`x5c` leaf certificate or `jwk` header).
 */
export function attestationKeyResolver({ attesterJwks, attesterJwksUri }: AttestClientAuthOptions) {
  const trusted = attesterJwks
    ? createLocalJWKSet(attesterJwks as { keys: JWK[] })
    : attesterJwksUri
      ? createRemoteJWKSet(new URL(attesterJwksUri))
      : undefined

  return async (header: JWSHeaderParameters): Promise<CryptoKey> => {
    if (trusted) {
      return trusted(header, { payload: '', signature: '' } as never) as Promise<CryptoKey>
    }
    const alg = header.alg ?? ''
    if (Array.isArray(header.x5c) && typeof header.x5c[0] === 'string') {
      return importX509(pem(header.x5c[0]), alg)
    }
    if (header.jwk) {
      return (await importJWK(header.jwk, alg)) as CryptoKey
    }
    throw new Error(
      'the Client Attestation carries no x5c or jwk header to verify it with, and no attester is configured',
    )
  }
}

export function attestClientAuthConfiguration(
  jwks: NonNullable<Configuration['jwks']>,
  options: AttestClientAuthOptions,
) {
  const resolve = attestationKeyResolver(options)
  return {
    enabled: true,
    ack: 'draft-12',
    // the client authenticates with the attestation alone, not next to a secret or an assertion
    additionalSecuritySignal: false,
    challengeSecret: attestationSecrets(jwks).challengeSecret,
    getAttestationSignaturePublicKey: (_ctx: unknown, header: JWSHeaderParameters) => resolve(header),
  } as const
}
