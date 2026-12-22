import { Router } from 'express'
import { pool } from '../db/pool.mjs'
import { hashPassword, verifyPassword } from '../auth/passwords.mjs'
import {
  SESSION_COOKIE,
  cookieOptions,
  createSession,
  destroySession,
} from '../auth/sessions.mjs'
import { EMAIL_VERIFY_RESEND_COOLDOWN } from '../auth/config.mjs'
import { hashVerificationToken, newVerificationToken, sendVerificationEmail, verificationMailConfigured, verificationRequired } from '../auth/email-verification.mjs'
import { isInstructionManager } from '../instructions/config.mjs'
import { consumeAuthLimit, resetAuthLimit } from '../auth/rate-limit.mjs'
import { checkActionConsents, recordActionConsents } from '../legal/consents.mjs'

export const authRouter = Router()

/** Наружу отдаём только безопасные поля: ни хеша, ни служебных отметок. */
function publicUser(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    clientType: row.client_type,
    role: row.role,
    instructionManager: isInstructionManager(row),
    emailVerified: row.email_verified_at !== null,
  }
}

function digits(value) {
  return String(value ?? '').replace(/\D/g, '')
}

/** Телефон хранится цифрами и всегда начинается с 7. */
function normalizePhone(value) {
  let d = digits(value)
  if (d.startsWith('8')) d = `7${d.slice(1)}`
  if (d.length === 10) d = `7${d}`
  return d
}

function badRequest(res, field, message) {
  return res.status(400).json({ error: message, field })
}

