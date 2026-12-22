import 'dotenv/config'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import pg from 'pg'
import nodemailer from 'nodemailer'

const databaseUrl = process.env.DATABASE_URL
const localDb = databaseUrl && ['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname)

test('email verification: new account, one-time token, expiry, resend and legacy access', {
  skip: !localDb && 'Requires local PostgreSQL', timeout: 90_000,
}, async () => {
  const schema = `verify_test_${randomBytes(6).toString('hex')}`
  const adminDb = new pg.Pool({ connectionString: databaseUrl })
  await adminDb.query(`CREATE SCHEMA ${schema}`)
  const dbUrl = new URL(databaseUrl)
  dbUrl.searchParams.set('options', `-csearch_path=${schema}`)
  const db = new pg.Pool({ connectionString: dbUrl.toString() })
  const socket = createServer()
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve))
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const base = `http://127.0.0.1:${port}`
  const credentialDir = await mkdtemp(join(tmpdir(), 'buh-verify-'))
  const credential = join(credentialDir, 'smtp-password')
  await writeFile(credential, 'mock-only', { mode: 0o600 })
  const messages = []
  const originalTransport = nodemailer.createTransport
  const priorEnv = { ...process.env }
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      messages.push(message)
      return { accepted: [message.to], rejected: [], messageId: `mock-${messages.length}` }
    },
    close() {},
  })
  Object.assign(process.env, {
    DATABASE_URL: dbUrl.toString(), APP_ORIGIN: base, PORT: String(port), NODE_ENV: 'test',
    MAIL_PROVIDER: 'smtp', MAIL_DELIVERY_ENABLED: 'true', MAIL_FROM: 'Бухгалтерия Первых <Buhpervih@yandex.ru>',
    SMTP_HOST: 'smtp.yandex.ru', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_USER: 'Buhpervih@yandex.ru',
    SMTP_PASSWORD_FILE: credential,
  })
  let app
  const call = async (path, body, cookie) => {
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { Origin: base, 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json().catch(() => null),
      cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const register = (email, phone) => call('/api/auth/register', {
    fullName: 'Test Client', email, phone, password: 'safe-password-123', clientType: 'person',
  })
  const login = (email) => call('/api/auth/login', { login: email, password: 'safe-password-123' })
  const tokenFrom = (message) => message.text.match(/#token=([^\s]+)/)[1]
  try {
    app = await import('../server/index.mjs')
    let ready = false
    for (let i = 0; i < 100; i++) {
      try { if ((await call('/api/health')).status === 200) { ready = true; break } } catch { /* start */ }
      await delay(50)
    }
    assert.ok(ready)

    const created = await register('verify@example.test', '79005558881')
    assert.equal(created.status, 201)
    assert.equal(created.data.needsEmailVerification, true)
    assert.equal(created.data.emailSent, true)
    assert.equal(created.cookie, undefined)
    assert.equal(messages.length, 1)
    assert.match(messages[0].html, /Подтвердить электронную почту/)
    assert.match(messages[0].html, /24 часа/)
    const token = tokenFrom(messages[0])
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    const { rows } = await db.query("SELECT token_hash, expires_at, used_at FROM user_tokens WHERE purpose='email_verify'")
    assert.equal(rows[0].token_hash, createHash('sha256').update(token).digest('hex'))
    assert.notEqual(rows[0].token_hash, token)
    assert.equal(rows[0].used_at, null)
    assert.ok(new Date(rows[0].expires_at).getTime() - Date.now() > 23 * 60 * 60 * 1000)
    assert.equal((await login('verify@example.test')).status, 403)
    assert.equal((await call('/api/auth/verify-email', { token: 'bad' })).status, 400)
    assert.equal((await call('/api/auth/verify-email', { token })).status, 200)
    assert.equal((await call('/api/auth/verify-email', { token })).status, 409)
    const signedIn = await login('verify@example.test')
    assert.equal(signedIn.status, 200)
    assert.ok(signedIn.cookie)
    assert.equal((await call('/api/auth/me', undefined, signedIn.cookie)).status, 200)

    const expired = await register('expired@example.test', '79005558882')
    assert.equal(expired.status, 201)
    const expiredToken = tokenFrom(messages.at(-1))
    await db.query("UPDATE user_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [createHash('sha256').update(expiredToken).digest('hex')])
    assert.equal((await call('/api/auth/verify-email', { token: expiredToken })).status, 410)
    assert.equal((await login('expired@example.test')).status, 403)
    const known = await call('/api/auth/resend-verification', { email: 'expired@example.test' })
    const unknown = await call('/api/auth/resend-verification', { email: 'unknown@example.test' })
    assert.equal(known.status, 202)
    assert.equal(unknown.status, 202)
    assert.equal(known.data.message, unknown.data.message)
    assert.equal(messages.length, 3)
    const replacement = tokenFrom(messages.at(-1))
    assert.equal((await call('/api/auth/resend-verification', { email: 'expired@example.test' })).status, 202)
    assert.equal(messages.length, 3)
    assert.equal((await call('/api/auth/verify-email', { token: expiredToken })).status, 409)
    assert.equal((await call('/api/auth/verify-email', { token: replacement })).status, 200)
    assert.equal((await login('expired@example.test')).status, 200)

    const parallel = await register('parallel@example.test', '79005558883')
    assert.equal(parallel.status, 201)
    const parallelToken = tokenFrom(messages.at(-1))
    const confirmations = await Promise.all([
      call('/api/auth/verify-email', { token: parallelToken }),
      call('/api/auth/verify-email', { token: parallelToken }),
    ])
    assert.deepEqual(confirmations.map((item) => item.status).sort(), [200, 409])
    assert.equal((await login('parallel@example.test')).status, 200)

    const changed = await register('changed@example.test', '79005558884')
    assert.equal(changed.status, 201)
    const oldAddressToken = tokenFrom(messages.at(-1))
    await db.query("UPDATE users SET email = 'renamed@example.test' WHERE email = 'changed@example.test'")
    assert.equal((await call('/api/auth/verify-email', { token: oldAddressToken })).status, 409)
    assert.equal((await login('renamed@example.test')).status, 403)

    await db.query("UPDATE users SET email_verified_at = null, email_verification_required_at = null WHERE email = 'verify@example.test'")
    assert.equal((await login('verify@example.test')).status, 200)
    assert.equal((await call('/api/auth/me', undefined, signedIn.cookie)).status, 200)
    await db.query("UPDATE users SET email_verification_required_at = now() WHERE email = 'verify@example.test'")
    assert.equal((await call('/api/auth/me', undefined, signedIn.cookie)).status, 401)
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
