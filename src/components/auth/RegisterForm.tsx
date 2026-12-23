import { useState } from 'react'
import type { FormEvent } from 'react'
import { Field, PasswordField, Segmented, SubmitButton } from './fields'
import { useAuth } from '../../lib/auth'
import { ApiError, api } from '../../lib/api'
import type { ClientType } from '../../lib/api'
import type { LegalConsentSelection } from '../../lib/api'
import { hasRequiredConsents, LegalConsents, useLegalConsentConfig } from '../LegalConsents'
import {
  formatPhone,
  phoneDigits,
  validateCompany,
  validateEmail,
  validateInn,
  validateName,
  validatePassword,
  validatePhone,
} from '../../lib/validation'

const TYPES: Array<{ value: ClientType; label: string }> = [
  { value: 'ip', label: 'ИП' },
  { value: 'ooo', label: 'ООО' },
  { value: 'person', label: 'Физлицо' },
]

type Field_ = 'companyName' | 'inn' | 'fullName' | 'phone' | 'email' | 'password'
type Errors = Partial<Record<Field_, string>>
const FIELD_LABELS: Record<Field_, string> = {
  companyName: 'Название компании', inn: 'ИНН', fullName: 'Ваше имя',
  phone: 'Телефон', email: 'Почта', password: 'Пароль',
}

