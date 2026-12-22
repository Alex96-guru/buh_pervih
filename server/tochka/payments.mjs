import { pool } from '../db/pool.mjs'
import { createReceiptPayment, getPaymentOperation, getPaymentOperations, receiptItem, receiptPaymentBody, tochkaConfig, verifiedPaymentFields } from './client.mjs'
import { checkBankIdentity } from './identity.mjs'
import { controlOrderConfigured, controlPurchaseAllowed, instructionPaymentsOpen, orderPaymentAvailable, orderPaymentsOpen } from './availability.mjs'

export function operationMatchesPayment(operation, payment, config = tochkaConfig()) {
  return operation?.paymentLinkId === payment.payment_link_id &&
    operation?.customerCode === config.customerCode && operation?.merchantId === config.merchantId &&
    /^\d+(?:\.\d{1,2})?$/.test(String(operation?.amount)) && Number(operation.amount) === Number(payment.amount) &&
    typeof operation.operationId === 'string' && /^[\w-]{1,100}$/.test(operation.operationId)
}

export async function findOperationsByLinkId(payment) {
  const config = tochkaConfig()
  const created = new Date(payment.created_at)
  const fromDate = new Date(created.getTime() - 86400000).toISOString().slice(0, 10)
  const toDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const matches = []
  let totalPages = 1
  for (let page = 1; page <= totalPages && page <= 20; page++) {
    const result = await getPaymentOperations(config.customerCode, fromDate, toDate, page)
    const operations = result?.Data?.Operation
    if (!Array.isArray(operations)) throw new Error('Unexpected bank operation list')
    totalPages = result?.Meta?.totalPages
    if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 20) throw new Error('Bank operation list requires manual review')
    matches.push(...operations.filter((item) => item.paymentLinkId === payment.payment_link_id))
  }
  return matches
}

export async function recoverUncertainPayment(payment) {
  if (!['uncertain', 'creating'].includes(payment.status) || payment.operation_id) return payment
  const config = tochkaConfig()
  const matches = await findOperationsByLinkId(payment)
  if (matches.length !== 1 || !operationMatchesPayment(matches[0], payment, config)) return payment
  const candidate = matches[0]
  const { rows } = await pool.query(`UPDATE tochka_payments SET operation_id = $2,
    payment_link = $3, status = 'CREATED' WHERE id = $1 AND status IN ('uncertain', 'creating')
    AND operation_id IS NULL RETURNING *`,
    [payment.id, candidate.operationId, candidate.paymentLink || null])
  const recovered = rows[0] || payment
  if (recovered.operation_id) await reconcilePayment(recovered)
  return recovered
}

