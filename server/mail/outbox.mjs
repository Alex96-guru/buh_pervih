import { pool } from '../db/pool.mjs'
import { mailConfigured, sendMail } from './index.mjs'

const labels = {
  new: 'принят', in_progress: 'в работе', completed: 'выполнен',
  awaiting_payment: 'ожидает оплаты', paid: 'оплачен',
  closed: 'закрыт', cancelled: 'отменён',
}

export async function processMailOutbox({ db = pool, env = process.env, send = sendMail } = {}) {
  if (!mailConfigured(env)) return false
  const { rows } = await db.query(`WITH selected AS (
      SELECT id FROM mail_outbox
      WHERE sent_at IS NULL AND next_attempt_at <= now()
        AND (leased_until IS NULL OR leased_until < now())
      ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE mail_outbox m SET leased_until = now() + interval '30 seconds',
        attempts = attempts + 1
      FROM selected WHERE m.id = selected.id RETURNING m.*`)
  const event = rows[0]
  if (!event) return false
  try {
    const { rows: orders } = await db.query(`SELECT o.number, o.service_title, o.status,
      u.email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1`, [event.order_id])
    const order = orders[0]
    const deliveryStart = Date.parse(env.MAIL_DELIVERY_START_AT || '')
    // Drop superseded status events and old notifications queued before mail was configured.
    if (!order || (event.kind === 'order_status' && order.status !== event.status) ||
        (Number.isFinite(deliveryStart) && new Date(event.created_at).getTime() < deliveryStart) ||
        Date.now() - new Date(event.created_at).getTime() > 86400000) {
      await db.query('UPDATE mail_outbox SET sent_at = now(), leased_until = NULL WHERE id = $1', [event.id])
      return true
    }
    const recipient = event.kind === 'new_order' ? env.OLGA_NOTIFICATION_EMAIL : order.email
    if (!recipient) throw new Error('Mail recipient is not configured')
    const origin = env.APP_ORIGIN?.replace(/\/$/, '')
    const orderUrl = origin && new URL(origin).protocol === 'https:'
      ? `${origin}${event.kind === 'new_order' ? '/admin' : `/orders/${event.order_id}`}` : null
    const message = event.kind === 'new_order'
      ? {
          to: recipient,
          subject: `Новая заявка № ${order.number} — Бухгалтерия Первых`,
          text: `Поступила новая заявка № ${order.number}. Услуга: ${order.service_title}.\n${orderUrl || 'Откройте административную панель сайта.'}`,
        }
      : {
          to: recipient,
          subject: `Статус заказа № ${order.number} — Бухгалтерия Первых`,
          text: `Статус вашего заказа № ${order.number}: ${labels[event.status] || event.status}.\n${orderUrl || 'Проверьте заказ в личном кабинете.'}`,
        }
    await send(message, { env })
    await db.query('UPDATE mail_outbox SET sent_at = now(), leased_until = NULL WHERE id = $1', [event.id])
  } catch (error) {
    // Keep the delivery queue retryable without writing recipient or message data to logs.
    await db.query(`UPDATE mail_outbox SET leased_until = NULL,
      next_attempt_at = now() + (least(attempts, 12) * interval '5 minutes')
      WHERE id = $1`, [event.id])
    console.warn('Mail delivery deferred:', error.name || 'unknown')
  }
  return true
}

export function startMailWorker() {
  let busy = false
  const run = async () => {
    if (busy) return
    busy = true
    try { for (let i = 0; i < 10 && await processMailOutbox(); i += 1) {} }
    catch (error) { console.warn('Mail worker unavailable:', error.code || error.name || 'unknown') }
    finally { busy = false }
  }
  void run()
  const timer = setInterval(run, 30000)
  timer.unref()
  return () => clearInterval(timer)
}
