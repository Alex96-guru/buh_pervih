import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { createReceiptPayment, getCustomers, getRetailers, getPaymentOperation, getPaymentOperations, parseVerifiedWebhook, receiptItem, receiptPaymentBody, tochkaConfig, verifiedPaymentFields } from '../server/tochka/client.mjs'
import { controlOrderAllowed, controlPurchaseAllowed, instructionPaymentAvailable, instructionPaymentsOpen, orderPaymentAvailable, orderPaymentsOpen } from '../server/tochka/availability.mjs'

test('payment switches are independent and control mode requires an admin and fixed email', () => {
  const env = { TOCHKA_PAYMENTS_ENABLED: 'true', TOCHKA_ORDER_PAYMENTS_ENABLED: 'false',
    TOCHKA_INSTRUCTION_PAYMENTS_ENABLED: 'false', TOCHKA_CONTROL_PURCHASE_ENABLED: 'true',
    TOCHKA_CONTROL_EMAIL: 'owner@example.test' }
  assert.equal(orderPaymentsOpen(env), false)
  assert.equal(instructionPaymentsOpen(env), false)
  assert.equal(instructionPaymentAvailable(null, undefined, env), false)
  assert.equal(controlPurchaseAllowed({ role: 'client' }, 'owner@example.test', env), false)
  assert.equal(controlPurchaseAllowed({ role: 'admin' }, 'other@example.test', env), false)
  assert.equal(controlPurchaseAllowed({ role: 'admin' }, 'OWNER@example.test', env), true)
  assert.equal(instructionPaymentAvailable({ role: 'admin' }, undefined, env), true)
  assert.equal(orderPaymentsOpen({ ...env, TOCHKA_ORDER_PAYMENTS_ENABLED: 'true' }), true)
  assert.equal(instructionPaymentsOpen({ ...env, TOCHKA_INSTRUCTION_PAYMENTS_ENABLED: 'true' }), true)
  assert.equal(controlPurchaseAllowed({ role: 'admin' }, 'owner@example.test',
    { ...env, TOCHKA_INSTRUCTION_PAYMENTS_ENABLED: 'true' }), false)
  assert.equal(instructionPaymentAvailable({ role: 'admin' }, undefined,
    { ...env, TOCHKA_PAYMENTS_ENABLED: 'false' }), false)
})

test('one-order control payment is limited to its owner and exact order ID', () => {
  const id = '1c87d407-2022-4c64-9e90-daa22015117d'
  const order = { id, user_id: 'client-1' }
  const owner = { id: 'client-1', role: 'client', client_type: 'person' }
  const env = { TOCHKA_PAYMENTS_ENABLED: 'true', TOCHKA_ORDER_PAYMENTS_ENABLED: 'false',
    TOCHKA_CONTROL_ORDER_ENABLED: 'true', TOCHKA_CONTROL_ORDER_ID: id }
  assert.equal(orderPaymentAvailable(owner, order, env), true)
  assert.equal(controlOrderAllowed({ id: 'client-2', role: 'client' }, order, env), false)
  assert.equal(controlOrderAllowed({ id: 'client-1', role: 'admin' }, order, env), false)
  assert.equal(controlOrderAllowed(owner, { ...order, id: '692d9532-5979-4105-af8d-fd62b5f27e18' }, env), false)
  assert.equal(controlOrderAllowed(owner, order, { ...env, TOCHKA_PAYMENTS_ENABLED: 'false' }), false)
  assert.equal(controlOrderAllowed(owner, order, { ...env, TOCHKA_CONTROL_ORDER_ID: 'not-a-uuid' }), false)
  assert.equal(controlOrderAllowed(owner, order, { ...env, TOCHKA_ORDER_PAYMENTS_ENABLED: 'true' }), false)
  assert.equal(orderPaymentAvailable(owner, order, { ...env, TOCHKA_ORDER_PAYMENTS_ENABLED: 'true' }), true)
  for (const clientType of ['ip', 'ooo']) {
    assert.equal(orderPaymentAvailable({ ...owner, client_type: clientType }, order,
      { ...env, TOCHKA_ORDER_PAYMENTS_ENABLED: 'true' }), false)
  }
  assert.equal(orderPaymentAvailable(owner, { ...order, user_id: 'client-2' },
    { ...env, TOCHKA_ORDER_PAYMENTS_ENABLED: 'true' }), false)
})
import { checkAccessibleAccounts, discoverBankIdentity, verifyAccessibleAccounts, verifyBankIdentity } from '../server/tochka/identity.mjs'
import { operationMatchesPayment } from '../server/tochka/payments.mjs'
import { sendRecoveryEmail } from '../server/instructions/email.mjs'
import { assessPermissions, checkGrantedPermissions } from '../server/tochka/permissions.mjs'

