import { sendWithUnisenderGo, unisenderGoConfigured } from './providers/unisender-go.mjs'

// Business code uses this interface only. New providers belong in this registry.
const providers = {
  unisender_go: {
    configured: unisenderGoConfigured,
    secureLinksConfigured: (env) => env.UNISENDER_GO_TRACK_LINKS_DISABLED === 'true',
    send: sendWithUnisenderGo,
  },
}

export function mailConfigured(env = process.env) {
  const provider = providers[env.MAIL_PROVIDER]
  return Boolean(provider?.configured(env))
}

export function secureMailLinksConfigured(env = process.env) {
  return mailConfigured(env) && Boolean(providers[env.MAIL_PROVIDER]?.secureLinksConfigured(env))
}

export async function sendMail(message, { env = process.env, fetchImpl = fetch } = {}) {
  const provider = providers[env.MAIL_PROVIDER]
  if (!provider?.configured(env)) throw new Error('Mail provider is not configured')
  if (!message?.to || !message?.subject || !message?.text) throw new Error('Invalid mail message')
  return provider.send(message, { env, fetchImpl })
}