authRouter.post('/register', async (req, res, next) => {
  try {
    const retryAfter = await consumeAuthLimit('register-ip', req.ip, 5, 3600)
    if (retryAfter) {
      res.set('Retry-After', String(retryAfter))
      return res.status(429).json({ error: 'Слишком много попыток. Повторите позже' })
    }
    const { fullName, email, phone, password, clientType, companyName, inn } = req.body ?? {}

    if (typeof fullName !== 'string' || typeof email !== 'string' ||
        typeof phone !== 'string' || typeof password !== 'string' ||
        typeof clientType !== 'string' ||
        (companyName != null && typeof companyName !== 'string') ||
        (inn != null && typeof inn !== 'string')) {
      return res.status(400).json({ error: 'Некорректные данные регистрации' })
    }
    const name = fullName.trim()
    if (name.length < 2 || name.length > 200) return badRequest(res, 'fullName', 'Укажите имя до 200 символов')

    const mail = email.trim().toLowerCase()
    if (mail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) {
      return badRequest(res, 'email', 'Укажите адрес электронной почты')
    }

    const tel = normalizePhone(phone)
    if (!/^7\d{10}$/.test(tel)) return badRequest(res, 'phone', 'Номер неполный')

    if (password.length < 8 || password.length > 256) {
      return badRequest(res, 'password', 'Пароль должен содержать от 8 до 256 символов')
    }

    if (!['ip', 'ooo', 'person'].includes(clientType)) return badRequest(res, 'clientType', 'Выберите тип клиента')
    const type = clientType
    if (companyName && companyName.length > 300) return badRequest(res, 'companyName', 'Название слишком длинное')

    const innDigits = digits(inn)
    if (type === 'ooo' && innDigits.length !== 10) {
      return badRequest(res, 'inn', 'ИНН организации состоит из 10 цифр')
    }
    if (type === 'ip' && innDigits && innDigits.length !== 12) {
      return badRequest(res, 'inn', 'ИНН предпринимателя состоит из 12 цифр')
    }

    const legal = checkActionConsents(req.body, 'registration')
    if (!legal.ok) return res.status(legal.status).json({ error: legal.error, field: legal.field })

    const passwordHash = await hashPassword(password)

    const verification = newVerificationToken()
    const db = await pool.connect()
    let rows
    try {
      await db.query('BEGIN')
      const inserted = await db.query(
        `INSERT INTO users (email, password_hash, full_name, phone, client_type, company_name, inn,
                            role, email_verified_at, email_verification_required_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
         RETURNING *`,
        [mail, passwordHash, name, tel, type, companyName?.trim() || null,
          innDigits || null, 'client', null],
      )
      rows = inserted.rows
      await db.query(
        `INSERT INTO user_tokens (user_id, purpose, token_hash, sent_to, expires_at, created_ip)
         VALUES ($1, 'email_verify', $2, $3, $4, $5)`,
        [rows[0].id, verification.hash, mail, verification.expiresAt, req.ip],
      )
      await recordActionConsents(db, legal.config, 'registration', { userId: rows[0].id })
      await db.query('COMMIT')
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally { db.release() }

    let emailSent = false
    try {
      await sendVerificationEmail(mail, verification.token)
      emailSent = true
    } catch {
      // Не оставляем активную ссылку, если почтовый провайдер не принял письмо.
      await pool.query('UPDATE user_tokens SET used_at = now() WHERE token_hash = $1', [verification.hash])
    }
    return res.status(201).json({ user: publicUser(rows[0]), needsEmailVerification: true, emailSent })
  } catch (err) {
    // 23505 — нарушение уникальности: почта или телефон уже заняты.
    if (err.code === '23505') {
      const field = err.constraint === 'users_phone_key' ? 'phone' : 'email'
      return res.status(409).json({
        error: field === 'phone' ? 'Этот телефон уже зарегистрирован' : 'Эта почта уже занята',
        field,
      })
    }
    return next(err)
  }
})

authRouter.post('/resend-verification', async (req, res, next) => {
  try {
    const email = req.body?.email
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      return badRequest(res, 'email', 'Укажите адрес электронной почты')
    }
    const mail = email.trim().toLowerCase()
    const ipRetry = await consumeAuthLimit('verify-resend-ip', req.ip, 20, 3600)
    const mailRetry = await consumeAuthLimit('verify-resend-email', mail, 3, 3600)
    if (ipRetry || mailRetry) {
      res.set('Retry-After', String(Math.max(ipRetry, mailRetry)))
      return res.status(429).json({ error: 'Слишком много запросов. Повторите позже' })
    }
    if (!verificationMailConfigured()) return res.status(503).json({ error: 'Отправка писем временно недоступна. Повторите позже' })

    const db = await pool.connect()
    let verification = null
    try {
      await db.query('BEGIN')
      const { rows } = await db.query('SELECT id, email, email_verified_at, email_verification_required_at FROM users WHERE lower(email) = $1 FOR UPDATE', [mail])
      const user = rows[0]
      if (user && verificationRequired(user)) {
        const latest = await db.query(
          `SELECT created_at FROM user_tokens
            WHERE user_id = $1 AND purpose = 'email_verify' AND used_at IS NULL AND expires_at > now()
            ORDER BY created_at DESC LIMIT 1`, [user.id],
        )
        if (!latest.rows[0] || Date.now() - new Date(latest.rows[0].created_at).getTime() >= EMAIL_VERIFY_RESEND_COOLDOWN) {
          verification = newVerificationToken()
          await db.query(
            `INSERT INTO user_tokens (user_id, purpose, token_hash, sent_to, expires_at, created_ip)
             VALUES ($1, 'email_verify', $2, $3, $4, $5)`,
            [user.id, verification.hash, mail, verification.expiresAt, req.ip],
          )
          verification.userId = user.id
        }
      }
      await db.query('COMMIT')
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally { db.release() }

    if (verification) {
      try {
        await sendVerificationEmail(mail, verification.token)
        await pool.query(
          `UPDATE user_tokens SET used_at = now()
            WHERE user_id = $1 AND purpose = 'email_verify' AND token_hash <> $2 AND used_at IS NULL`,
          [verification.userId, verification.hash],
        )
      } catch {
        await pool.query('UPDATE user_tokens SET used_at = now() WHERE token_hash = $1', [verification.hash])
      }
    }
    return res.status(202).json({ message: 'Если аккаунт ожидает подтверждения, мы отправим письмо. Проверьте также папку «Спам».' })
  } catch (err) { return next(err) }
})

authRouter.post('/verify-email', async (req, res, next) => {
  const token = req.body?.token
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return res.status(400).json({ error: 'Ссылка недействительна. Запросите новое письмо.' })
  }
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    // Берём блокировки в том же порядке, что и повторная отправка: сначала
    // пользователь, затем токен. Иначе параллельные запросы могут зайти в deadlock.
    const owner = await db.query(
      "SELECT user_id FROM user_tokens WHERE token_hash = $1 AND purpose = 'email_verify'",
      [hashVerificationToken(token)],
    )
    if (!owner.rows[0]) {
      await db.query('ROLLBACK')
      return res.status(400).json({ error: 'Ссылка недействительна. Запросите новое письмо.' })
    }
    await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [owner.rows[0].user_id])
    const { rows } = await db.query(
      `SELECT t.id, t.user_id, t.sent_to, t.expires_at, t.used_at,
              u.email, u.email_verified_at, u.email_verification_required_at
         FROM user_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = $1 AND t.purpose = 'email_verify' FOR UPDATE OF t`,
      [hashVerificationToken(token)],
    )
    const record = rows[0]
    if (!record) {
      await db.query('ROLLBACK')
      return res.status(400).json({ error: 'Ссылка недействительна. Запросите новое письмо.' })
    }
    if (record.used_at || record.email_verified_at || !record.email_verification_required_at || record.email.toLowerCase() !== record.sent_to.toLowerCase()) {
      await db.query('ROLLBACK')
      return res.status(409).json({ error: 'Ссылка уже использована или адрес почты изменён. Запросите новое письмо.' })
    }
    if (new Date(record.expires_at).getTime() <= Date.now()) {
      await db.query('ROLLBACK')
      return res.status(410).json({ error: 'Срок действия ссылки истёк. Запросите новое письмо.' })
    }
    const updated = await db.query(
      `UPDATE users SET email_verified_at = now()
        WHERE id = $1 AND email_verified_at IS NULL AND lower(email) = $2 RETURNING id`,
      [record.user_id, record.sent_to.toLowerCase()],
    )
    if (!updated.rowCount) {
      await db.query('ROLLBACK')
      return res.status(409).json({ error: 'Адрес почты уже подтверждён или изменён.' })
    }
    await db.query(
      `UPDATE user_tokens SET used_at = now()
        WHERE user_id = $1 AND purpose = 'email_verify' AND used_at IS NULL`,
      [record.user_id],
    )
    await db.query('COMMIT')
    return res.json({ message: 'Почта подтверждена. Теперь вы можете войти в личный кабинет.' })
  } catch (err) {
    await db.query('ROLLBACK')
    return next(err)
  } finally { db.release() }
})

