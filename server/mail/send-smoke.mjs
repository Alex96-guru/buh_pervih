import { sendWithSmtp } from './providers/smtp.mjs'

const recipient = process.argv[2]
if (!recipient || recipient.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(recipient)) {
  console.error('SMTP_TEST_RECIPIENT_INVALID')
  process.exitCode = 1
} else {
  try {
    await sendWithSmtp({
      to: recipient,
      subject: 'Проверка почтовых уведомлений — Бухгалтерия Первых',
      text: 'Это контрольное письмо для проверки исходящей почты сайта. Действий не требуется.',
    }, { env: process.env })
    console.log('SMTP_TEST_ACCEPTED')
  } catch (error) {
    console.error('SMTP_TEST_FAILED', error.code || error.name || 'unknown')
    process.exitCode = 1
  }
}
