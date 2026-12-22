import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Footer } from '../components/Footer'
import { Header } from '../components/Header'
import { api } from '../lib/api'

export function PaymentResultPage({ failed = false }: { failed?: boolean }) {
  const [params] = useSearchParams()
  const orderId = params.get('order')
  const purchaseId = params.get('purchase')
  const [state, setState] = useState<'checking' | 'paid' | 'failed'>('checking')
  const [download, setDownload] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (state === 'paid') return
    let active = true
    let checking = false
    async function check() {
      if (checking) return
      checking = true
      try {
        if (orderId) {
          const result = await api.orderPayment(orderId)
          if (active) setState(result.order.status === 'paid' || result.order.status === 'closed' ? 'paid' : failed ? 'failed' : 'checking')
        } else if (purchaseId) {
          const token = sessionStorage.getItem(`tochka-purchase-token:${purchaseId}`)
          if (!token) { if (active) setError('Откройте покупку в том же браузере, где оформляли заказ.'); return }
          const result = await api.instructionPurchasePayment(token)
          if (result.purchase.status === 'paid') {
            if (!active) return
            const link = await api.instructionDownloadLink(token)
            if (active) { setDownload(link.download.url); setState('paid') }
          } else if (active) setState(failed ? 'failed' : 'checking')
        } else if (active) setError('Заказ не указан.')
      } catch { if (active) setError('Не удалось проверить оплату. Повторите проверку позже.') }
      finally { checking = false }
    }
    void check()
    const timer = window.setInterval(() => void check(), 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [orderId, purchaseId, failed, state])

  return <div className="min-h-screen bg-[var(--page-bg)]">
    <Header />
    <main className="mx-auto min-h-[50vh] max-w-[720px] px-5 py-16">
      <div className="rounded-[20px] border border-[var(--line)] bg-white p-6 lg:p-10">
        <h1 className="text-[32px] font-bold text-[var(--ink)]">{state === 'paid' ? 'Оплата подтверждена' : state === 'failed' ? 'Оплата не завершена' : 'Проверяем оплату'}</h1>
        <p role="status" className="mt-4 text-[16px] text-[var(--ink-2)]">{error || (state === 'checking' ? 'Проверяем оплату по данным банка. Это может занять несколько минут.' : state === 'failed' ? 'Вернитесь к заказу. Перед повторной оплатой мы проверим предыдущую операцию.' : 'Банк подтвердил оплату.')}</p>
        {download && <a href={download} className="mt-6 inline-block rounded-[12px] bg-[var(--accent)] px-5 py-3 font-semibold text-white">Скачать инструкцию</a>}
        {purchaseId && !download && <Link to="/instructions/recover" className="mt-6 block font-semibold text-[var(--accent)]">Восстановить доступ к инструкции по email</Link>}
        {orderId && <Link to={`/orders/${encodeURIComponent(orderId)}`} className="mt-6 block font-semibold text-[var(--accent)]">Вернуться к заказу</Link>}
      </div>
    </main>
    <Footer />
  </div>
}