authRouter.post('/login', async (req, res, next) => {
  try {
    const { login, password } = req.body ?? {}
    if (typeof login !== 'string' || typeof password !== 'string' ||
        !login.trim() || !password || login.length > 254 || password.length > 256) {
      return badRequest(res, 'login', 'Введите телефон или почту и пароль')
    }
    const raw = login.trim()

    const byEmail = raw.includes('@')
    const account = byEmail ? raw.toLowerCase() : normalizePhone(raw)
    const ipRetry = await consumeAuthLimit('login-ip', req.ip, 30, 900)
    const accountRetry = await consumeAuthLimit('login-account', account, 10, 900)
    if (ipRetry || accountRetry) {
      res.set('Retry-After', String(Math.max(ipRetry, accountRetry)))
      return res.status(429).json({ error: 'Слишком много попыток входа. Повторите позже' })
    }
    const { rows } = byEmail
      ? await pool.query('SELECT * FROM users WHERE lower(email) = $1', [account])
      : await pool.query('SELECT * FROM users WHERE phone = $1', [account])

    let user = rows[0]

    // Пароль проверяем даже когда пользователь не найден: иначе по скорости
    // ответа можно узнать, зарегистрирован ли такой телефон.
    const ok = user
      ? await verifyPassword(password, user.password_hash)
      : await verifyPassword(password, 'scrypt$16384$8$1$AAAA$AAAA')

    if (!user || !ok) {
      return res.status(401).json({ error: 'Неверный логин или пароль', field: 'password' })
    }

    if (verificationRequired(user)) {
      return res.status(403).json({
        error: 'Подтвердите почту — мы отправили письмо со ссылкой',
        field: 'login',
        needsEmailVerification: true,
      })
    }

    await resetAuthLimit('login-account', account)

    const { token } = await createSession(user.id, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    })
    res.cookie(SESSION_COOKIE, token, cookieOptions())
    return res.json({ user: publicUser(user) })
  } catch (err) {
    return next(err)
  }
})

authRouter.post('/logout', async (req, res, next) => {
  try {
    await destroySession(req.cookies?.[SESSION_COOKIE])
    res.clearCookie(SESSION_COOKIE, { ...cookieOptions(), maxAge: undefined })
    return res.status(204).end()
  } catch (err) {
    return next(err)
  }
})

authRouter.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Не авторизован' })
  return res.json({ user: publicUser(req.user) })
})
