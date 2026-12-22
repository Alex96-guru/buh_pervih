import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Header } from '../components/Header'
import { Footer } from '../components/Footer'
import { api } from '../lib/api'
import type { LegalConsentSelection } from '../lib/api'
import { hasRequiredConsents, LegalConsents, useLegalConsentConfig } from '../components/LegalConsents'

export function InstructionRecoveryPage() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [download, setDownload] = useState('')
  const [busy, setBusy] = useState(false)
  const { config: legalConfig, error: legalConfigError } = useLegalConsentConfig()
  const [consents, setConsents] = useState<LegalConsentSelection>({ personalData: false, publicOffer: false })
  const [consentError, setConsentError] = useState('')

  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('token')
    if (!token) return
    history.replaceState(null, '', location.pathname)
    void api.completeInstructionRecovery(token).then(async ({ accessToken }) => {
      const { purchase } = await api.instructionPurchase(accessToken)
      sessionStorage.setItem(`tochka-purchase-token:${purchase.id}`, accessToken)
      const link = await api.instructionDownloadLink(accessToken)
      setDownload(link.download.url)
      setMessage('Доступ восстановлен.')
    }).catch(() => setError('Ссылка истекла или уже использована. Запросите новую.'))
  }, [])

  async function request(event: FormEvent) {
    event.preventDefault()
    if (!hasRequiredConsents(legalConfig, consents, false)) {
      setConsentError('Подтвердите согласие на обработку персональных данных')
      return
    }
    setConsentError('')
    setBusy(true)
    setError('')
    try { setMessage((await api.requestInstructionRecovery(email, consents)).message) }
    catch (err) { setError(err instanceof Error ? err.message : 'Не удалось отправить письмо') }
    finally { setBusy(false) }
  }

  return <div className="min-h-screen bg-[var(--page-bg)]"><Header />
    <main className="mx-auto min-h-[50vh] max-w-[720px] px-5 py-16">
      <section className="rounded-[20px] border border-[var(--line)] bg-white p-6 lg:p-10">
        <h1 className="text-[30px] font-bold text-[var(--ink)]">Восстановить инструкцию</h1>
        <p className="mt-3 text-[var(--ink-2)]">Укажите email, который использовали при покупке. Отправим одноразовую ссылку.</p>
        <form onSubmit={request} className="mt-6 flex flex-col gap-3">
          <input type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 rounded-[10px] border border-[var(--line)] px-3" placeholder="Email для чека" />
          <LegalConsents config={legalConfig} value={consents} onChange={(value) => { setConsents(value); setConsentError('') }} offer={false} error={consentError} />
          {legalConfigError && <p role="alert" className="text-[var(--danger)]">{legalConfigError}</p>}
          <button type="submit" disabled={busy || !legalConfig || Boolean(legalConfigError)} className="min-h-12 rounded-[10px] bg-[var(--accent)] px-5 font-semibold text-white disabled:opacity-50">Отправить ссылку</button>
        </form>
        {message && <p role="status" className="mt-4">{message}</p>}
        {error && <p role="alert" className="mt-4 text-[var(--danger)]">{error}</p>}
        {download && <a href={download} className="mt-5 inline-block font-semibold text-[var(--accent)]">Скачать инструкцию</a>}
      </section>
    </main><Footer /></div>
}
