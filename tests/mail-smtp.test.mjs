import assert from 'node:assert/strict'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { mailConfigured, sendMail } from '../server/mail/index.mjs'
import { recoveryMailConfigured, sendRecoveryEmail } from '../server/instructions/email.mjs'
import { sendVerificationEmail } from '../server/auth/email-verification.mjs'
import { verifySmtpConnection } from '../server/mail/providers/smtp.mjs'

test('SMTP adapter uses a credential file, TLS and only the intended recipient', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buh-smtp-'))
  const credential = join(dir, 'smtp-password')
  await writeFile(credential, 'mock-app-password', { mode: 0o600 })
  const env = {
    MAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.yandex.ru', SMTP_PORT: '465',
    SMTP_SECURE: 'true', SMTP_USER: 'Buhpervih@yandex.ru',
    SMTP_PASSWORD_FILE: credential, MAIL_FROM: 'Бухгалтерия Первых <Buhpervih@yandex.ru>',
    APP_ORIGIN: 'https://site.test',
  }
  const deliveries = []
  const transports = []
  const transportFactory = (options) => {
    transports.push(options)
    return {
      async verify() { return true },
      async sendMail(message) {
        deliveries.push(message)
        return { accepted: [message.to], rejected: [], messageId: 'mock-smtp-id' }
      },
      close() {},
    }
  }
  try {
    assert.equal(mailConfigured(env), true)
    assert.equal(recoveryMailConfigured(env), true)
    await sendRecoveryEmail('buyer@example.test', 'secret-token', { env, transportFactory })
    assert.equal(transports[0].host, 'smtp.yandex.ru')
    assert.equal(transports[0].port, 465)
    assert.equal(transports[0].secure, true)
    assert.equal(transports[0].tls.rejectUnauthorized, true)
    assert.equal(transports[0].auth.user, env.SMTP_USER)
    assert.equal(transports[0].auth.pass, 'mock-app-password')
    assert.equal(deliveries[0].to, 'buyer@example.test')
    assert.equal(deliveries[0].from, env.MAIL_FROM)
    assert.match(deliveries[0].text, /#token=secret-token/)
    await sendVerificationEmail('buyer@example.test', 'a'.repeat(43), { env, transportFactory })
    assert.match(deliveries[1].html, /Подтвердить электронную почту/)
    assert.match(deliveries[1].text, /#token=/)
    await verifySmtpConnection({ env, transportFactory })
    assert.equal(deliveries.length, 2)
    await assert.rejects(() => sendMail({ to: 'buyer@example.test', subject: 'Test', text: 'Test' }, {
      env, transportFactory: () => ({
        async sendMail() { return { accepted: [], rejected: ['buyer@example.test'] } }, close() {},
      }),
    }), /recipient was not accepted/)
    assert.equal(mailConfigured({ ...env, MAIL_DELIVERY_ENABLED: 'false' }), false)
    assert.equal(recoveryMailConfigured({ ...env, MAIL_DELIVERY_ENABLED: 'false' }), false)
  } finally { await unlink(credential); await rmdir(dir) }
})
