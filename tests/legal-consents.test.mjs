import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import pg from 'pg'
import nodemailer from 'nodemailer'
import { hashPassword } from '../server/auth/passwords.mjs'

const databaseUrl = process.env.DATABASE_URL
const localDb = databaseUrl && ['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname)
const selections = { personalData: true, publicOffer: true }

test('legal consents are explicit, versioned and linked to each action', {
  skip: !localDb && 'Requires local PostgreSQL', timeout: 90_000,
}, async () => {
  const schema = `legal_test_${randomBytes(6).toString('hex')}`
  const adminDb = new pg.Pool({ connectionString: databaseUrl })
  await adminDb.query(`CREATE SCHEMA ${schema}`)
  const testUrl = new URL(databaseUrl)
  testUrl.searchParams.set('options', `-csearch_path=${schema}`)
  const db = new pg.Pool({ connectionString: testUrl.toString() })
  const socket = createServer()
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const base = `http://127.0.0.1:${port}`
  const origin = 'https://localhost'
  const credentialDir = await mkdtemp(join(tmpdir(), 'buh-legal-'))
  const credential = join(credentialDir, 'smtp-password')
  await writeFile(credential, 'mock-only', { mode: 0o600 })
  const originalTransport = nodemailer.createTransport
  const priorEnv = { ...process.env }
  const emails = []
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      emails.push(message)
      return { accepted: [message.to], rejected: [], messageId: `mock-${emails.length}` }
    }, close() {},
  })
  Object.assign(process.env, {
    DATABASE_URL: testUrl.toString(), APP_ORIGIN: origin, PORT: String(port), NODE_ENV: 'test',
    ENABLE_TEST_PAYMENTS: 'true', LEGAL_CONSENTS_ENABLED: 'true',
    LEGAL_PERSONAL_DATA_VERSION: 'draft-1', LEGAL_PERSONAL_DATA_URL: '/privacy',
    LEGAL_PUBLIC_OFFER_VERSION: 'draft-1', LEGAL_PUBLIC_OFFER_URL: 'https://example.test/offer-v1',
    MAIL_PROVIDER: 'smtp', MAIL_DELIVERY_ENABLED: 'true', MAIL_FROM: 'Бухгалтерия Первых <Buhpervih@yandex.ru>',
    SMTP_HOST: 'smtp.yandex.ru', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_USER: 'Buhpervih@yandex.ru',
    SMTP_PASSWORD_FILE: credential,
  })
  let app
  const call = async (path, body, cookie) => {
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json().catch(() => null),
      cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const registration = (email, phone, consents) => call('/api/auth/register', {
    fullName: 'Test Client', email, phone, password: 'safe-password-123', clientType: 'person', consents,
  })
  try {
    app = await import('../server/index.mjs')
    let ready = false
    for (let i = 0; i < 100; i++) {
      try { if ((await call('/api/health')).status === 200) { ready = true; break } } catch { /* start */ }
      await delay(50)
    }
    assert.ok(ready)
    const config = await call('/api/legal/consents')
    assert.equal(config.status, 200)
    assert.equal(config.data.enabled, true)
    assert.equal(config.data.documents.publicOffer.version, 'draft-1')

    assert.equal((await registration('new@example.test', '79005558871')).status, 400)
    assert.equal((await registration('new@example.test', '79005558871', { personalData: 'true' })).status, 400)
    const registered = await registration('new@example.test', '79005558871', { personalData: true })
    assert.equal(registered.status, 201)
    assert.equal(registered.data.needsEmailVerification, true)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM users WHERE email = 'new@example.test'")).rows[0].n, 1)
    const regConsent = (await db.query("SELECT user_id, consent_type, document_version, document_url, purpose, accepted_at FROM legal_consents WHERE purpose = 'registration'")).rows[0]
    assert.equal(regConsent.consent_type, 'personal_data')
    assert.equal(regConsent.document_version, 'draft-1')
    assert.equal(regConsent.document_url, '/privacy')
    assert.ok(regConsent.user_id && regConsent.accepted_at)

    const legacy = (await db.query(`INSERT INTO users (email, password_hash, full_name, phone, client_type)
      VALUES ('legacy@example.test', $1, 'Legacy', '79005558872', 'person') RETURNING id`,
    [await hashPassword('safe-password-123')])).rows[0]
    const login = await call('/api/auth/login', { login: 'legacy@example.test', password: 'safe-password-123' })
    assert.equal(login.status, 200)
    const cookie = login.cookie
    assert.ok(cookie)
    const service = (await db.query("SELECT slug FROM services WHERE kind = 'service' LIMIT 1")).rows[0]
    assert.equal((await call('/api/orders', { slug: service.slug, comment: '' }, cookie)).status, 400)
    assert.equal((await call('/api/orders', { slug: service.slug, comment: 'Test legal order', consents: { personalData: true } }, cookie)).status, 400)
    const order = await call('/api/orders', { slug: service.slug, comment: 'Test legal order', consents: selections }, cookie)
    assert.equal(order.status, 201)
    const orderConsents = (await db.query("SELECT consent_type, document_version, user_id, order_id FROM legal_consents WHERE purpose = 'order' ORDER BY consent_type")).rows
    assert.deepEqual(orderConsents.map((item) => item.consent_type), ['personal_data', 'public_offer'])
    assert.ok(orderConsents.every((item) => item.order_id === order.data.order.id && item.user_id === legacy.id))

    const file = (await db.query(`INSERT INTO instruction_files (name, size_bytes, data, uploaded_by)
      VALUES ('sample.docx', 1, $1, $2) RETURNING id`, [Buffer.from('x'), legacy.id])).rows[0]
    const instruction = (await db.query(`INSERT INTO services
      (slug, group_id, title, price, kind, price_amount, instruction_file_id)
      VALUES ('legal-test-guide', 'instructions', 'Legal guide', '250 ₽', 'instruction', 250, $1) RETURNING slug`, [file.id])).rows[0]
    assert.equal((await call('/api/instruction-purchases', { slug: instruction.slug, email: 'buyer@example.test' })).status, 400)
    const purchase = await call('/api/instruction-purchases', {
      slug: instruction.slug, email: 'buyer@example.test', consents: selections,
    })
    assert.equal(purchase.status, 201)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM legal_consents WHERE purpose = 'instruction_purchase' AND instruction_purchase_id = $1", [purchase.data.purchase.id])).rows[0].n, 2)
    assert.equal((await call(`/api/instruction-purchases/${purchase.data.accessToken}/test-pay`, { method: 'card' })).status, 400)
    const paid = await call(`/api/instruction-purchases/${purchase.data.accessToken}/test-pay`, { method: 'card', consents: selections })
    assert.equal(paid.status, 200)
    assert.equal(paid.data.purchase.status, 'paid')
    assert.equal((await call(paid.data.download.url)).status, 200)

    assert.equal((await call('/api/instruction-purchases/recover/request', { email: 'buyer@example.test' })).status, 400)
    const recovery = await call('/api/instruction-purchases/recover/request', {
      email: 'buyer@example.test', consents: { personalData: true },
    })
    assert.equal(recovery.status, 202)
    assert.ok(emails.some((item) => item.subject.startsWith('Доступ')))
    const recoveryConsent = (await db.query("SELECT consent_type, instruction_purchase_id FROM legal_consents WHERE purpose = 'instruction_recovery'")).rows[0]
    assert.equal(recoveryConsent.consent_type, 'personal_data')
    assert.equal(recoveryConsent.instruction_purchase_id, purchase.data.purchase.id)

    process.env.LEGAL_PERSONAL_DATA_VERSION = 'draft-2'
    process.env.LEGAL_PERSONAL_DATA_URL = '/privacy-v2'
    const newerOrder = await call('/api/orders', { slug: service.slug, comment: 'Test legal order', consents: selections }, cookie)
    assert.equal(newerOrder.status, 201)
    const versions = (await db.query("SELECT document_version, document_url FROM legal_consents WHERE purpose = 'order' AND consent_type = 'personal_data' ORDER BY accepted_at")).rows
    assert.deepEqual(versions, [
      { document_version: 'draft-1', document_url: '/privacy' },
      { document_version: 'draft-2', document_url: '/privacy-v2' },
    ])

    process.env.LEGAL_PUBLIC_OFFER_URL = ''
    assert.equal((await call('/api/legal/consents')).status, 503)
    assert.equal((await call('/api/orders', { slug: service.slug, comment: 'Test legal order', consents: selections }, cookie)).status, 503)
    process.env.LEGAL_CONSENTS_ENABLED = 'false'
    assert.deepEqual((await call('/api/legal/consents')).data, { enabled: false })
    assert.equal((await call('/api/orders', { slug: service.slug, comment: 'Test legal order' }, cookie)).status, 201)
    assert.equal((await db.query('SELECT count(*)::int AS n FROM legal_consents')).rows[0].n, 10)
  } finally {
    nodemailer.createTransport = originalTransport
    for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env, priorEnv)
    if (app?.server) await new Promise((resolve) => app.server.close(resolve))
    await db.end()
    await adminDb.query(`DROP SCHEMA ${schema} CASCADE`)
    await adminDb.end()
    await rm(credentialDir, { recursive: true, force: true })
  }
})
