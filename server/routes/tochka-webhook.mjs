import { Router } from 'express'
import { applyApprovedPayment } from '../tochka/payments.mjs'
import { bankPublicKey, parseVerifiedWebhook } from '../tochka/client.mjs'

export const tochkaWebhookRouter = Router()
tochkaWebhookRouter.post('/', async (req, res, next) => {
  try {
    if (typeof req.body !== 'string') return res.status(400).end()
    const payload = parseVerifiedWebhook(req.body, await bankPublicKey())
    await applyApprovedPayment(payload)
    return res.status(200).end()
  } catch (error) {
    if (/^Invalid webhook|^Expired webhook/.test(error.message)) return res.status(401).end()
    return next(error)
  }
})
