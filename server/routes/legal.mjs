import { Router } from 'express'
import { legalConsentConfig } from '../legal/consents.mjs'

export const legalRouter = Router()

legalRouter.get('/consents', (_req, res) => {
  try { return res.json(legalConsentConfig()) }
  catch { return res.status(503).json({ error: 'Документы временно недоступны. Повторите позже.' }) }
})
