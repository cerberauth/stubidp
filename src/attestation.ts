import { createHash } from 'node:crypto'
import { createLocalJWKSet, createRemoteJWKSet, type JSONWebKeySet } from 'jose'
import type { AttestClientAuthConfiguration, Configuration } from 'oidc-provider'

export interface AttestationOptions {
  /** Public keys of the trusted Client Attesters. */
  jwks?: JSONWebKeySet
  /** URL of the JWKS document of the trusted Client Attesters. */
  jwksUri?: string
}

/**
 * OAuth 2.0 Attestation-Based Client Authentication: a client authenticates with a Client Attestation JWT, signed by
 * one of the trusted attesters, and a proof of possession of the key the attestation is bound to.
 */
export function attestClientAuthConfiguration(
  { jwks, jwksUri }: AttestationOptions,
  signingJwks: Configuration['jwks'],
): AttestClientAuthConfiguration {
  const resolveKey = jwks ? createLocalJWKSet(jwks) : createRemoteJWKSet(new URL(jwksUri!))
  return {
    enabled: true,
    ack: 'draft-12',
    challengeSecret: derivedSecret('challenge', signingJwks),
    // clients may also send an attestation next to their regular authentication; it is validated when present
    additionalSecuritySignal: 'optional',
    async getAttestationSignaturePublicKey(_ctx, header) {
      return resolveKey(header as Parameters<typeof resolveKey>[0])
    },
  }
}

/**
 * The secrets behind attestation challenges and DPoP nonces. Both are derived from the value rather than stored, so
 * they follow the signing keys: stable for as long as the keys are.
 */
export function derivedSecret(purpose: 'challenge' | 'dpop-nonce', jwks: Configuration['jwks']): Buffer {
  return createHash('sha256')
    .update(`stubidp:${purpose}-secret:`)
    .update(JSON.stringify(jwks?.keys ?? []))
    .digest()
}
