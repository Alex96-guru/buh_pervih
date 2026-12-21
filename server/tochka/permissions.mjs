import { getChildConsents, getConsents, tochkaConfig } from './client.mjs'

const REQUIRED = ['ReadCustomerData', 'ReadAcquiringData', 'MakeAcquiringOperation']
const OPTIONAL = ['ManageWebhookData']
const FORBIDDEN = ['CreatePaymentForSign', 'CreatePaymentOrder', 'CreatePaymentForSignMcp']

export function assessPermissions(consents, config = tochkaConfig()) {
  const active = consents.filter((item) => item.status === 'Authorised' && item.isValid === true &&
    item.customerCode === config.customerCode && item.clientId === config.clientId)
  const permissions = [...new Set(active.flatMap((item) => item.permissions || []))].sort()
  return { permissions, missing: REQUIRED.filter((item) => !permissions.includes(item)),
    hasWebhookPermission: permissions.includes(OPTIONAL[0]),
    forbidden: FORBIDDEN.filter((item) => permissions.includes(item)) }
}

export async function checkGrantedPermissions(options = {}) {
  const parents = (await getConsents(options))?.Data?.Consent
  if (!Array.isArray(parents)) throw new Error('Unexpected consent list')
  const children = []
  for (const parent of parents) {
    if (!parent.consentId) continue
    const records = (await getChildConsents(parent.consentId, options))?.Data?.Consent
    if (!Array.isArray(records)) throw new Error('Unexpected child consent list')
    children.push(...records)
  }
  return assessPermissions(children, options.config || tochkaConfig())
}