test('payments stay disabled by default and require HTTPS', () => {
  assert.equal(tochkaConfig({}).enabled, false)
  assert.throws(() => tochkaConfig({ TOCHKA_API_BASE_URL: 'http://example.test' }))
})

test('receipt uses database-sized totals and explicit tax parameters', () => {
  const item = receiptItem('Бухгалтерская услуга', 250)
  const body = receiptPaymentBody({ customerCode: '300000092', merchantId: '200000000001056',
    amount: 250, email: 'buyer@example.test', items: [item], paymentLinkId: 'o-test',
    redirectUrl: 'https://example.test/payment/success', failRedirectUrl: 'https://example.test/payment/fail' })
  assert.equal(body.Data.taxSystemCode, 'usn_income')
  assert.equal(body.Data.Items[0].vatType, 'none')
  assert.equal(body.Data.Items[0].paymentMethod, 'full_payment')
  assert.throws(() => receiptPaymentBody({ ...body.Data, amount: 1, items: [item], email: 'buyer@example.test' }))
})

test('webhook rejects invalid signature and algorithm', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = publicKey.export({ format: 'jwk' })
  const payload = { webhookType: 'acquiringInternetPayment', status: 'APPROVED' }
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const data = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(payload)}`
  const jwt = `${data}.${sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url')}`
  assert.deepEqual(parseVerifiedWebhook(jwt, jwk), payload)
  assert.throws(() => parseVerifiedWebhook(`${data}.AAAA`, jwk))
  assert.throws(() => parseVerifiedWebhook(`${encode({ alg: 'none' })}.${encode(payload)}.AAAA`, jwk))
})

test('bank confirmation must match operation, link, merchant, customer and amount', () => {
  const payment = { operation_id: 'op-1', payment_link_id: 'bp-1', amount: '250.00' }
  const config = { merchantId: '200000000001056', customerCode: '300000092' }
  const data = { status: 'APPROVED', operationId: 'op-1', paymentLinkId: 'bp-1',
    merchantId: config.merchantId, customerCode: config.customerCode, amount: '250.00', paymentType: 'card' }
  assert.deepEqual(verifiedPaymentFields(data, payment, config), { method: 'card' })
  assert.deepEqual(verifiedPaymentFields({ ...data, amount: 250 }, payment, config), { method: 'card' })
  assert.equal(verifiedPaymentFields({ ...data, amount: 250.001 }, payment, config), null)
  for (const field of ['status', 'operationId', 'paymentLinkId', 'merchantId', 'customerCode', 'amount']) {
    assert.equal(verifiedPaymentFields({ ...data, [field]: 'wrong' }, payment, config), null)
  }
})

test('mock bank API covers identity, receipt creation, list and operation status', async () => {
  const config = { ...tochkaConfig({ TOCHKA_API_BASE_URL: 'https://bank.example.test/uapi' }),
    token: 'test-token', customerCode: '300000092', merchantId: '200000000001056' }
  const customer = { customerCode: config.customerCode, customerType: 'Business',
    taxCode: '5981014378',
    fullName: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "ЦЕНТР БУХГАЛТЕРСКОГО ОБСЛУЖИВАНИЯ "БУХГАЛТЕРИЯ ПЕРВЫХ"',
    shortName: 'ООО "ЦБО "БУХГАЛТЕРИЯ ПЕРВЫХ"' }
  const retailer = { customerCode: config.customerCode, merchantId: config.merchantId, status: 'REG', isActive: true }
  const operation = { customerCode: config.customerCode, merchantId: config.merchantId,
    paymentLinkId: 'bp-1', operationId: 'op-1', amount: '250.00', status: 'CREATED', paymentType: 'card' }
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    assert.equal(init.headers.Authorization, 'Bearer test-token')
    let data
    if (url.endsWith('/open-banking/v1.0/customers')) data = { Data: { Customer: [customer] } }
    else if (url.includes('/retailers?')) data = { Data: { Retailer: [retailer] } }
    else if (url.endsWith('/payments_with_receipt')) {
      assert.equal(init.method, 'POST')
      assert.equal(JSON.parse(init.body).Data.Items[0].vatType, 'none')
      data = { Data: { ...operation, paymentLink: 'https://bank.example.test/pay' } }
    } else if (url.includes('/payments?')) data = { Data: { Operation: [operation] }, Meta: { totalPages: 1 } }
    else if (url.endsWith('/payments/op-1')) data = { Data: { Operation: [operation] } }
    else throw new Error('Unexpected bank request')
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  const options = { config, fetchImpl }
  assert.deepEqual(verifyBankIdentity(await getCustomers(options), await getRetailers(config.customerCode, options), config),
    { customerCode: config.customerCode, merchantId: config.merchantId })
  const body = receiptPaymentBody({ customerCode: config.customerCode, merchantId: config.merchantId,
    amount: 250, email: 'buyer@example.test', items: [receiptItem('Услуга', 250)], paymentLinkId: 'bp-1',
    redirectUrl: 'https://site.test/payment/success', failRedirectUrl: 'https://site.test/payment/fail' })
  assert.equal((await createReceiptPayment(body, options)).Data.operationId, 'op-1')
  assert.equal((await getPaymentOperations(config.customerCode, '2026-12-20', '2026-12-22', 1, options)).Data.Operation.length, 1)
  assert.equal((await getPaymentOperation('op-1', options)).Data.Operation[0].status, 'CREATED')
  assert.equal(calls.length, 5)
  assert.equal(operationMatchesPayment(operation, { operation_id: 'op-1', payment_link_id: 'bp-1', amount: '250.00' }, config), true)
  assert.equal(operationMatchesPayment({ ...operation, amount: 250 }, { operation_id: 'op-1', payment_link_id: 'bp-1', amount: '250.00' }, config), true)
  assert.equal(operationMatchesPayment({ ...operation, amount: '249.00' }, { operation_id: 'op-1', payment_link_id: 'bp-1', amount: '250.00' }, config), false)
  assert.deepEqual(verifyBankIdentity({ Data: { Customer: [customer, { customerType: 'Personal' }] } },
    { Data: { Retailer: [retailer] } }, config),
    { customerCode: config.customerCode, merchantId: config.merchantId })
  assert.throws(() => verifyBankIdentity({ Data: { Customer: [customer, { ...customer, customerCode: '300000093' }] } },
    { Data: { Retailer: [retailer] } }, config))
  assert.throws(() => verifyBankIdentity({ Data: { Customer: [{ ...customer, shortName: 'Другая компания' }] } },
    { Data: { Retailer: [retailer] } }, config))
  assert.throws(() => verifyBankIdentity({ Data: { Customer: [customer] } },
    { Data: { Retailer: [{ ...retailer, isActive: false }] } }, config))
})

