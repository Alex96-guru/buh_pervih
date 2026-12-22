import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/orders'

type Payment = Awaited<ReturnType<typeof api.adminPayments>>['payments'][number]

export function AdminPayments() {
  const [payments, setPayments] = useState<Payment[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const refresh = async () => setPayments((await api.adminPayments()).payments)
  useEffect(() => { void refresh().catch(() => setError('Не удалось загрузить платежи')) }, [])
  async function check(payment: Payment) {
    try { await api.adminReconcilePayment(payment.id, drafts[payment.id] || payment.operation_id || ''); await refresh(); setError('') }
    catch (err) { setError(err instanceof Error ? err.message : 'Не удалось сверить платёж') }
  }
  async function closeUncertain(payment: Payment) {
    if (!window.confirm('Вы проверили в банке, что операции нет? Это действие доступно только после истечения срока ссылки.')) return
    try { await api.adminCloseUncertainPayment(payment.id); await refresh(); setError('') }
    catch (err) { setError(err instanceof Error ? err.message : 'Не удалось закрыть попытку') }
  }
  return <section className="flex flex-col gap-4">
    <h2 className="text-[22px] font-bold text-[var(--ink)]">Платежи Точка Банка</h2>
    <p className="text-[14px] text-[var(--ink-2)]">Если создание ссылки завершилось тайм-аутом, сначала проверьте операции в банковском кабинете. Укажите найденный operationId для сверки. Новая ссылка для такого заказа автоматически не создаётся.</p>
    {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    {payments.map((payment) => <article key={payment.id} className="rounded-[16px] border border-[var(--line)] bg-white p-5 text-[14px] text-[var(--ink)]">
      <p className="font-semibold">{payment.order_id ? `Заказ ${payment.order_id}` : `Инструкция ${payment.instruction_purchase_id}`}</p>
      <p>Статус банковского платежа: {payment.status} · Сумма: {payment.amount} {payment.currency} · Способ: {payment.payment_method || 'не указан'}</p>
      <p>Создан: {formatDateTime(payment.created_at)} · Оплачен: {payment.paid_at ? formatDateTime(payment.paid_at) : 'нет'}</p>
      <p className="break-all">paymentLinkId: {payment.payment_link_id} · operationId: {payment.operation_id || 'неизвестен'}</p>
      <p className="mt-2 text-[var(--ink-2)]">Кассовый чек: сайт не получает подтверждение его формирования через API. Проверьте чек в личном кабинете Точка Банка.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input aria-label="Идентификатор операции банка" value={drafts[payment.id] ?? payment.operation_id ?? ''} onChange={(event) => setDrafts((value) => ({ ...value, [payment.id]: event.target.value }))} className="min-h-10 min-w-[250px] rounded-[8px] border border-[var(--line)] px-3" placeholder="operationId из банка" />
        <button type="button" onClick={() => void check(payment)} className="rounded-[8px] bg-[var(--accent)] px-4 font-semibold text-white">Сверить с банком</button>
        {['creating', 'uncertain'].includes(payment.status) && <button type="button" onClick={() => void closeUncertain(payment)} className="rounded-[8px] border border-[var(--line)] px-4 font-semibold text-[var(--ink)]">Подтвердить отсутствие операции после 8 дней</button>}
      </div>
    </article>)}
  </section>
}
