import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import nodemailer from 'nodemailer'

export function smtpPasswordPath(env) {
  if (env.SMTP_PASSWORD_FILE) return env.SMTP_PASSWORD_FILE
  if (env.CREDENTIALS_DIRECTORY) return join(env.CREDENTIALS_DIRECTORY, 'smtp-password')
  return null
}

export function smtpConfigured(env) {
  const path = smtpPasswordPath(env)
  const port = Number(env.SMTP_PORT)
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.MAIL_FROM &&
    Number.isInteger(port) && port > 0 && port <= 65535 &&
    ['true', 'false'].includes(env.SMTP_SECURE) &&
    path && isAbsolute(path) && existsSync(path))
}

async function transporter({ env, readPassword = readFile, transportFactory = nodemailer.createTransport }) {
  if (!smtpConfigured(env)) throw new Error('SMTP is not configured')
  const password = (await readPassword(smtpPasswordPath(env), 'utf8')).replace(/[\r\n]+$/, '')
  if (!password) throw new Error('SMTP credential is empty')
  return transportFactory({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT),
    secure: env.SMTP_SECURE === 'true',
    requireTLS: env.SMTP_SECURE !== 'true',
    auth: { user: env.SMTP_USER, pass: password },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
  })
}

export async function sendWithSmtp(message, options) {
  const transport = await transporter(options)
  try {
    const result = await transport.sendMail({
      from: options.env.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    })
    const accepted = result.accepted?.some((address) => address.toLowerCase() === message.to.toLowerCase())
    const rejected = result.rejected?.some((address) => address.toLowerCase() === message.to.toLowerCase())
    if (!accepted || rejected) throw new Error('SMTP recipient was not accepted')
    return { accepted: true, id: result.messageId || null }
  } finally { transport.close?.() }
}

export async function verifySmtpConnection(options = {}) {
  const transport = await transporter({ env: process.env, ...options })
  try { await transport.verify() }
  finally { transport.close?.() }
}
