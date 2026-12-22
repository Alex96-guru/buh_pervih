import { createPublicKey, verify } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const TOCHKA_BASE = 'https://enter.tochka.com/uapi'
export const TOCHKA_KEY_URL = 'https://enter.tochka.com/doc/openapi/static/keys/public'

export function tochkaConfig(env = process.env) {
  const baseUrl = env.TOCHKA_API_BASE_URL || TOCHKA_BASE
  if (!/^https:\/\//.test(baseUrl)) throw new Error('Tochka API requires HTTPS')
  const tokenFile = env.TOCHKA_JWT_TOKEN_FILE ||
    (env.CREDENTIALS_DIRECTORY ? path.join(env.CREDENTIALS_DIRECTORY, 'tochka-jwt') : null)
  return {
    enabled: env.TOCHKA_PAYMENTS_ENABLED === 'true',
    baseUrl: baseUrl.replace(/\/$/, ''),
    token: env.TOCHKA_JWT_TOKEN || (tokenFile && existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : undefined),
    clientId: env.TOCHKA_CLIENT_ID,
    customerCode: env.TOCHKA_CUSTOMER_CODE,
    merchantId: env.TOCHKA_MERCHANT_ID,
  }
}

export async function tochkaRequest(path, { method = 'GET', body, config = tochkaConfig(), fetchImpl = fetch } = {}) {
  if (!config.token) throw new Error('Tochka token is not configured')
  const response = await fetchImpl(`${config.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const error = new Error('Tochka API request failed')
    error.status = response.status
    throw error
  }
  return response.json()
}

export function receiptItem(name, amount, paymentObject = 'service') {
  if (typeof name !== 'string' || !name.trim() || name.length > 256 || !Number.isInteger(amount) || amount <= 0) {
    throw new Error('Invalid receipt item')
  }
  return { name: name.trim(), amount: amount.toFixed(2), quantity: 1,
    vatType: 'none', paymentMethod: 'full_payment', paymentObject }
}

export function receiptPaymentBody({ customerCode, merchantId, amount, email, items, paymentLinkId, redirectUrl, failRedirectUrl }) {
  if (!/^\d{9}$/.test(customerCode) || !/^\d{15}$/.test(merchantId) ||
      !Number.isInteger(amount) || amount <= 0 || !/^\S+@\S+\.\S+$/.test(email) ||
      !Array.isArray(items) || !items.length || items.reduce((sum, item) => sum + Number(item.amount) * item.quantity, 0) !== amount ||
      !paymentLinkId || paymentLinkId.length > 45) throw new Error('Invalid payment data')
  return { Data: { customerCode, merchantId, amount: amount.toFixed(2),
    purpose: `Оплата заказа ${paymentLinkId}`.slice(0, 140),
    redirectUrl, failRedirectUrl, paymentMode: ['card', 'sbp'],
    paymentLinkId, taxSystemCode: 'usn_income', Client: { email }, Items: items } }
}

export async function createReceiptPayment(body, options = {}) {
  return tochkaRequest('/acquiring/v1.0/payments_with_receipt', { ...options, method: 'POST', body })
}

export async function getPaymentOperation(operationId, options = {}) {
  if (!/^[\w-]{1,100}$/.test(operationId)) throw new Error('Invalid operation ID')
  return tochkaRequest(`/acquiring/v1.0/payments/${encodeURIComponent(operationId)}`, options)
}

export async function getCustomers(options = {}) {
  return tochkaRequest('/open-banking/v1.0/customers', options)
}

export async function getAccounts(options = {}) {
  return tochkaRequest('/open-banking/v1.0/accounts', options)
}

export async function getRetailers(customerCode, options = {}) {
  if (!/^\d{9}$/.test(customerCode)) throw new Error('Invalid customer code')
  return tochkaRequest(`/acquiring/v1.0/retailers?customerCode=${customerCode}`, options)
}

export async function getPaymentOperations(customerCode, fromDate, toDate, page = 1, options = {}) {
  if (!/^\d{9}$/.test(customerCode) || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || !Number.isInteger(page) || page < 1) throw new Error('Invalid operation search')
  const query = new URLSearchParams({ customerCode, fromDate, toDate, page: String(page), perPage: '100' })
  return tochkaRequest(`/acquiring/v1.0/payments?${query}`, options)
}

export async function getConsents(options = {}) {
  return tochkaRequest('/consent/v1.0/consents', options)
}

export async function getChildConsents(consentId, options = {}) {
  if (typeof consentId !== 'string' || !/^[\w-]{1,128}$/.test(consentId)) throw new Error('Invalid consent ID')
  return tochkaRequest(`/consent/v1.0/consents/${encodeURIComponent(consentId)}/child`, options)
}

export function parseVerifiedWebhook(jwt, jwk) {
  if (typeof jwt !== 'string' || jwt.length > 20000) throw new Error('Invalid webhook')
  const parts = jwt.split('.')
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error('Invalid webhook')
  let header
  try { header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) }
  catch { throw new Error('Invalid webhook') }
  if (header.alg !== 'RS256') throw new Error('Invalid webhook algorithm')
  const key = createPublicKey({ key: jwk, format: 'jwk' })
  if (!verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) {
    throw new Error('Invalid webhook signature')
  }
  let payload
  try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) }
  catch { throw new Error('Invalid webhook') }
  if (payload.exp && Date.now() >= payload.exp * 1000) throw new Error('Expired webhook')
  return payload
}

export function verifiedPaymentFields(data, payment, config = tochkaConfig()) {
  if (data?.status !== 'APPROVED' ||
      data?.operationId !== payment.operation_id ||
      data?.paymentLinkId !== payment.payment_link_id ||
      data?.merchantId !== config.merchantId ||
      data?.customerCode !== config.customerCode ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(data?.amount)) ||
      Number(data.amount) !== Number(payment.amount)) return null
  return { method: ['card', 'sbp'].includes(data.paymentType) ? data.paymentType : null }
}

let cachedKey
let keyExpires = 0
export async function bankPublicKey(fetchImpl = fetch) {
  if (cachedKey && Date.now() < keyExpires) return cachedKey
  const response = await fetchImpl(TOCHKA_KEY_URL, { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error('Bank public key unavailable')
  const key = await response.json()
  if (key.kty !== 'RSA' || !key.n || !key.e) throw new Error('Invalid bank public key')
  cachedKey = key
  keyExpires = Date.now() + 60 * 60 * 1000
  return key
}
