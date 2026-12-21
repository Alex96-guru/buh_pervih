import { secureMailLinksConfigured, sendMail } from '../mail/index.mjs'

export function recoveryMailConfigured(env = process.env) {
  try {
    return secureMailLinksConfigured(env) &&
      new URL(env.APP_ORIGIN).protocol === 'https:'
  } catch { return false }
}

export async function sendRecoveryEmail(to, token, options = {}) {
  const env = options.env || process.env
  if (!recoveryMailConfigured(env)) throw new Error('Recovery email is not configured')
  const url = `${env.APP_ORIGIN.replace(/\/$/, '')}/instructions/recover#token=${encodeURIComponent(token)}`
  return sendMail({
    to,
    subject: 'Доступ к оплаченной инструкции — Бухгалтерия Первых',
    text: `Для восстановления доступа откройте ссылку: ${url}\nСсылка действует 30 минут. Если вы не запрашивали её, проигнорируйте письмо.`,
    secureLink: true,
  }, options)
}
