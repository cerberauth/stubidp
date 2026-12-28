/**
 * Client ID Metadata Documents published by well-known LLM and agent clients, so they can be trusted by name
 * (`--cimd-clients claude,codex`). StubIdP fetches the live document: only the URL is kept here.
 */
export interface CimdClient {
  clientId: string
  /**
   * The document lists loopback redirect URIs without a port but does not declare `application_type: native`,
   * so they need to be matched on any port (RFC 8252) for the client to sign in.
   */
  nativeLoopback?: boolean
}

export const CIMD_CLIENTS = {
  antigravity: { clientId: 'https://antigravity.google/oauth/client-metadata.json' },
  chatgpt: { clientId: 'https://chatgpt.com/oauth/client.json' },
  claude: { clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata' },
  'claude-code': { clientId: 'https://claude.ai/oauth/claude-code-client-metadata' },
  codex: { clientId: 'https://chatgpt.com/oauth/codex/client.json' },
  cursor: { clientId: 'https://cursor.com/oauth/mcp-client.json' },
  goose: { clientId: 'https://goose-docs.ai/oauth/client-metadata.json', nativeLoopback: true },
  vscode: { clientId: 'https://vscode.dev/oauth/client-metadata.json' },
  zed: { clientId: 'https://zed.dev/oauth/client-metadata.json', nativeLoopback: true },
} satisfies Record<string, CimdClient>

export type CimdClientName = keyof typeof CIMD_CLIENTS

export const CIMD_CLIENT_NAMES = Object.keys(CIMD_CLIENTS) as CimdClientName[]

export function resolveCimdClients(names: readonly string[]): CimdClient[] {
  return names.map((name) => {
    if (!Object.hasOwn(CIMD_CLIENTS, name)) {
      throw new Error(`STUBIDP_CIMD_CLIENTS: unknown client "${name}", use ${CIMD_CLIENT_NAMES.join(', ')}`)
    }
    return CIMD_CLIENTS[name as CimdClientName]
  })
}