export function RegisterForm({ onSwitchToLogin }: { onSwitchToLogin: () => void }) {
  const { signedIn } = useAuth()

  const [clientType, setClientType] = useState<ClientType>('ip')
  const [companyName, setCompanyName] = useState('')
  const [inn, setInn] = useState('')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState('')
  const [sending, setSending] = useState(false)
  const [registered, setRegistered] = useState(false)
  const [emailSent, setEmailSent] = useState(false)
  const { config: legalConfig, error: legalConfigError } = useLegalConsentConfig()
  const [consents, setConsents] = useState<LegalConsentSelection>({ personalData: false, publicOffer: false })
  const [consentError, setConsentError] = useState('')
  const firstInvalid = (Object.entries(errors) as Array<[Field_, string | undefined]>).find(([, message]) => Boolean(message))
  const errorSummary = formError || consentError || (firstInvalid
    ? `Проверьте поле «${FIELD_LABELS[firstInvalid[0]]}»: ${firstInvalid[1]}`
    : '')

  function validate(): Errors {
    const next: Errors = {}

    if (clientType === 'ooo') {
      const company = validateCompany(companyName)
      if (company) next.companyName = company

      const companyInn = validateInn(inn, 10, true)
      if (companyInn) next.inn = companyInn
    }

    if (clientType === 'ip') {
      const ipInn = validateInn(inn, 12, false)
      if (ipInn) next.inn = ipInn
    }

    const name = validateName(fullName)
    if (name) next.fullName = name

    const tel = validatePhone(phone)
    if (tel) next.phone = tel

    // Почта нужна для связи по заказу.
    const mail = validateEmail(email, true)
    if (mail) next.email = mail

    const pass = validatePassword(password)
    if (pass) next.password = pass

    return next
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError('')

    const found = validate()
    setErrors(found)
    if (Object.keys(found).length > 0) return
    if (!hasRequiredConsents(legalConfig, consents, false)) {
      setConsentError('Подтвердите согласие на обработку персональных данных')
      return
    }
    setConsentError('')

    setSending(true)
    try {
      const result = await api.register({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phoneDigits(phone),
        password,
        clientType,
        companyName: companyName.trim() || undefined,
        inn: inn || undefined,
        consents,
      })

      if (result.needsEmailVerification) {
        setRegistered(true)
        setEmailSent(Boolean(result.emailSent))
        setPassword('')
      } else signedIn(result.user)
    } catch (err) {
      if (err instanceof ApiError && err.field === 'consents') {
        setConsentError(err.message)
      } else if (err instanceof ApiError && err.field) {
        setErrors({ [err.field]: err.message })
      } else {
        setFormError(err instanceof Error ? err.message : 'Не удалось зарегистрироваться')
      }
    } finally {
      setSending(false)
    }
  }

  function clear(field: Field_) {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev))
    setFormError('')
  }

  if (registered) return (
    <div className="w-full max-w-[440px] rounded-[20px] border border-[var(--line)] bg-white p-6 text-center lg:p-8">
      <h2 className="text-[28px] font-bold text-[var(--ink)]">Подтвердите почту</h2>
      <p role="status" className="mt-4 text-[var(--ink-2)]">
        {emailSent
          ? <>Мы отправили письмо со ссылкой на <strong>{email.trim().toLowerCase()}</strong>. Ссылка действует 24 часа. Проверьте также папку «Спам».</>
          : <>Аккаунт создан, но письмо на <strong>{email.trim().toLowerCase()}</strong> пока не отправлено. Запросите письмо повторно.</>}
      </p>
      <a href="/verify-email" className="mt-6 inline-block font-semibold text-[var(--accent)] hover:underline">Отправить письмо повторно</a>
    </div>
  )

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <div className="flex flex-col items-center gap-[10px] text-center">
        <h2 className="text-[28px] font-bold text-[var(--ink)] lg:text-[40px]">Регистрация</h2>
        <p className="text-[16px] text-[var(--ink-2)] lg:text-[17px]">
          Создайте аккаунт, чтобы отправлять заявки и следить за статусом
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="flex w-full flex-col items-start gap-[18px] rounded-[20px] border border-[var(--line)] bg-white p-6 lg:w-[440px] lg:p-8"
      >
        <Segmented
          label="Кто вы"
          value={clientType}
          options={TYPES}
          onChange={(next) => {
            setClientType(next)
            setErrors({})
            setInn('')
            setCompanyName('')
          }}
        />

        {clientType === 'ooo' && (
          <>
            <Field
              label="Название компании"
              value={companyName}
              onChange={(e) => {
                setCompanyName(e.target.value)
                clear('companyName')
              }}
              placeholder="ООО «Ромашка»"
              error={errors.companyName}
            />
            <Field
              label="ИНН компании"
              value={inn}
              onChange={(e) => {
                setInn(e.target.value.replace(/\D/g, '').slice(0, 10))
                clear('inn')
              }}
              placeholder="10 цифр"
              inputMode="numeric"
              error={errors.inn}
            />
          </>
        )}

        <Field
          label="Ваше имя"
          value={fullName}
          onChange={(e) => {
            setFullName(e.target.value)
            clear('fullName')
          }}
          autoComplete="name"
          placeholder={clientType === 'ooo' ? 'Контактное лицо' : 'Как к вам обращаться'}
          error={errors.fullName}
        />

        {clientType === 'ip' && (
          <Field
            label="ИНН"
            value={inn}
            onChange={(e) => {
              setInn(e.target.value.replace(/\D/g, '').slice(0, 12))
              clear('inn')
            }}
            placeholder="12 цифр"
            inputMode="numeric"
            optional
            error={errors.inn}
          />
        )}

        <Field
          label="Телефон"
          value={phone}
          onChange={(e) => {
            setPhone(formatPhone(e.target.value))
            clear('phone')
          }}
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          placeholder="+7 900 000-00-00"
          error={errors.phone}
        />

        <Field
          label="Почта"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            clear('email')
          }}
          type="email"
          autoComplete="email"
          placeholder="you@mail.ru"
          error={errors.email}
        />

        <PasswordField
          label="Пароль"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            clear('password')
          }}
          autoComplete="new-password"
          placeholder="Минимум 8 символов"
          error={errors.password}
        />

        <LegalConsents config={legalConfig} value={consents} onChange={(value) => { setConsents(value); setConsentError('') }} offer={false} error={consentError} />
        {legalConfigError && <p role="alert" className="text-[14px] text-[var(--danger)]">{legalConfigError}</p>}

        {errorSummary && <p role="alert" className="w-full text-[14px] font-medium text-[var(--danger)]">{errorSummary}</p>}

        <SubmitButton disabled={sending || !legalConfig || Boolean(legalConfigError)}>
          {sending ? 'Отправляем…' : 'Зарегистрироваться'}
        </SubmitButton>

        {!legalConfig?.enabled && <p className="w-full text-[14px] leading-[20px] text-[var(--ink-2)]">
          Нажимая кнопку, вы соглашаетесь с{' '}
          <a href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-[var(--accent)] hover:underline">условиями обработки персональных данных</a>.
        </p>}
      </form>

      <p className="flex items-center gap-[6px] text-[15px] text-[var(--ink-2)]">
        Уже есть аккаунт?
        <button
          type="button"
          onClick={onSwitchToLogin}
          className="cursor-pointer text-[15px] font-bold text-[var(--accent)] hover:underline"
        >
          Войти
        </button>
      </p>
    </div>
  )
}
