const requiredByPurpose = {
  registration: ['personal_data'],
  order: ['personal_data', 'public_offer'],
  instruction_purchase: ['personal_data', 'public_offer'],
  instruction_recovery: ['personal_data'],
}

function validDocumentUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false
  if (value.startsWith('/') && !value.startsWith('//') && !/[\\\s\x00-\x1f]/.test(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !/[\x00-\x1f]/.test(value)
  } catch { return false }
}

function validVersion(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)
}

export function legalConsentConfig(env = process.env) {
  if (env.LEGAL_CONSENTS_ENABLED !== 'true') return { enabled: false }
  const personalData = { version: env.LEGAL_PERSONAL_DATA_VERSION, url: env.LEGAL_PERSONAL_DATA_URL }
  const publicOffer = { version: env.LEGAL_PUBLIC_OFFER_VERSION, url: env.LEGAL_PUBLIC_OFFER_URL }
  if (![personalData, publicOffer].every((doc) => validVersion(doc.version) && validDocumentUrl(doc.url))) {
    throw new Error('Legal consent documents are not configured')
  }
  return { enabled: true, documents: { personalData, publicOffer } }
}

export function checkActionConsents(body, purpose, env = process.env) {
  if (!requiredByPurpose[purpose]) throw new Error('Unknown legal consent purpose')
  let config
  try { config = legalConsentConfig(env) }
  catch { return { ok: false, status: 503, error: 'Документы временно недоступны. Повторите позже.' } }
  if (!config.enabled) return { ok: true, config }
  const selections = body?.consents
  const missing = requiredByPurpose[purpose].some((type) => selections?.[type === 'personal_data' ? 'personalData' : 'publicOffer'] !== true)
  if (missing) return { ok: false, status: 400, error: 'Подтвердите согласие с документами', field: 'consents' }
  return { ok: true, config }
}

export async function recordActionConsents(db, config, purpose, { userId = null, orderId = null, purchaseId = null }) {
  if (!config.enabled) return
  const types = requiredByPurpose[purpose]
  const documents = types.map((type) => config.documents[type === 'personal_data' ? 'personalData' : 'publicOffer'])
  await db.query(
    `INSERT INTO legal_consents
       (user_id, order_id, instruction_purchase_id, consent_type, document_version, document_url, purpose)
     SELECT $1, $2, $3, entry.consent_type, entry.document_version, entry.document_url, $7
       FROM unnest($4::text[], $5::text[], $6::text[])
         AS entry(consent_type, document_version, document_url)`,
    [userId, orderId, purchaseId, types, documents.map((doc) => doc.version),
      documents.map((doc) => doc.url), purpose],
  )
}