test('identity discovery accepts personal customer metadata but stops before retailer lookup on foreign business', async () => {
  const config = { baseUrl: 'https://bank.example.test/uapi', token: 'test-token' }
  const customer = { customerCode: '300000092', customerType: 'Business', taxCode: '5981014378',
    fullName: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "ЦЕНТР БУХГАЛТЕРСКОГО ОБСЛУЖИВАНИЯ "БУХГАЛТЕРИЯ ПЕРВЫХ"',
    shortName: 'ООО "ЦБО "БУХГАЛТЕРИЯ ПЕРВЫХ"' }
  let retailerCalls = 0
  const fetchImpl = async (url) => {
    if (url.endsWith('/customers')) return Response.json({ Data: { Customer: [customer] } })
    retailerCalls++
    return Response.json({ Data: { Retailer: [{ customerCode: customer.customerCode,
      merchantId: '200000000001056', status: 'REG', isActive: true }] } })
  }
  assert.deepEqual(await discoverBankIdentity({ config, fetchImpl }),
    { customerCode: '300000092', merchantId: '200000000001056' })
  assert.equal(retailerCalls, 1)
  const personalFetch = async (url) => {
    if (url.endsWith('/customers')) return Response.json({ Data: { Customer: [customer, { customerType: 'Personal' }] } })
    retailerCalls++
    return Response.json({ Data: { Retailer: [{ customerCode: customer.customerCode,
      merchantId: '200000000001056', status: 'REG', isActive: true }] } })
  }
  assert.deepEqual(await discoverBankIdentity({ config, fetchImpl: personalFetch }),
    { customerCode: '300000092', merchantId: '200000000001056' })
  assert.equal(retailerCalls, 2)
  const foreignFetch = async (url) => {
    if (url.endsWith('/customers')) return Response.json({ Data: { Customer: [customer, { ...customer, customerCode: '300000093' }] } })
    retailerCalls++
    throw new Error('Retailers must not be queried')
  }
  await assert.rejects(() => discoverBankIdentity({ config, fetchImpl: foreignFetch }))
  assert.equal(retailerCalls, 2)
})

test('account preflight accepts only one complete page of target business accounts', async () => {
  const target = '300000092'
  const response = { Data: { Account: [{ customerCode: target, accountType: 'Business' }] },
    Meta: { totalPages: 1 } }
  assert.equal(verifyAccessibleAccounts(response, target), 1)
  const config = { baseUrl: 'https://bank.example.test/uapi', token: 'test-token', customerCode: target }
  assert.equal(await checkAccessibleAccounts({ config, fetchImpl: async (url) => {
    assert.equal(url, 'https://bank.example.test/uapi/open-banking/v1.0/accounts')
    return Response.json(response)
  } }), 1)
  for (const account of [
    { customerCode: target, accountType: 'Personal' },
    { customerCode: '300000093', accountType: 'Business' },
    { customerCode: target },
  ]) {
    assert.throws(() => verifyAccessibleAccounts({ ...response, Data: { Account: [account] } }, target))
  }
  assert.throws(() => verifyAccessibleAccounts({ ...response, Meta: { totalPages: 2 } }, target))
})

