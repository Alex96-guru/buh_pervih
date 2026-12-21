const ENDPOINT = 'https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json'

export function unisenderGoConfigured(env) {
  return Boolean(env.UNISENDER_GO_API_KEY && env.MAIL_FROM)
}

export async function sendWithUnisenderGo(message, { env, fetchImpl }) {
  if (!unisenderGoConfigured(env)) throw new Error('Mail provider is not configured')
  const body = {
    message: {
      recipients: [{ email: message.to }],
      body: { plaintext: message.text },
      subject: message.subject,
      from_email: env.MAIL_FROM,
      from_name: env.MAIL_FROM_NAME || 'Бухгалтерия Первых',
      global_language: 'ru',
      // Recovery links contain a one-time credential. Never send them through
      // a link tracking redirect. Unisender Go must enable this option first.
      ...(message.secureLink ? { track_links: 0 } : {}),
    },
  }
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json',
      'X-API-KEY': env.UNISENDER_GO_API_KEY,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error('Mail provider rejected message')
  let result
  try { result = await response.json() }
  catch { throw new Error('Invalid mail provider response') }
  if (result.status !== 'success' || (Array.isArray(result.emails) && !result.emails.includes(message.to)) ||
      Object.hasOwn(result.failed_emails || {}, message.to)) {
    throw new Error('Mail recipient was not accepted')
  }
  return { accepted: true, id: result.job_id || null }
}
