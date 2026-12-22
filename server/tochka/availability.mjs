export function orderPaymentsOpen(env = process.env) {
  return env.TOCHKA_PAYMENTS_ENABLED === 'true' && env.TOCHKA_ORDER_PAYMENTS_ENABLED === 'true'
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