export async function beginPayment({ orderId, purchaseId, controlUser }) {
  const config = tochkaConfig()
  if (!config.enabled) throw new Error('Payments disabled')
  if (orderId && !orderPaymentsOpen() && !controlOrderConfigured(orderId)) throw new Error('Order payments disabled')
  if (purchaseId && !instructionPaymentsOpen() && !controlPurchaseAllowed(controlUser)) {
    throw new Error('Instruction payments disabled')
  }
  if (!config.customerCode || !config.merchantId || !config.token) throw new Error('Tochka configuration incomplete')
  await checkBankIdentity()
  const origin = process.env.APP_ORIGIN
  if (!origin || new URL(origin).protocol !== 'https:') throw new Error('HTTPS app origin required')
  const client = await pool.connect()
  let payment
  let email
  let title
  try {
    await client.query('BEGIN')
    let subject
    if (orderId) {
      const { rows } = await client.query(`SELECT o.*, u.email FROM orders o JOIN users u ON u.id = o.user_id
        WHERE o.id = $1 FOR UPDATE OF o`, [orderId])
      subject = rows[0]
      if (!subject || subject.status !== 'awaiting_payment' || !subject.final_amount) {
        await client.query('ROLLBACK'); return { error: 'Order is not payable' }
      }
      if (!orderPaymentAvailable(controlUser, subject)) {
        await client.query('ROLLBACK'); return { error: 'Order payments disabled' }
      }
      email = subject.email
      title = subject.service_title
    } else {
      const { rows } = await client.query(`SELECT * FROM instruction_purchases WHERE id = $1 FOR UPDATE`, [purchaseId])
      subject = rows[0]
      if (!subject || subject.status !== 'pending') {
        await client.query('ROLLBACK'); return { error: 'Purchase is not payable' }
      }
      email = subject.buyer_email
      title = subject.instruction_title
      if (!instructionPaymentsOpen() && !controlPurchaseAllowed(controlUser, email)) {
        await client.query('ROLLBACK'); return { error: 'Control purchase email does not match' }
      }
    }
    const { rows: existing } = await client.query(
      `SELECT * FROM tochka_payments WHERE ${orderId ? 'order_id' : 'instruction_purchase_id'} = $1
       AND status NOT IN ('EXPIRED', 'REFUNDED', 'abandoned') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [orderId || purchaseId],
    )
    if (existing[0]) {
      await client.query('COMMIT')
      return { payment: existing[0], existing: true }
    }
    const amount = Number(orderId ? subject.final_amount : subject.amount)
    const { rows } = await client.query(
      `INSERT INTO tochka_payments (order_id, instruction_purchase_id, payment_link_id, amount)
       VALUES ($1, $2, 'bp-' || replace(gen_random_uuid()::text, '-', ''), $3) RETURNING *`,
      [orderId || null, purchaseId || null, amount],
    )
    payment = rows[0]
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally { client.release() }

  const linkId = payment.payment_link_id
  const path = orderId ? `order=${encodeURIComponent(orderId)}` : `purchase=${encodeURIComponent(purchaseId)}`
  const body = receiptPaymentBody({ customerCode: config.customerCode, merchantId: config.merchantId,
    amount: Number(payment.amount), email, items: [receiptItem(title, Number(payment.amount))],
    paymentLinkId: linkId, redirectUrl: `${origin}/payment/success?${path}`,
    failRedirectUrl: `${origin}/payment/fail?${path}` })
  try {
    const response = (await createReceiptPayment(body))?.Data
    if (!response?.operationId || !response?.paymentLink || response.paymentLinkId !== linkId ||
        response.merchantId !== config.merchantId || Number(response.amount) !== Number(payment.amount) ||
        new URL(response.paymentLink).protocol !== 'https:') throw new Error('Invalid bank response')
    const { rows } = await pool.query(`UPDATE tochka_payments SET operation_id = $2,
      payment_link = $3, status = 'CREATED' WHERE id = $1 AND status = 'creating' RETURNING *`,
      [payment.id, response.operationId, response.paymentLink])
    return { payment: rows[0] }
  } catch (error) {
    await pool.query(`UPDATE tochka_payments SET status = 'uncertain'
      WHERE id = $1 AND status = 'creating'`, [payment.id])
    throw error
  }
}

export async function applyApprovedPayment(data) {
  const config = tochkaConfig()
  // The emergency switch stops new links, but already-created payments must still settle.
  if (data?.webhookType && data.webhookType !== 'acquiringInternetPayment') return false
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT * FROM tochka_payments WHERE operation_id = $1 FOR UPDATE`, [data?.operationId || ''],
    )
    const payment = rows[0]
    const fields = payment && verifiedPaymentFields(data, payment, config)
    if (!fields) {
      await client.query('ROLLBACK')
      return false
    }
    if (payment.status === 'APPROVED') {
      await client.query('COMMIT')
      return true
    }
    if (!['CREATED', 'uncertain', 'creating'].includes(payment.status)) {
      await client.query('ROLLBACK')
      return false
    }
    if (payment.order_id) {
      const { rowCount } = await client.query(
        `UPDATE orders SET status = 'paid', payment_method = $2,
           payment_provider = 'tochka', paid_at = now()
         WHERE id = $1 AND status = 'awaiting_payment' AND final_amount = $3`,
        [payment.order_id, fields.method, Number(payment.amount)],
      )
      if (rowCount !== 1) { await client.query('ROLLBACK'); return false }
    } else {
      const { rowCount } = await client.query(
        `UPDATE instruction_purchases SET status = 'paid', payment_method = $2,
           payment_provider = 'tochka', paid_at = now()
         WHERE id = $1 AND status = 'pending' AND amount = $3`,
        [payment.instruction_purchase_id, fields.method, Number(payment.amount)],
      )
      if (rowCount !== 1) { await client.query('ROLLBACK'); return false }
    }
    await client.query(
      `UPDATE tochka_payments SET status = 'APPROVED', payment_method = $2,
         paid_at = now() WHERE id = $1`, [payment.id, fields.method],
    )
    await client.query('COMMIT')
    return true
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally { client.release() }
}

export async function reconcilePayment(payment) {
  if (!payment.operation_id) {
    const recovered = await recoverUncertainPayment(payment)
    return recovered.status
  }
  const result = await getPaymentOperation(payment.operation_id)
  const operation = result?.Data?.Operation?.find((item) => item.operationId === payment.operation_id)
  if (!operation) throw new Error('Payment operation missing from bank response')
  if (!operationMatchesPayment(operation, payment)) throw new Error('Bank operation does not match local payment')
  if (operation.status === 'APPROVED') {
    await applyApprovedPayment(operation)
  } else if (operation.status === 'EXPIRED' && operation.paymentLinkId === payment.payment_link_id &&
             operation.merchantId === tochkaConfig().merchantId &&
             operation.customerCode === tochkaConfig().customerCode &&
             Number(operation.amount) === Number(payment.amount)) {
    await pool.query(`UPDATE tochka_payments SET status = 'EXPIRED'
      WHERE id = $1 AND status IN ('CREATED', 'uncertain')`, [payment.id])
  }
  const { rows } = await pool.query('SELECT status FROM tochka_payments WHERE id = $1', [payment.id])
  return rows[0]?.status
}
