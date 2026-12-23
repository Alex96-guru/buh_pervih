import 'dotenv/config'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:net'
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import pg from 'pg'
import nodemailer from 'nodemailer'

const databaseUrl = process.env.DATABASE_URL
const localDb = databaseUrl && ['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname)
const hash = (value) => createHash('sha256').update(value).digest('hex')

async function portAvailable() {
  const socket = createServer()
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

test('mocked bank: order, guest purchase, webhook, recovery and guarded download', {
  skip: !localDb && 'Requires local PostgreSQL', timeout: 90000,
}, async () => {
  const schema = `tochka_test_${randomBytes(6).toString('hex')}`
  const adminDb = new pg.Pool({ connectionString: databaseUrl })
  await adminDb.query(`CREATE SCHEMA ${schema}`)
  const testUrl = new URL(databaseUrl)
  testUrl.searchParams.set('options', `-csearch_path=${schema}`)
  const db = new pg.Pool({ connectionString: testUrl.toString() })
  const port = await portAvailable()
  const base = `http://127.0.0.1:${port}`
  const origin = 'https://site.test'
  const customerCode = '300000092'
  const merchantId = '200000000001056'
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = publicKey.export({ format: 'jwk' })
  const operations = new Map()
  const emails = []
  const mailDir = await mkdtemp(join(tmpdir(), 'buh-bank-smtp-'))
  const mailCredential = join(mailDir, 'smtp-password')
  await writeFile(mailCredential, 'mock-smtp-password', { mode: 0o600 })
  let loseCreateResponse = false
  let listUnavailable = false
  const originalFetch = globalThis.fetch
  const originalCreateTransport = nodemailer.createTransport
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      emails.push(message)
      return { accepted: [message.to], rejected: [], messageId: `mock-${emails.length}` }
    },
    close() {},
  })
  let app
  process.env.DATABASE_URL = testUrl.toString()
  process.env.APP_ORIGIN = origin
  process.env.PORT = String(port)
  process.env.NODE_ENV = 'test'
  process.env.TOCHKA_PAYMENTS_ENABLED = 'true'
  process.env.TOCHKA_ORDER_PAYMENTS_ENABLED = 'true'
  process.env.TOCHKA_CONTROL_ORDER_ENABLED = 'false'
  process.env.TOCHKA_CONTROL_ORDER_ID = ''
  process.env.TOCHKA_INSTRUCTION_PAYMENTS_ENABLED = 'true'
  process.env.TOCHKA_JWT_TOKEN = 'mock-token'
  process.env.TOCHKA_CLIENT_ID = 'mock-client'
  process.env.TOCHKA_CUSTOMER_CODE = customerCode
  process.env.TOCHKA_MERCHANT_ID = merchantId
  process.env.TOCHKA_API_BASE_URL = 'https://bank.mock/uapi'
  process.env.MAIL_PROVIDER = 'smtp'
  process.env.MAIL_DELIVERY_ENABLED = 'true'
  process.env.SMTP_HOST = 'smtp.yandex.ru'
  process.env.SMTP_PORT = '465'
  process.env.SMTP_SECURE = 'true'
  process.env.SMTP_USER = 'Buhpervih@yandex.ru'
  process.env.SMTP_PASSWORD_FILE = mailCredential
  process.env.MAIL_FROM = 'Бухгалтерия Первых <Buhpervih@yandex.ru>'
  process.env.OLGA_NOTIFICATION_EMAIL = 'olga@example.test'
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    if (url.startsWith(base)) return originalFetch(input, init)
    if (url === 'https://enter.tochka.com/doc/openapi/static/keys/public') return Response.json(jwk)
    assert.ok(url.startsWith('https://bank.mock/uapi/'))
    assert.equal(init.headers.Authorization, 'Bearer mock-token')
    if (url.endsWith('/open-banking/v1.0/customers')) return Response.json({ Data: { Customer: [{
      customerCode, customerType: 'Business', taxCode: '5981014378',
      fullName: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "ЦЕНТР БУХГАЛТЕРСКОГО ОБСЛУЖИВАНИЯ "БУХГАЛТЕРИЯ ПЕРВЫХ"',
      shortName: 'ООО "ЦБО "БУХГАЛТЕРИЯ ПЕРВЫХ"',
    }] } })
    if (url.includes('/retailers?')) return Response.json({ Data: { Retailer: [{ customerCode, merchantId, status: 'REG', isActive: true }] } })
    if (url.endsWith('/payments_with_receipt')) {
      const body = JSON.parse(init.body).Data
      assert.equal(body.taxSystemCode, 'usn_income')
      assert.equal(body.Items[0].vatType, 'none')
      assert.equal(body.Items[0].paymentMethod, 'full_payment')
      const operationId = `operation-${operations.size + 1}`
      const operation = { operationId, customerCode, merchantId, paymentLinkId: body.paymentLinkId,
        amount: body.amount, status: 'CREATED', paymentType: 'card', paymentLink: `https://bank.mock/pay/${operationId}` }
      operations.set(operationId, operation)
      if (loseCreateResponse) { loseCreateResponse = false; throw new Error('simulated network timeout') }
      return Response.json({ Data: operation })
    }
    if (url.includes('/payments?')) {
      if (listUnavailable) throw new Error('simulated bank outage')
      return Response.json({ Data: { Operation: [...operations.values()].map((item) =>
        ({ ...item, amount: Number(item.amount) })) }, Meta: { totalPages: 1 } })
    }
    const operationId = url.split('/').at(-1)
    if (operations.has(operationId)) return Response.json({ Data: { Operation: [
      { ...operations.get(operationId), amount: Number(operations.get(operationId).amount) },
    ] } })
    throw new Error(`Unexpected mocked bank URL ${url}`)
  }
  const call = async (path, { method = 'GET', body, cookie, headers = {} } = {}) => {
    const response = await originalFetch(`${base}${path}`, { method,
      headers: { ...(method !== 'GET' ? { Origin: origin } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined })
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text()
    return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers }
  }
  try {
    app = await import('../server/index.mjs')
    let ready = false
    for (let i = 0; i < 100; i++) {
      try { if ((await call('/api/health')).status === 200) { ready = true; break } } catch { /* start */ }
      await delay(50)
    }
    assert.ok(ready)
    const account = await call('/api/auth/register', { method: 'POST', body: {
      fullName: 'Test Buyer', email: 'buyer@example.test', phone: '79005554444',
      password: 'safe-password-123', clientType: 'person',
    } })
    assert.equal(account.status, 201)
    await db.query("UPDATE users SET email_verified_at = now() WHERE email = 'buyer@example.test'")
    const cookie = (await call('/api/auth/login', { method: 'POST', body: { login: 'buyer@example.test', password: 'safe-password-123' } })).cookie
    const user = (await db.query("SELECT id FROM users WHERE email = 'buyer@example.test'")).rows[0]
    const service = (await db.query("SELECT id, slug, title, price FROM services WHERE kind = 'service' LIMIT 1")).rows[0]
    for (const clientType of ['ip', 'ooo']) {
      const email = `${clientType}@example.test`
      assert.equal((await call('/api/auth/register', { method: 'POST', body: {
        fullName: 'Business Buyer', email, phone: clientType === 'ip' ? '79005554445' : '79005554446',
        password: 'safe-password-123', clientType,
        companyName: 'Test Company', inn: clientType === 'ip' ? '123456789012' : '1234567890',
      } })).status, 201)
      await db.query('UPDATE users SET email_verified_at = now() WHERE email = $1', [email])
      const businessCookie = (await call('/api/auth/login', { method: 'POST',
        body: { login: email, password: 'safe-password-123' } })).cookie
      const businessUser = (await db.query('SELECT id FROM users WHERE email = $1', [email])).rows[0]
      const businessOrder = (await db.query(`INSERT INTO orders (user_id, service_id, service_slug, service_title,
        price, amount, comment, status, final_amount) VALUES ($1,$2,$3,$4,$5,250,'','awaiting_payment',250) RETURNING id`,
      [businessUser.id, service.id, service.slug, service.title, service.price])).rows[0]
      assert.equal((await call(`/api/orders/payment-config?orderId=${businessOrder.id}`, { cookie: businessCookie })).data.enabled, false)
      assert.equal((await call(`/api/orders/${businessOrder.id}/pay`, { method: 'POST', cookie: businessCookie })).status, 503)
      assert.equal(operations.size, 0)
    }
    const order = (await db.query(`INSERT INTO orders (user_id, service_id, service_slug, service_title,
      price, amount, comment, status, final_amount) VALUES ($1,$2,$3,$4,$5,250,'','awaiting_payment',250) RETURNING id`,
    [user.id, service.id, service.slug, service.title, service.price])).rows[0]
    assert.equal((await call(`/api/orders/${order.id}/payment`, { cookie })).data.order.status, 'awaiting_payment')
    const started = await call(`/api/orders/${order.id}/pay`, { method: 'POST', cookie, body: { method: 'card', amount: 1 } })
    assert.equal(started.status, 200)
    assert.equal(operations.size, 1)
    assert.equal((await call(`/api/orders/${order.id}/pay`, { method: 'POST', cookie, body: { method: 'card' } })).status, 200)
    assert.equal(operations.size, 1)
    assert.equal((await call('/payment/success?order=' + order.id)).status, 200)
    assert.equal((await db.query('SELECT status FROM orders WHERE id=$1', [order.id])).rows[0].status, 'awaiting_payment')
    const operation = [...operations.values()][0]
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const jwtFor = (payload) => {
      const data = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(payload)}`
      return `${data}.${sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url')}`
    }
    const postWebhook = (jwt) => originalFetch(`${base}/api/webhooks/tochka`, {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: jwt,
    })
    assert.equal((await postWebhook(jwtFor({ ...operation, status: 'APPROVED', amount: '251.00', webhookType: 'acquiringInternetPayment' }))).status, 200)
    assert.equal((await db.query('SELECT status FROM orders WHERE id=$1', [order.id])).rows[0].status, 'awaiting_payment')
    assert.equal((await postWebhook('bad.jwt.value')).status, 401)
    assert.equal((await postWebhook(jwtFor({ ...operation, status: 'APPROVED', webhookType: 'acquiringInternetPayment' }))).status, 200)
    assert.equal((await postWebhook(jwtFor({ ...operation, status: 'APPROVED', webhookType: 'acquiringInternetPayment' }))).status, 200)
    assert.equal((await db.query('SELECT status FROM orders WHERE id=$1', [order.id])).rows[0].status, 'paid')
    const another = await call('/api/auth/register', { method: 'POST', body: {
      fullName: 'Another Buyer', email: 'another@example.test', phone: '79005553333',
      password: 'safe-password-123', clientType: 'person',
    } })
    assert.equal(another.status, 201)
    await db.query("UPDATE users SET email_verified_at = now() WHERE email = 'another@example.test'")
    another.cookie = (await call('/api/auth/login', { method: 'POST', body: { login: 'another@example.test', password: 'safe-password-123' } })).cookie
    assert.equal((await call(`/api/orders/${order.id}`, { cookie: another.cookie })).status, 404)
    assert.equal((await postWebhook(jwtFor({ ...operation, operationId: 'unknown', status: 'APPROVED', webhookType: 'acquiringInternetPayment' }))).status, 200)

    const insertOrder = async () => (await db.query(`INSERT INTO orders (user_id, service_id, service_slug, service_title,
      price, amount, comment, status, final_amount) VALUES ($1,$2,$3,$4,$5,250,'','awaiting_payment',250) RETURNING id`,
    [user.id, service.id, service.slug, service.title, service.price])).rows[0]
    const timeoutOrder = await insertOrder()
    loseCreateResponse = true
    assert.equal((await call(`/api/orders/${timeoutOrder.id}/pay`, { method: 'POST', cookie, body: { method: 'card' } })).status, 500)
    assert.equal(operations.size, 2)
    assert.equal((await call(`/api/orders/${timeoutOrder.id}/pay`, { method: 'POST', cookie, body: { method: 'card' } })).status, 200)
    assert.equal(operations.size, 2)
    const outageOrder = await insertOrder()
    loseCreateResponse = true
    assert.equal((await call(`/api/orders/${outageOrder.id}/pay`, { method: 'POST', cookie, body: { method: 'card' } })).status, 500)
    listUnavailable = true
    assert.equal((await call(`/api/orders/${outageOrder.id}/pay`, { method: 'POST', cookie, body: { method: 'card' } })).status, 500)
    assert.equal(operations.size, 3)
    listUnavailable = false
    const admin = await call('/api/auth/register', { method: 'POST', body: {
      fullName: 'Admin User', email: 'admin@example.test', phone: '79005556666',
      password: 'safe-password-123', clientType: 'person',
    } })
    assert.equal(admin.status, 201)
    await db.query("UPDATE users SET role='admin', email_verified_at=now() WHERE email='admin@example.test'")
    admin.cookie = (await call('/api/auth/login', { method: 'POST', body: { login: 'admin@example.test', password: 'safe-password-123' } })).cookie
    const outagePayment = (await db.query('SELECT id FROM tochka_payments WHERE order_id=$1', [outageOrder.id])).rows[0]
    assert.equal((await call(`/api/admin/payments/${outagePayment.id}/reconcile`, { method: 'POST', cookie: admin.cookie,
      body: { operationId: 'operation-3' } })).status, 200)
    assert.equal((await call('/api/admin/payments', { cookie: another.cookie })).status, 404)
    operations.get('operation-2').status = 'APPROVED'
    assert.equal((await call(`/api/orders/${timeoutOrder.id}/payment`, { cookie })).data.order.status, 'paid')
    operations.get('operation-3').status = 'EXPIRED'
    assert.equal((await call(`/api/orders/${outageOrder.id}/payment`, { cookie })).data.payment.status, 'EXPIRED')
    assert.equal((await call(`/api/orders/${outageOrder.id}/pay`, { method: 'POST', cookie,
      body: { method: 'card' } })).status, 200)
    assert.equal(operations.size, 4)
    const absentOrder = await insertOrder()
    const absentPayment = (await db.query(`INSERT INTO tochka_payments
      (order_id,payment_link_id,amount,status,created_at)
      VALUES ($1,'bp-absent',250,'uncertain',now()-interval '9 days') RETURNING id`, [absentOrder.id])).rows[0]
    assert.equal((await call(`/api/admin/payments/${absentPayment.id}/close-uncertain`, { method: 'POST', cookie: admin.cookie,
      body: { confirm: true } })).status, 200)
    assert.equal((await call(`/api/orders/${absentOrder.id}/pay`, { method: 'POST', cookie,
      body: { method: 'card' } })).status, 200)
    assert.equal(operations.size, 5)

    const docx = await readFile('tests/fixtures/sample.docx')
    const file = (await db.query(`INSERT INTO instruction_files (name,size_bytes,data,uploaded_by)
      VALUES ('sample.docx',$1,$2,$3) RETURNING id`, [docx.length, docx, user.id])).rows[0]
    const accessToken = randomBytes(32).toString('base64url')
    const purchase = (await db.query(`INSERT INTO instruction_purchases
      (instruction_title,file_id,buyer_email,amount,access_token_hash,access_expires_at)
      VALUES ('Инструкция',$1,'buyer@example.test',250,$2,now()+interval '7 days') RETURNING id`,
    [file.id, hash(accessToken)])).rows[0]
    assert.equal((await call(`/api/instruction-purchases/${accessToken}/download-link`, { method: 'POST' })).status, 403)
    const purchasePay = await call(`/api/instruction-purchases/${accessToken}/pay`, { method: 'POST' })
    assert.equal(purchasePay.status, 200)
    const instructionOperation = [...operations.values()].at(-1)
    assert.equal((await postWebhook(jwtFor({ ...instructionOperation, status: 'APPROVED', paymentType: 'sbp', webhookType: 'acquiringInternetPayment' }))).status, 200)
    assert.equal((await call(`/api/instruction-purchases/${accessToken}/payment`)).data.purchase.status, 'paid')
    assert.equal((await db.query('SELECT payment_method FROM instruction_purchases WHERE id=$1', [purchase.id])).rows[0].payment_method, 'sbp')
    const oldDownload = await call(`/api/instruction-purchases/${accessToken}/download-link`, { method: 'POST' })
    assert.equal(oldDownload.status, 200)
    assert.equal((await call('/api/instruction-purchases/recover/request', { method: 'POST', body: { email: 'buyer@example.test' } })).status, 202)
    assert.equal((await call('/api/instruction-purchases/recover/request', { method: 'POST', body: { email: 'missing@example.test' } })).status, 202)
    const recoveryEmails = emails.filter((message) => message.subject.startsWith('Доступ'))
    assert.equal(recoveryEmails.length, 1)
    assert.equal(recoveryEmails[0].to, 'buyer@example.test')
    const recoveryToken = new URL(recoveryEmails[0].text.match(/https:\/\/\S+/)[0]).hash.split('=')[1]
    const completed = await call('/api/instruction-purchases/recover/complete', { method: 'POST', body: { token: recoveryToken } })
    assert.equal(completed.status, 200)
    assert.equal((await call('/api/instruction-purchases/recover/complete', { method: 'POST', body: { token: recoveryToken } })).status, 404)
    const download = await call(`/api/instruction-purchases/${completed.data.accessToken}/download-link`, { method: 'POST' })
    assert.equal(download.status, 200)
    assert.equal((await call(download.data.download.url)).status, 200)
    assert.equal((await call(oldDownload.data.download.url)).status, 404)
    assert.equal((await call(`/api/instruction-purchases/${accessToken}/download-link`, { method: 'POST' })).status, 404)
    process.env.TOCHKA_ORDER_PAYMENTS_ENABLED = 'false'
    process.env.TOCHKA_INSTRUCTION_PAYMENTS_ENABLED = 'false'
    process.env.TOCHKA_CONTROL_PURCHASE_ENABLED = 'true'
    process.env.TOCHKA_CONTROL_EMAIL = 'buyer@example.test'
    assert.equal((await call('/api/orders/payment-config', { cookie })).data.enabled, false)
    assert.equal((await call('/api/instruction-purchases/config')).data.paymentsEnabled, false)
    assert.equal((await call('/api/instruction-purchases/config', { cookie: another.cookie })).data.paymentsEnabled, false)
    assert.equal((await call('/api/instruction-purchases/config', { cookie: admin.cookie })).data.paymentsEnabled, true)
    const controlService = (await db.query(`INSERT INTO services
      (slug,group_id,title,price,kind,price_amount,instruction_file_id)
      VALUES ('control-instruction','instructions','Control instruction','250', 'instruction',250,$1) RETURNING slug`,
    [file.id])).rows[0]
    assert.equal((await call('/api/instruction-purchases', { method: 'POST',
      body: { slug: controlService.slug, email: 'buyer@example.test' } })).status, 503)
    assert.equal((await call('/api/instruction-purchases', { method: 'POST', cookie: admin.cookie,
      body: { slug: controlService.slug, email: 'other@example.test' } })).status, 403)
    const controlPurchase = await call('/api/instruction-purchases', { method: 'POST', cookie: admin.cookie,
      body: { slug: controlService.slug, email: 'buyer@example.test' } })
    assert.equal(controlPurchase.status, 201)
    assert.equal((await call(`/api/instruction-purchases/${controlPurchase.data.accessToken}/pay`,
      { method: 'POST' })).status, 503)
    const operationCount = operations.size
    assert.equal((await call(`/api/orders/${absentOrder.id}/pay`, { method: 'POST', cookie })).status, 503)
    assert.equal(operations.size, operationCount)
    assert.equal((await call(`/api/instruction-purchases/${controlPurchase.data.accessToken}/pay`,
      { method: 'POST', cookie: admin.cookie })).status, 200)
    assert.equal(operations.size, operationCount + 1)
    const controlOperation = [...operations.values()].at(-1)
    const restrictedOrder = await insertOrder()
    const otherOwnOrder = await insertOrder()
    process.env.TOCHKA_CONTROL_ORDER_ENABLED = 'true'
    process.env.TOCHKA_CONTROL_ORDER_ID = restrictedOrder.id
    assert.equal((await call(`/api/orders/payment-config?orderId=${restrictedOrder.id}`, { cookie })).data.enabled, true)
    assert.equal((await call(`/api/orders/payment-config?orderId=${otherOwnOrder.id}`, { cookie })).data.enabled, false)
    assert.equal((await call(`/api/orders/payment-config?orderId=${restrictedOrder.id}`, { cookie: another.cookie })).data.enabled, false)
    assert.equal((await call(`/api/orders/${restrictedOrder.id}/pay`, { method: 'POST', cookie: another.cookie })).status, 404)
    assert.equal((await call(`/api/orders/${otherOwnOrder.id}/pay`, { method: 'POST', cookie })).status, 503)
    const beforeRestrictedPayment = operations.size
    assert.equal((await call(`/api/orders/${restrictedOrder.id}/pay`, { method: 'POST', cookie,
      body: { amount: 1 } })).status, 200)
    assert.equal((await call(`/api/orders/${restrictedOrder.id}/pay`, { method: 'POST', cookie })).status, 200)
    assert.equal(operations.size, beforeRestrictedPayment + 1)
    const restrictedOperation = [...operations.values()].at(-1)
    assert.equal(restrictedOperation.amount, '250.00')
    process.env.TOCHKA_CONTROL_ORDER_ENABLED = 'false'
    assert.equal((await call(`/api/orders/payment-config?orderId=${restrictedOrder.id}`, { cookie })).data.enabled, false)
    process.env.TOCHKA_PAYMENTS_ENABLED = 'false'
    assert.equal((await call('/api/instruction-purchases/config', { cookie: admin.cookie })).data.paymentsEnabled, false)
    assert.equal((await postWebhook(jwtFor({ ...controlOperation, status: 'APPROVED',
      webhookType: 'acquiringInternetPayment' }))).status, 200)
    assert.equal((await call(`/api/instruction-purchases/${controlPurchase.data.accessToken}/payment`)).data.purchase.status, 'paid')
    assert.equal((await postWebhook(jwtFor({ ...restrictedOperation, status: 'APPROVED',
      webhookType: 'acquiringInternetPayment' }))).status, 200)
    assert.equal((await call(`/api/orders/${restrictedOrder.id}/payment`, { cookie })).data.order.status, 'paid')
    const { processMailOutbox } = await import('../server/mail/outbox.mjs')
    const notifications = []
    assert.equal(await processMailOutbox({ db, send: async () => { throw new Error('mock outage') } }), true)
    assert.equal((await db.query('SELECT count(*)::int AS n FROM mail_outbox WHERE attempts = 1 AND sent_at IS NULL')).rows[0].n, 1)
    await db.query('UPDATE mail_outbox SET next_attempt_at = now() WHERE attempts = 1 AND sent_at IS NULL')
    for (let i = 0; i < 50 && await processMailOutbox({ db, send: async (message) => { notifications.push(message) } }); i += 1) {}
    assert.ok(notifications.some((message) => message.to === 'olga@example.test' && message.subject.includes('Новая заявка')))
    assert.ok(notifications.some((message) => message.to === 'buyer@example.test' && message.text.includes('оплачен')))
    const successPage = await call('/payment/success?order=' + order.id)
    const failPage = await call('/payment/fail?order=' + order.id)
    assert.equal(successPage.status, 200)
    assert.equal(failPage.status, 200)
    assert.match(successPage.headers.get('x-robots-tag'), /noindex/)
    assert.match(failPage.headers.get('x-robots-tag'), /noindex/)
  } finally {
    nodemailer.createTransport = originalCreateTransport
    await unlink(mailCredential)
    await rmdir(mailDir)
    if (app) await new Promise((resolve) => app.server.close(resolve))
    const { pool } = await import('../server/db/pool.mjs')
    await pool.end()
    await db.end()
    await adminDb.query(`DROP SCHEMA ${schema} CASCADE`)
    await adminDb.end()
    globalThis.fetch = originalFetch
  }
})
