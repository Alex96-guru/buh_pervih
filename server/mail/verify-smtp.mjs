import { verifySmtpConnection } from './providers/smtp.mjs'

try {
  await verifySmtpConnection()
  console.log('SMTP_READY')
} catch (error) {
  // SMTP errors may contain credentials, recipients, or server responses.
  console.error('SMTP_CHECK_FAILED', error.code || error.name || 'unknown')
  process.exitCode = 1
}
