import { X509Certificate } from 'node:crypto'

export const DEFAULT_MTLS_CERT_HEADER = 'x-ssl-client-cert'

const PEM_BODY = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/

/**
 * Reads the client certificate a TLS-terminating proxy forwarded in a header. The usual encodings are
 * accepted: URL-encoded PEM (nginx `$ssl_client_escaped_cert`), PEM whose newlines were folded into
 * spaces, and base64 DER.
 */
export function parseClientCertificate(value: string | undefined): X509Certificate | undefined {
  if (!value) return undefined
  try {
    const decoded = value.includes('%') ? decodeURIComponent(value) : value
    const base64 = (PEM_BODY.exec(decoded)?.[1] ?? decoded).replace(/\s+/g, '')
    return new X509Certificate(Buffer.from(base64, 'base64'))
  } catch {
    return undefined
  }
}

/** Distinguished name parts, order and spacing aside: `CN=a,O=b` matches `O=b, CN=a` and Node's multi-line form. */
function dnParts(dn: string): string[] {
  return dn
    .split(/\n|,(?<!\\,)/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .sort()
}

const SAN_PREFIX: Record<string, string> = {
  tls_client_auth_san_dns: 'DNS',
  tls_client_auth_san_uri: 'URI',
  tls_client_auth_san_ip: 'IP Address',
  tls_client_auth_san_email: 'email',
}

/** Whether the certificate subject matches a registered `tls_client_auth_*` value (RFC 8705 section 2.1.2). */
export function certificateSubjectMatches(cert: X509Certificate, property: string, expected: string): boolean {
  if (property === 'tls_client_auth_subject_dn') {
    const actual = dnParts(cert.subject)
    const wanted = dnParts(expected)
    return actual.length === wanted.length && actual.every((part, i) => part === wanted[i])
  }
  const prefix = SAN_PREFIX[property]
  if (!prefix || !cert.subjectAltName) return false
  return cert.subjectAltName
    .split(/,\s*/)
    .some(
      (entry) => entry.startsWith(`${prefix}:`) && entry.slice(prefix.length + 1).replace(/^"|"$/g, '') === expected,
    )
}
