import { getChildConsents, getConsents, tochkaConfig } from './client.mjs'

const REQUIRED = ['ReadCustomerData', 'ReadAcquiringData', 'MakeAcquiringOperation']
const OPTIONAL = ['ManageWebhookData']
const BUSINESS_ACCOUNT_READ = ['ReadAccountsBasic', 'ReadAccountsDetail']
const FORBIDDEN = ['CreatePaymentForSign', 'CreatePaymentOrder', 'CreatePaymentForSignMcp']
const ALLOWED = new Set([...REQUIRED, ...OPTIONAL, ...BUSINESS_ACCOUNT_READ])

export function assessPermissions(consents, config = tochkaConfig()) {
  const active = consents.filter((item) => item.status === 'Authorised' && item.isValid === true &&
    item.clientId === config.clientId)
  const target = active.filter((item) => item.customerCode === config.customerCode)
  const permissions = [...new Set(target.flatMap((item) => item.permissions || []))].sort()
  const allPermissions = [...new Set(active.flatMap((item) => item.permissions || []))].sort()
  return { permissions, missing: REQUIRED.filter((item) => !permissions.includes(item)),
    hasWebhookPermission: permissions.includes(OPTIONAL[0]),
    hasBusinessAccountRead: BUSINESS_ACCOUNT_READ.some((item) => permissions.includes(item)),
    forbidden: FORBIDDEN.filter((item) => allPermissions.includes(item)),
    unexpected: allPermissions.filter((item) => !ALLOWED.has(item)),
    nonTargetPermissions: active.some((item) => item.customerCode !== config.customerCode &&
      (item.permissions || []).some((permission) => permission !== 'ReadCustomerData')) }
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
