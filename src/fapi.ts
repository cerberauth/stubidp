import type { ClientMetadata, Configuration } from 'oidc-provider'

/** `2.0` is the FAPI 2.0 Security Profile, `1.0-advanced` the FAPI 1.0 Advanced profile (Part 2). */
export const FAPI_PROFILES = ['2.0', '1.0-advanced'] as const
export type FapiProfile = (typeof FAPI_PROFILES)[number]

/** The signing algorithms both profiles allow: PS256, ES256 and EdDSA (`Ed25519` being its fully-specified name). */
export const FAPI_SIGNING_ALGS = ['PS256', 'ES256', 'EdDSA', 'Ed25519']

/** The name `oidc-provider` gives the profile; its `1.0 Final` is FAPI 1.0 Advanced. */
export function oidcProviderProfile(profile: FapiProfile): '2.0' | '1.0 Final' {
  return profile === '2.0' ? '2.0' : '1.0 Final'
}

/** Both profiles allow `private_key_jwt` and the mutual TLS methods, and nothing with a shared secret or no authentication. */
export function fapiClientAuthMethods(
  enableMtls: boolean,
): Array<NonNullable<ClientMetadata['token_endpoint_auth_method']>> {
  return ['private_key_jwt', ...(enableMtls ? (['tls_client_auth', 'self_signed_tls_client_auth'] as const) : [])]
}

/** Restricts every algorithm `oidc-provider` lets clients pick for signed objects to the profile's. */
export function fapiEnabledJWA(): NonNullable<Configuration['enabledJWA']> {
  return {
    idTokenSigningAlgValues: FAPI_SIGNING_ALGS,
    requestObjectSigningAlgValues: FAPI_SIGNING_ALGS,
    authorizationSigningAlgValues: FAPI_SIGNING_ALGS,
    userinfoSigningAlgValues: FAPI_SIGNING_ALGS,
    introspectionSigningAlgValues: FAPI_SIGNING_ALGS,
    clientAuthSigningAlgValues: FAPI_SIGNING_ALGS,
  } as NonNullable<Configuration['enabledJWA']>
}

export function assertFapiSigningAlg(alg: string): void {
  if (!FAPI_SIGNING_ALGS.includes(alg)) {
    throw new Error(
      `STUBIDP_FAPI_PROFILE requires a signing key using ${FAPI_SIGNING_ALGS.join(', ')}, got ${alg}: set "alg" on the key of STUBIDP_JWKS`,
    )
  }
}
