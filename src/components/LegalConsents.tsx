import { useEffect, useId, useState } from 'react'
import { api } from '../lib/api'
import type { LegalConsentConfig, LegalConsentSelection } from '../lib/api'

export function useLegalConsentConfig() {
  const [config, setConfig] = useState<LegalConsentConfig | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api.legalConsentConfig().then((result) => { if (active) setConfig(result) })
      .catch(() => { if (active) setError('Не удалось загрузить документы. Обновите страницу.') })
    return () => { active = false }
  }, [])
  return { config, error }
}

export function hasRequiredConsents(config: LegalConsentConfig | null, value: LegalConsentSelection, offer: boolean) {
  return Boolean(config && (!config.enabled || (value.personalData && (!offer || value.publicOffer))))
}

export function LegalConsents({ config, value, onChange, offer, error }: {
  config: LegalConsentConfig | null
  value: LegalConsentSelection
  onChange: (value: LegalConsentSelection) => void
  offer: boolean
  error?: string
}) {
  const id = useId()
  if (!config?.enabled) return null
  return <fieldset className="flex w-full flex-col gap-3 text-[14px] leading-5 text-[var(--ink)]">
    <legend className="sr-only">Юридические документы</legend>
    <div className="flex items-start gap-2">
      <input id={`${id}-personal`} type="checkbox" required checked={value.personalData}
        onChange={(event) => onChange({ ...value, personalData: event.target.checked })}
        className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
      <div className="min-w-0">
        <label htmlFor={`${id}-personal`} className="block">Я даю согласие на обработку персональных данных.</label>
        <a href={config.documents.personalData.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block font-semibold text-[var(--accent)] hover:underline">Открыть документ</a>
      </div>
    </div>
    {offer && <div className="flex items-start gap-2">
      <input id={`${id}-offer`} type="checkbox" required checked={value.publicOffer}
        onChange={(event) => onChange({ ...value, publicOffer: event.target.checked })}
        className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
      <div className="min-w-0">
        <label htmlFor={`${id}-offer`} className="block">Я принимаю публичную оферту.</label>
        <a href={config.documents.publicOffer.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block font-semibold text-[var(--accent)] hover:underline">Открыть документ</a>
      </div>
    </div>}
    {error && <p role="alert" className="font-medium text-[var(--danger)]">{error}</p>}
  </fieldset>
}
