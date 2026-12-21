import { sendWithUnisenderGo, unisenderGoConfigured } from './providers/unisender-go.mjs'
import { sendWithSmtp, smtpConfigured } from './providers/smtp.mjs'

// Business code uses this interface only. New providers belong in this registry.
const providers = {
  smtp: {
    configured: smtpConfigured,
    secureLinksConfigured: () => true,
    send: sendWithSmtp,
  },
  unisender_go: {
    configured: unisenderGoConfigured,
    secureLinksConfigured: (env) => env.UNISENDER_GO_TRACK_LINKS_DISABLED === 'true',
    send: sendWithUnisenderGo,
  },
}

export function mailConfigured(env = process.env) {
  if (env.MAIL_DELIVERY_ENABLED === 'false') return false
  const provider = providers[env.MAIL_PROVIDER]
  return Boolean(provider?.configured(env))
}

export function secureMailLinksConfigured(env = process.env) {
  return mailConfigured(env) && Boolean(providers[env.MAIL_PROVIDER]?.secureLinksConfigured(env))
}

export async function sendMail(message, options = {}) {
  const { env = process.env } = options
  const provider = providers[env.MAIL_PROVIDER]
  if (!provider || !mailConfigured(env)) throw new Error('Mail provider is not configured')
  if (!message?.to || !message?.subject || !message?.text) throw new Error('Invalid mail message')
  return provider.send(message, { fetchImpl: fetch, ...options, env })
}
