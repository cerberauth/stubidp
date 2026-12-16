import { describe, it, expect } from 'vitest'
import { certificateSubjectMatches, parseClientCertificate } from '../src/mtls.js'
import { CLIENT_CERT_PEM } from './mtls-fixture.js'

describe('parseClientCertificate', () => {
  const der = CLIENT_CERT_PEM.replace(/-----[A-Z ]+-----|\s/g, '')

  it.each([
    ['PEM', CLIENT_CERT_PEM],
    ['URL-encoded PEM', encodeURIComponent(CLIENT_CERT_PEM)],
    ['PEM with newlines folded into spaces', CLIENT_CERT_PEM.replaceAll('\n', ' ')],
    ['base64 DER', der],
  ])('reads a %s', (_name, value) => {
    expect(parseClientCertificate(value)?.subject).toContain('CN=stubidp-test-client')
  })

  it.each([undefined, '', 'not-a-certificate'])('returns undefined for %j', (value) => {
    expect(parseClientCertificate(value)).toBeUndefined()
  })
})

describe('certificateSubjectMatches', () => {
  const cert = parseClientCertificate(CLIENT_CERT_PEM)!

  it('compares the subject DN whatever the order and spacing', () => {
    expect(certificateSubjectMatches(cert, 'tls_client_auth_subject_dn', 'CN=stubidp-test-client,O=CerberAuth')).toBe(
      true,
    )
    expect(certificateSubjectMatches(cert, 'tls_client_auth_subject_dn', 'O=CerberAuth, CN=stubidp-test-client')).toBe(
      true,
    )
    expect(certificateSubjectMatches(cert, 'tls_client_auth_subject_dn', 'CN=stubidp-test-client')).toBe(false)
    expect(certificateSubjectMatches(cert, 'tls_client_auth_subject_dn', 'CN=other,O=CerberAuth')).toBe(false)
  })

  it('compares the subject alternative names', () => {
    expect(certificateSubjectMatches(cert, 'tls_client_auth_san_dns', 'client.example.com')).toBe(true)
    expect(certificateSubjectMatches(cert, 'tls_client_auth_san_dns', 'other.example.com')).toBe(false)
    expect(certificateSubjectMatches(cert, 'tls_client_auth_san_email', 'dev@example.com')).toBe(true)
    expect(certificateSubjectMatches(cert, 'tls_client_auth_san_uri', 'client.example.com')).toBe(false)
  })

  it('rejects unknown properties', () => {
    expect(certificateSubjectMatches(cert, 'tls_client_auth_unknown', 'x')).toBe(false)
  })
})
