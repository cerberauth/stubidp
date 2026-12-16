import type { Configuration, SigningAlgorithm } from 'oidc-provider'

/** FAPI 1.0 Advanced (Final) and the FAPI 2.0 Security Profile, as accepted by `--fapi-profile`. */
export const FAPI_PROFILES = ['1.0-final', '2.0'] as const
export type FapiProfile = (typeof FAPI_PROFILES)[number]

/** The profile name oidc-provider knows. */
export function oidcProviderProfile(profile: FapiProfile): '1.0 Final' | '2.0' {
  return profile === '1.0-final' ? '1.0 Final' : '2.0'
}

/** Signing algorithms both profiles allow for ID Tokens, request objects and client assertions. */
export function fapiSigningAlgs(profile: FapiProfile): SigningAlgorithm[] {
  return profile === '2.0' ? ['PS256', 'ES256', 'EdDSA'] : ['PS256', 'ES256']
}

export function fapiEnabledJWA(profile: FapiProfile): NonNullable<Configuration['enabledJWA']> {
  const algs = fapiSigningAlgs(profile)
  return {
    idTokenSigningAlgValues: algs,
    requestObjectSigningAlgValues: algs,
    clientAuthSigningAlgValues: algs,
    authorizationSigningAlgValues: algs,
    userinfoSigningAlgValues: algs,
    introspectionSigningAlgValues: algs,
  }
}