test('recovery email sends only to configured recipient through mail API', async () => {
  let sent
  await sendRecoveryEmail('buyer@example.test', 'token', { env: {
    MAIL_PROVIDER: 'unisender_go', UNISENDER_GO_API_KEY: 'test-key',
    UNISENDER_GO_TRACK_LINKS_DISABLED: 'true',
    MAIL_FROM: 'noreply@example.test', APP_ORIGIN: 'https://site.test',
  }, fetchImpl: async (url, init) => {
    assert.equal(url, 'https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json')
    assert.equal(init.headers['X-API-KEY'], 'test-key')
    sent = JSON.parse(init.body)
    return Response.json({ status: 'success', emails: ['buyer@example.test'], job_id: 'mail-1' })
  } })
  assert.deepEqual(sent.message.recipients, [{ email: 'buyer@example.test' }])
  assert.equal(sent.message.track_links, 0)
  assert.match(sent.message.body.plaintext, /#token=token/)
  await assert.rejects(() => sendRecoveryEmail('buyer@example.test', 'token', { env: {} }))
  await assert.rejects(() => sendRecoveryEmail('buyer@example.test', 'token', {
    env: { MAIL_PROVIDER: 'unisender_go', UNISENDER_GO_API_KEY: 'test-key',
      UNISENDER_GO_TRACK_LINKS_DISABLED: 'true', MAIL_FROM: 'noreply@example.test', APP_ORIGIN: 'https://site.test' },
    fetchImpl: async () => Response.json({ status: 'success', failed_emails: { 'buyer@example.test': 'unsubscribed' } }),
  }), /recipient was not accepted/)
})

test('granted permissions reject outgoing transfer rights', () => {
  const config = { customerCode: '300000092', clientId: 'site-client' }
  const access = assessPermissions([{ status: 'Authorised', isValid: true, ...config,
    permissions: ['ReadCustomerData', 'ReadAcquiringData', 'MakeAcquiringOperation', 'CreatePaymentOrder'] }], config)
  assert.deepEqual(access.missing, [])
  assert.deepEqual(access.forbidden, ['CreatePaymentOrder'])
  assert.equal(access.hasWebhookPermission, false)
})

test('personal customer metadata does not imply account access, but account or transfer permissions are blocked', () => {
  const config = { customerCode: '300000092', clientId: 'site-client' }
  const target = { status: 'Authorised', isValid: true, ...config,
    permissions: ['ReadCustomerData', 'ReadAcquiringData', 'MakeAcquiringOperation'] }
  const personal = { ...target, customerCode: '300000091', permissions: ['ReadCustomerData'] }
  const limited = assessPermissions([target, personal], config)
  assert.deepEqual(limited.missing, [])
  assert.deepEqual(limited.unexpected, [])
  assert.equal(limited.nonTargetPermissions, false)
  const accountAccess = assessPermissions([target, { ...personal, permissions: ['ReadCustomerData', 'ReadAccountsBasic'] }], config)
  assert.deepEqual(accountAccess.unexpected, [])
  assert.equal(accountAccess.nonTargetPermissions, true)
  const targetAccounts = assessPermissions([{ ...target, permissions: [...target.permissions, 'ReadAccountsBasic', 'ReadAccountsDetail'] }, personal], config)
  assert.equal(targetAccounts.hasBusinessAccountRead, true)
  assert.equal(targetAccounts.nonTargetPermissions, false)
  assert.deepEqual(targetAccounts.unexpected, [])
  const transferAccess = assessPermissions([target, { ...personal, permissions: ['CreatePaymentOrder'] }], config)
  assert.deepEqual(transferAccess.forbidden, ['CreatePaymentOrder'])
})

test('permission preflight reads parent and child consent responses', async () => {
  const config = { baseUrl: 'https://bank.example.test/uapi', token: 'test-token',
    customerCode: '300000092', clientId: 'site-client' }
  const fetchImpl = async (url) => Response.json(url.endsWith('/consents')
    ? { Data: { Consent: [{ consentId: 'parent-1' }] } }
    : { Data: { Consent: [{ status: 'Authorised', isValid: true, customerCode: config.customerCode,
      clientId: config.clientId, permissions: ['ReadCustomerData', 'ReadAcquiringData', 'MakeAcquiringOperation'] }] } })
  const access = await checkGrantedPermissions({ config, fetchImpl })
  assert.deepEqual(access.missing, [])
  assert.deepEqual(access.forbidden, [])
})
