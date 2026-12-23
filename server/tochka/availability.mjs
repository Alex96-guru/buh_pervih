export function orderPaymentsOpen(env = process.env) {
  return env.TOCHKA_PAYMENTS_ENABLED === 'true' && env.TOCHKA_ORDER_PAYMENTS_ENABLED === 'true'
}

export function controlOrderConfigured(orderId, env = process.env) {
  const configuredId = env.TOCHKA_CONTROL_ORDER_ID
  return env.TOCHKA_PAYMENTS_ENABLED === 'true' &&
    env.TOCHKA_ORDER_PAYMENTS_ENABLED !== 'true' &&
    env.TOCHKA_CONTROL_ORDER_ENABLED === 'true' &&
    typeof configuredId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(configuredId) &&
    typeof orderId === 'string' && orderId.toLowerCase() === configuredId.toLowerCase()
}

export function controlOrderAllowed(user, order, env = process.env) {
  return controlOrderConfigured(order?.id, env) && user?.role === 'client' &&
    typeof user?.id === 'string' && user.id === order.user_id
}

export function orderPaymentAvailable(user, order, env = process.env) {
  if (orderPaymentsOpen(env)) {
    return user?.role === 'client' && user?.client_type === 'person' &&
      typeof user?.id === 'string' && order?.user_id === user.id
  }
  return controlOrderAllowed(user, order, env)
}

export function instructionPaymentsOpen(env = process.env) {
  return env.TOCHKA_PAYMENTS_ENABLED === 'true' && env.TOCHKA_INSTRUCTION_PAYMENTS_ENABLED === 'true'
}

export function controlPurchaseAllowed(user, email, env = process.env) {
  if (env.TOCHKA_PAYMENTS_ENABLED !== 'true' || env.TOCHKA_CONTROL_PURCHASE_ENABLED !== 'true' ||
      instructionPaymentsOpen(env) || user?.role !== 'admin' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.TOCHKA_CONTROL_EMAIL || '')) return false
  if (email !== undefined && String(email).trim().toLowerCase() !== env.TOCHKA_CONTROL_EMAIL.toLowerCase()) return false
  return true
}

export function instructionPaymentAvailable(user, email, env = process.env) {
  return instructionPaymentsOpen(env) || controlPurchaseAllowed(user, email, env)
}
