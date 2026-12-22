import { tochkaConfig, tochkaRequest } from './client.mjs'

const target = 'https://buh-pervih.ru/api/webhooks/tochka'

try {
  const config = tochkaConfig()
  if (!config.clientId || !config.token) throw new Error('Bank credentials are incomplete')
  const response = await tochkaRequest(`/webhook/v1.0/${encodeURIComponent(config.clientId)}`)
  const webhook = response?.Data
  if (!webhook || typeof webhook !== 'object') throw new Error('Unexpected bank response')
  console.log(JSON.stringify({
    configured: Boolean(webhook.url),
    targetUrl: webhook.url === target,
    acquiringEvent: Array.isArray(webhook.webhooksList) && webhook.webhooksList.includes('acquiringInternetPayment'),
    otherEvents: Array.isArray(webhook.webhooksList)
      ? webhook.webhooksList.filter((item) => item !== 'acquiringInternetPayment').length : null,
  }))
} catch (error) {
  if (error.status === 404) console.log(JSON.stringify({ configured: false }))
  else {
    console.error('Webhook readiness check failed:', error.status || error.message)
    process.exitCode = 1
  }
}
