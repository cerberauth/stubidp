import express, { Router } from 'express'
import type { Provider } from 'oidc-provider'

import { PRE_AUTHORIZED_CODE_GRANT_TYPE, type CredentialConfigurations } from './openid4vci.js'

export interface CredentialOfferOptions {
  credentialConfigurations: CredentialConfigurations
  /** Client the offers are for when the request names none: the static client, usually the wallet under test. */
  clientId?: string
  /** User the credentials are issued to when the request names none. */
  defaultSub?: string
}

interface CredentialOfferRequest {
  credential_configuration_id?: string
  client_id?: string
  sub?: string
  tx_code?: string
}

const first = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/**
 * `POST /credential-offer` creates a Credential Offer for the Pre-Authorized Code flow, the way a real issuer's
 * back office would, and returns it to hand to the wallet under test: the offer itself, and the
 * `openid-credential-offer://` link that carries it.
 */
export function createCredentialOfferRouter(provider: Provider, options: CredentialOfferOptions): Router {
  const router = Router()
  router.use(express.json(), express.urlencoded({ extended: false }))

  router.post('/', async (req, res, next) => {
    try {
      const body = (req.body ?? {}) as CredentialOfferRequest
      const ids = Object.keys(options.credentialConfigurations)
      const credentialConfigurationId = first(body.credential_configuration_id) ?? ids[0]
      const configuration = options.credentialConfigurations[credentialConfigurationId]
      if (!configuration) {
        res.status(400).json({
          error: 'invalid_request',
          error_description: `credential_configuration_id must be one of ${ids.join(', ')}`,
        })
        return
      }

      const clientId = first(body.client_id) ?? options.clientId
      if (!clientId || !(await provider.Client.find(clientId))) {
        res.status(400).json({
          error: 'invalid_request',
          error_description: 'client_id must be the ID of a registered client, the wallet that redeems the offer',
        })
        return
      }

      const accountId = first(body.sub) ?? options.defaultSub ?? 'stub-user'
      const scope = configuration.scope as string
      const txCode = first(body.tx_code)

      // the credential endpoint is where the access token of the wallet is used, so it is its resource
      const resource = `${req.protocol}://${req.get('host')}/credential`

      const grant = new provider.Grant({ accountId, clientId })
      grant.addResourceScope(resource, scope)
      const grantId = await grant.save()
      const code = await new provider.PreAuthorizedCode({
        accountId,
        clientId,
        grantId,
        scope,
        resource,
        ...(txCode ? { txCode } : {}),
      }).save()

      const offer = {
        credential_issuer: provider.issuer,
        credential_configuration_ids: [credentialConfigurationId],
        grants: {
          [PRE_AUTHORIZED_CODE_GRANT_TYPE]: {
            'pre-authorized_code': code,
            ...(txCode
              ? { tx_code: { input_mode: /^\d+$/.test(txCode) ? 'numeric' : 'text', length: txCode.length } }
              : {}),
          },
        },
      }
      res.status(201).json({
        credential_offer: offer,
        credential_offer_uri: `openid-credential-offer://?credential_offer=${encodeURIComponent(JSON.stringify(offer))}`,
      })
    } catch (err) {
      next(err)
    }
  })

  return router
}
