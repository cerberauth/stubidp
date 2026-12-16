import { errors, type Configuration, type Provider } from 'oidc-provider'

import logger from './logger.js'

export const CIBA_GRANT_TYPE = 'urn:openid:params:grant-type:ciba'

type CibaConfiguration = NonNullable<NonNullable<Configuration['features']>['ciba']>

/**
 * Client Initiated Backchannel Authentication for a stub: whatever `login_hint` (or `login_hint_token`) names is
 * the user, and the "authentication device" approves the request on its own, right away or after `approvalDelay`
 * seconds, which leaves the client polling `authorization_pending` meanwhile.
 */
export function cibaConfiguration(getProvider: () => Provider, approvalDelay: number): CibaConfiguration {
  return {
    enabled: true,
    deliveryModes: ['poll'],
    async processLoginHint(_ctx, loginHint) {
      if (!loginHint) throw new errors.InvalidRequest('login_hint is required')
      return loginHint
    },
    async processLoginHintToken(_ctx, loginHintToken) {
      return loginHintToken
    },
    async verifyUserCode() {},
    async validateBindingMessage() {},
    async validateRequestContext() {},
    async triggerAuthenticationDevice(_ctx, request, account, client) {
      const provider = getProvider()
      const approve = async () => {
        const grant = new provider.Grant({ accountId: account.accountId, clientId: client.clientId })
        if (request.scope) grant.addOIDCScope(request.scope)
        const claims = [...Object.keys(request.claims?.id_token ?? {}), ...Object.keys(request.claims?.userinfo ?? {})]
        if (claims.length > 0) grant.addOIDCClaims(claims)
        for (const resource of [request.resource ?? []].flat()) {
          grant.addResourceScope(resource, request.scope ?? '')
        }
        for (const detail of request.rar ?? []) grant.addRar(detail)
        await grant.save()
        await provider.backchannelResult(request, grant, { authTime: Math.floor(Date.now() / 1000) })
      }

      if (approvalDelay <= 0) {
        await approve()
        return
      }
      setTimeout(() => {
        approve().catch((err: unknown) => logger.error({ err }, 'failed to approve CIBA authentication request'))
      }, approvalDelay * 1000).unref()
    },
  }
}
