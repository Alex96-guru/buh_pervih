import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import pg from 'pg'
import { cleanupTransientData } from '../server/db/cleanup.mjs'

const databaseUrl = process.env.DATABASE_URL
const localDb = databaseUrl && ['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname)

test('cleanup removes only expired temporary data and preserves paid purchases', {
  skip: !localDb && 'Requires local PostgreSQL', timeout: 60_000,
}, async () => {
  const schema = `cleanup_test_${randomBytes(6).toString('hex')}`
  const adminDb = new pg.Pool({ connectionString: databaseUrl })
  await adminDb.query(`CREATE SCHEMA ${schema}`)
  const testUrl = new URL(databaseUrl)
  testUrl.searchParams.set('options', `-csearch_path=${schema}`)
  const db = new pg.Pool({ connectionString: testUrl.toString() })
  try {
    execFileSync(process.execPath, ['server/db/migrate.mjs'], {
      cwd: process.cwd(), env: { ...process.env, DATABASE_URL: testUrl.toString() }, stdio: 'ignore',
    })
    const user = (await db.query(
      `INSERT INTO users (email, password_hash, full_name, phone, client_type)
       VALUES ('cleanup@example.test', 'hash', 'Cleanup Test', '79005558899', 'person') RETURNING id`,
    )).rows[0]
    const service = (await db.query('SELECT id, slug, title, price FROM services LIMIT 1')).rows[0]
    const order = (await db.query(
      `INSERT INTO orders (user_id, service_id, service_slug, service_title, price, amount, status)
       VALUES ($1, $2, $3, $4, $5, 200, 'paid') RETURNING id`,
      [user.id, service.id, service.slug, service.title, service.price],
    )).rows[0]
    const file = (await db.query(
      `INSERT INTO instruction_files (name, size_bytes, data, uploaded_by)
       VALUES ('sample.docx', 1, $1, $2) RETURNING id`, [Buffer.from('x'), user.id],
    )).rows[0]
    const purchase = (await db.query(
      `INSERT INTO instruction_purchases
       (instruction_title, file_id, buyer_email, amount, status, paid_at, access_token_hash, access_expires_at)
       VALUES ('Paid instruction', $1, 'cleanup@example.test', 200, 'paid', now(), 'access-hash', now() + interval '30 days') RETURNING id`,
      [file.id],
    )).rows[0]

    await db.query(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES
      ($1, 'session-expired', now() - interval '1 second'),
      ($1, 'session-active', now() + interval '1 day')`, [user.id])
    await db.query(`INSERT INTO auth_rate_limits (key_hash, attempts, expires_at) VALUES
      ('limit-expired', 1, now() - interval '1 second'),
      ('limit-active', 1, now() + interval '1 day')`)
    await db.query(`INSERT INTO user_tokens (user_id, purpose, token_hash, sent_to, expires_at, used_at) VALUES
      ($1, 'email_verify', 'email-expired', 'cleanup@example.test', now() - interval '1 second', null),
      ($1, 'password_reset', 'password-used', 'cleanup@example.test', now() + interval '1 day', now()),
      ($1, 'email_verify', 'email-active', 'cleanup@example.test', now() + interval '1 day', null)`, [user.id])
    await db.query(`INSERT INTO instruction_recovery_tokens (token_hash, purchase_id, expires_at, consumed_at) VALUES
      ('recovery-expired', $1, now() - interval '1 second', null),
      ('recovery-used', $1, now() + interval '1 day', now()),
      ('recovery-active', $1, now() + interval '1 day', null)`, [purchase.id])
    await db.query(`INSERT INTO instruction_download_tokens (token_hash, purchase_id, expires_at) VALUES
      ('download-expired', $1, now() - interval '1 second'),
      ('download-active', $1, now() + interval '1 day')`, [purchase.id])

    assert.deepEqual(await cleanupTransientData(db), {
      sessions: 1, authRateLimits: 1, userTokens: 2,
      instructionRecoveryTokens: 2, instructionDownloadTokens: 1,
    })
    assert.deepEqual(await cleanupTransientData(db), {
      sessions: 0, authRateLimits: 0, userTokens: 0,
      instructionRecoveryTokens: 0, instructionDownloadTokens: 0,
    })
    for (const [table, expected] of [
      ['users', 1], ['orders', 1], ['instruction_files', 1], ['instruction_purchases', 1],
      ['sessions', 1], ['auth_rate_limits', 1], ['user_tokens', 1],
      ['instruction_recovery_tokens', 1], ['instruction_download_tokens', 1],
    ]) {
      assert.equal((await db.query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count, expected, table)
    }
    assert.equal((await db.query('SELECT status FROM instruction_purchases WHERE id = $1', [purchase.id])).rows[0].status, 'paid')
    assert.equal((await db.query('SELECT status FROM orders WHERE id = $1', [order.id])).rows[0].status, 'paid')
  } finally {
    await db.end()
    await adminDb.query(`DROP SCHEMA ${schema} CASCADE`)
    await adminDb.end()
  }
})
