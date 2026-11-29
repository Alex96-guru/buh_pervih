/**
 * Imports Olga's paid Word instructions into the protected database storage.
 * Usage: npm run db:import-instructions -- "C:\\path\\to\\documents"
 * Run with --allow-remote only when intentionally importing to a remote database.
 * Re-running with unchanged files does not create duplicate products or files.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileTypeFromBuffer } from 'file-type'
import { pool } from './pool.mjs'
import { instructionManagerEmail } from '../instructions/config.mjs'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const MAX_BYTES = 20 * 1024 * 1024

export const instructions = [
  {
    slug: 'dobavit-okved-cherez-lk-ip',
    file: 'Добавление ОКВЭД.docx',
    title: 'Добавить ОКВЭД через ЛК налогоплательщика ИП',
    description: 'Пошаговое добавление кодов ОКВЭД через личный кабинет ИП на сайте ФНС с подписанием заявления электронной подписью.',
    amount: 300,
  },
  {
    slug: 'deklaraciya-usn-xml-cherez-lk-ip',
    file: 'Загрузка УСН в формате XML.docx',
    title: 'Как загрузить и отправить декларацию УСН в формате XML через ЛК налогоплательщика ИП',
    description: 'Загрузка готового XML-файла декларации УСН и отправка через ЛК ИП. Нужна ЭЦП/КЭП на флешке.',
    amount: 200,
  },
  {
    slug: 'izmenenie-obekta-nalogooblozheniya-usn',
    file: 'Изменение объекта налогообложения.docx',
    title: 'Изменение объекта налогообложения УСН через ЛК ИП',
    description: 'Пошаговая подача уведомления о смене объекта налогообложения УСН через личный кабинет ИП с выбором года изменения.',
    amount: 200,
  },
  {
    slug: 'zakrytie-ip-cherez-lk',
    file: 'Закрытие ИП через ЛК.docx',
    title: 'Закрытие ИП через ЛК налогоплательщика ИП',
    description: 'Подача заявления о прекращении деятельности ИП через личный кабинет. Нужна ЭЦП/КЭП на флешке Рутокен.',
    amount: 300,
  },
  {
    slug: 'uvedomlenie-usn-po-kvartalam',
    file: 'Уведомление об исчисленных суммах УСН.docx',
    title: 'Уведомление об исчисленных суммах УСН по кварталам',
    description: 'Заполнение и отправка уведомления через ЛК ИП. Описаны подписание КЭП и получение неквалифицированной электронной подписи.',
    amount: 300,
  },
]

export async function importInstructions(directory, { allowRemote = false, log = console.log } = {}) {
  if (!directory) throw new Error('Укажите папку с пятью Word-файлами')
  const databaseHost = new URL(process.env.DATABASE_URL).hostname
  if (!allowRemote && !['localhost', '127.0.0.1'].includes(databaseHost)) {
    throw new Error('Импорт в удалённую базу требует явного флага --allow-remote')
  }

  // Read and validate all files before changing any database rows.
  const files = []
  for (const item of instructions) {
    const data = await readFile(path.join(directory, item.file))
    if (!data.length || data.length > MAX_BYTES || (await fileTypeFromBuffer(data))?.mime !== DOCX_MIME) {
      throw new Error(`${item.file}: нужен настоящий файл .docx размером до 20 МБ`)
    }
    files.push({ ...item, data })
  }

  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query('SELECT pg_advisory_xact_lock($1)', [581014379])
    const { rows: managers } = await db.query(
      "SELECT id FROM users WHERE lower(email) = $1 AND role = 'admin'",
      [instructionManagerEmail],
    )
    if (managers.length !== 1) throw new Error('Учётная запись администратора инструкций не найдена')
    const managerId = managers[0].id
    const results = []

    for (const item of files) {
      const { rows: existing } = await db.query(
        `SELECT s.id, s.kind, s.instruction_file_id, f.data AS current_data
           FROM services s LEFT JOIN instruction_files f ON f.id = s.instruction_file_id
          WHERE s.slug = $1 FOR UPDATE OF s`,
        [item.slug],
      )
      if (existing[0] && existing[0].kind !== 'instruction') {
        throw new Error(`${item.slug}: адрес занят обычной услугой`)
      }

      let fileId = existing[0]?.instruction_file_id
      const sameFile = existing[0]?.current_data?.equals(item.data) ?? false
      if (!sameFile) {
        const { rows } = await db.query(
          'INSERT INTO instruction_files (name, size_bytes, data, uploaded_by) VALUES ($1, $2, $3, $4) RETURNING id',
          [item.file, item.data.length, item.data, managerId],
        )
        fileId = rows[0].id
      }

      if (existing[0]) {
        await db.query(
          `UPDATE services SET title = $2, description = $3, price = $4, price_amount = $5,
             instruction_file_id = $6, is_published = true WHERE id = $1`,
          [existing[0].id, item.title, item.description, `${item.amount} ₽`, item.amount, fileId],
        )
      } else {
        const { rows: positions } = await db.query(
          "SELECT coalesce(max(position), 0) + 10 AS next FROM services WHERE group_id = 'instructions'",
        )
        await db.query(
          `INSERT INTO services (slug, group_id, title, price, kind, description, price_amount,
             is_published, instruction_file_id, position)
           VALUES ($1, 'instructions', $2, $3, 'instruction', $4, $5, true, $6, $7)`,
          [item.slug, item.title, `${item.amount} ₽`, item.description, item.amount, fileId, positions[0].next],
        )
      }
      results.push(`${existing[0] ? 'Обновлена' : 'Добавлена'}: ${item.title} — ${item.amount} ₽${sameFile ? ' (файл уже был)' : ''}`)
    }
    await db.query('COMMIT')
    for (const line of results) log(line)
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const directory = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
  importInstructions(directory, { allowRemote: process.argv.includes('--allow-remote') })
    .then(() => pool.end())
    .catch(async (error) => {
      console.error(error.message)
      await pool.end()
      process.exitCode = 1
    })
}
