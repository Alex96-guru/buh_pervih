import { createHash, randomBytes } from 'node:crypto'
import { EMAIL_VERIFY_TTL } from './config.mjs'
import { secureMailLinksConfigured, sendMail } from '../mail/index.mjs'

export function verificationRequired(user) {
  return user?.email_verification_required_at != null && user?.email_verified_at == null
}

export function newVerificationToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashVerificationToken(token), expiresAt: new Date(Date.now() + EMAIL_VERIFY_TTL) }
}

export function hashVerificationToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

function originForVerification(env) {
  try {
    const url = new URL(env.APP_ORIGIN)
    if (url.protocol !== 'https:' && !(env.NODE_ENV === 'test' && url.protocol === 'http:')) return null
    if (url.username || url.password || url.search || url.hash) return null
    return url.origin
  } catch { return null }
}

export function verificationMailConfigured(env = process.env) {
  return Boolean(originForVerification(env) && secureMailLinksConfigured(env))
}

export function verificationMessage(to, token, env = process.env) {
  const origin = originForVerification(env)
  if (!origin || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Verification link is not configured')
  const url = `${origin}/verify-email#token=${encodeURIComponent(token)}`
  return {
    to,
    subject: 'Подтвердите электронную почту — Бухгалтерия Первых',
    text: `Подтвердите электронную почту, перейдя по ссылке: ${url}\n\nСсылка действует 24 часа и может быть использована один раз. Если вы не регистрировались на сайте, проигнорируйте это письмо.`,
    html: `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:32px 16px;background:#f4f6fb;font-family:Arial,sans-serif;color:#0b1220"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #d6dce8;border-radius:20px;padding:32px"><div style="font-size:14px;font-weight:700;letter-spacing:.08em;color:#2f5bff">БУХГАЛТЕРИЯ ПЕРВЫХ</div><h1 style="font-size:27px;line-height:1.2;margin:24px 0 16px;color:#0b1220">Подтвердите электронную почту</h1><p style="font-size:16px;line-height:1.6;color:#4a5468">Чтобы пользоваться личным кабинетом, подтвердите адрес электронной почты.</p><p style="margin:28px 0"><a href="${url}" style="display:inline-block;background:#2f5bff;color:#fff;text-decoration:none;font-size:16px;font-weight:700;padding:15px 24px;border-radius:10px">Подтвердить электронную почту</a></p><p style="font-size:14px;line-height:1.6;color:#4a5468">Ссылка действует 24 часа и открывается только один раз. Если вы не регистрировались, просто проигнорируйте письмо.</p><p style="font-size:13px;line-height:1.6;color:#4a5468;word-break:break-all">Если кнопка не работает, откройте ссылку: <a href="${url}" style="color:#2f5bff">${url}</a></p></div></body></html>`,
    secureLink: true,
  }
}

export async function sendVerificationEmail(to, token, options = {}) {
  const env = options.env || process.env
  if (!verificationMailConfigured(env)) throw new Error('Verification mail is not configured')
  return sendMail(verificationMessage(to, token, env), options)
}
