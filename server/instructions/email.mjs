export function recoveryMailConfigured(env = process.env) {
  try { return Boolean(env.RESEND_API_KEY && env.MAIL_FROM && env.APP_ORIGIN && new URL(env.APP_ORIGIN).protocol === 'https:') }
  catch { return false }
}

export async function sendRecoveryEmail(to, token, { fetchImpl = fetch, env = process.env } = {}) {
  if (!recoveryMailConfigured(env)) {
    throw new Error('Recovery email is not configured')
  }
  const url = `${env.APP_ORIGIN.replace(/\/$/, '')}/instructions/recover#token=${encodeURIComponent(token)}`
  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to],
      subject: 'Доступ к оплаченной инструкции — Бухгалтерия Первых',
      text: `Для восстановления доступа откройте ссылку: ${url}\nСсылка действует 30 минут. Если вы не запрашивали её, проигнорируйте письмо.` }),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error('Recovery email delivery failed')
}
