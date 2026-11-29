const SITE_ORIGIN = 'https://buh-pervih.ru'
const BRAND = 'Бухгалтерия Первых'

const publicPages = new Map([
  ['/', {
    title: 'Бухгалтерия Первых — бухгалтерское сопровождение для ИП и ООО',
    description: 'Бухгалтерское обслуживание ИП и ООО: учёт, отчётность, зарплата и налоги. Услуги и цены, консультации специалистов.',
  }],
  ['/services', {
    title: 'Услуги и цены — Бухгалтерия Первых',
    description: 'Бухгалтерские услуги для ИП, ООО и физических лиц, а также готовые инструкции. Описание услуг и цены.',
  }],
  ['/about', {
    title: 'О компании — Бухгалтерия Первых',
    description: 'Узнайте о команде и подходе Бухгалтерии Первых к сопровождению клиентов.',
  }],
  ['/contacts', {
    title: 'Контакты — Бухгалтерия Первых',
    description: 'Свяжитесь с Бухгалтерией Первых по вопросам бухгалтерских услуг и сотрудничества.',
  }],
  ['/privacy', {
    title: 'Политика обработки персональных данных — Бухгалтерия Первых',
    description: 'Политика обработки персональных данных сайта Бухгалтерия Первых.',
  }],
])

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char])
}

export async function seoForPath(pathname, db) {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname
  const staticPage = publicPages.get(path)
  if (staticPage) return { ...staticPage, canonical: `${SITE_ORIGIN}${path}`, indexable: true }

  const match = /^\/services\/([^/]+)$/.exec(path)
  if (match) {
    let slug
    try { slug = decodeURIComponent(match[1]) } catch { return { indexable: false } }
    const { rows } = await db.query(
      'SELECT title, description, audience FROM services WHERE slug = $1 AND is_published = true',
      [slug],
    )
    const service = rows[0]
    if (service) {
      const description = (service.description || service.audience || service.title).trim().slice(0, 160)
      return {
        title: `${service.title} — ${BRAND}`,
        description,
        canonical: `${SITE_ORIGIN}/services/${encodeURIComponent(slug)}`,
        indexable: true,
      }
    }
  }
  return { indexable: false }
}

export function renderSeoHtml(template, meta) {
  const title = escapeHtml(meta.title || BRAND)
  const description = escapeHtml(meta.description || '')
  const extra = meta.indexable
    ? `<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`
    : '<meta name="robots" content="noindex, nofollow, noarchive" />'
  return template
    .replace(/<title>.*?<\/title>/s, `<title>${title}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/>/s, `<meta name="description" content="${description}" />`)
    .replace('</head>', `    ${extra}\n  </head>`)
}

export async function sitemapXml(db) {
  const { rows } = await db.query(
    'SELECT slug, updated_at FROM services WHERE is_published = true ORDER BY slug',
  )
  const pages = [
    ...publicPages.keys(),
    ...rows.map(({ slug }) => `/services/${encodeURIComponent(slug)}`),
  ]
  const updated = new Map(rows.map(({ slug, updated_at }) => [
    `/services/${encodeURIComponent(slug)}`,
    new Date(updated_at).toISOString().slice(0, 10),
  ]))
  const entries = pages.map((path) => {
    const lastmod = updated.get(path)
    return `  <url><loc>${SITE_ORIGIN}${escapeHtml(path)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`
}
