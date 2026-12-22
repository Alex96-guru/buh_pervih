import { tochkaConfig, tochkaRequest, TOCHKA_BASE } from './client.mjs'

const target = 'https://buh-pervih.ru/api/webhooks/tochka'
const event = 'acquiringInternetPayment'
const register = process.argv.includes('--register')

try {
  const config = tochkaConfig()
  if (config.baseUrl !== TOCHKA_BASE || !config.clientId || !config.token) {
    throw new Error('Production bank configuration is incomplete')
  }
  if (config.enabled) throw new Error('Disable payments before registering the webhook')

  const path = `/webhook/v1.0/${encodeURIComponent(config.clientId)}`
  let existing
  try {
    existing = (await tochkaRequest(path))?.Data
    if (!existing || typeof existing !== 'object') throw new Error('Unexpected bank webhook response')
  }
  catch (error) { if (error.status !== 404) throw error }
  if (existing && (!Array.isArray(existing.webhooksList) ||
      existing.url !== target || existing.webhooksList.length !== 1 ||
      existing.webhooksList[0] !== event)) {
    throw new Error('An existing webhook needs manual review')
  }
  if (existing) {
    console.log('The requested production webhook is already configured')
  } else if (!register) {
    console.log('Ready to register; no changes made. Run with --register only after explicit approval')
  } else {
    await tochkaRequest(path, { method: 'PUT', body: { webhooksList: [event], url: target } })
    const saved = (await tochkaRequest(path))?.Data
    if (saved?.url !== target || !Array.isArray(saved.webhooksList) ||
        saved.webhooksList.length !== 1 || saved.webhooksList[0] !== event) {
      throw new Error('Bank did not confirm the requested webhook settings')
    }
    console.log('Production webhook registered and verified')
  }
} catch (error) {
  // Never print JWTs, request bodies, or bank response data.
  console.error('Webhook registration preflight failed:', error.status || error.message)
  process.exitCode = 1
}
