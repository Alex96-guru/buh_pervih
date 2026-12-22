import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Header } from '../components/Header'
import { Footer } from '../components/Footer'
import { ApiError, api } from '../lib/api'

export function VerifyEmailPage() {
  const started = useRef(false)
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'idle' | 'checking' | 'verified' | 'expired' | 'invalid' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const token = new URLSearchParams(location.hash.slice(1)).get('token')
    if (!token) return
    history.replaceState(null, '', location.pathname + location.search)
    setStatus('checking')
    void api.verifyEmail(token).then(({ message: result }) => {
      setMessage(result)
      setStatus('verified')
    }).catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : 'Не удалось подтвердить почту. Повторите позже.')
      setStatus(error instanceof ApiError && error.status === 410 ? 'expired'
        : error instanceof ApiError && [400, 409].includes(error.status) ? 'invalid' : 'error')
    })
  }, [])

  async function resend(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try { setMessage((await api.resendVerification(email)).message); setStatus('idle') }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось отправить письмо. Повторите позже.') }
    finally { setBusy(false) }
  }

  return <div className="min-h-screen bg-[var(--page-bg)]"><Header />
    <main className="mx-auto min-h-[50vh] max-w-[720px] px-5 py-16">
      <section className="rounded-[20px] border border-[var(--line)] bg-white p-6 lg:p-10">
        <h1 className="text-[30px] font-bold text-[var(--ink)]">Подтверждение электронной почты</h1>
        {status === 'checking' && <p role="status" className="mt-4 text-[var(--ink-2)]">Проверяем ссылку…</p>}
        {status === 'verified' ? <>
          <p role="status" className="mt-4 text-[var(--ink-2)]">{message}</p>
          <a href="/login" className="mt-6 inline-block rounded-[10px] bg-[var(--accent)] px-6 py-3 font-semibold text-white">Войти в личный кабинет</a>
        </> : <>
          {status === 'idle' && <p className="mt-4 text-[var(--ink-2)]">Откройте ссылку из письма. Если письмо не пришло, запросите новое.</p>}
          {['expired', 'invalid', 'error'].includes(status) && <p role="alert" className="mt-4 text-[var(--danger)]">{message}</p>}
          <form onSubmit={resend} className="mt-6 flex flex-col gap-3">
            <label htmlFor="verification-email" className="font-semibold text-[var(--ink)]">Адрес при регистрации</label>
            <input id="verification-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 rounded-[10px] border border-[var(--line)] px-3" placeholder="you@example.com" />
            <button type="submit" disabled={busy} className="min-h-12 rounded-[10px] bg-[var(--accent)] px-5 font-semibold text-white disabled:opacity-50">{busy ? 'Отправляем…' : 'Отправить письмо повторно'}</button>
          </form>
          {message && status === 'idle' && <p role="status" className="mt-4 text-[var(--ink-2)]">{message}</p>}
          {message && status === 'checking' && <p role="status" className="mt-4 text-[var(--ink-2)]">{message}</p>}
          <a href="/login" className="mt-6 inline-block font-semibold text-[var(--accent)] hover:underline">Вернуться ко входу</a>
        </>}
      </section>
    </main><Footer /></div>
}
