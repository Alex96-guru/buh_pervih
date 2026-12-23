import type { Service } from './catalog'

export const PICKER_TABS = [
  { id: 'start', tab: 'Начать', slug: 'zayavlenie-na-patent', subgroup: 'Начать' },
  { id: 'keep', tab: 'Вести', slug: 'vedenie-usn', subgroup: 'Вести' },
  { id: 'close', tab: 'Закрыть', slug: 'zakrytie-ip', subgroup: 'Закрыть' },
] as const

const FEATURED_SLUGS = [
  'vedenie-usn',
  'uvedomlenie-usn-dohody',
  'deklaraciya-usn-dohody',
  'nulevaya-usn-dohody',
  'zakrytie-ip',
  '3-ndfl-socialnye-vychety',
]

function publishedServices(services: Service[]): Service[] {
  return services.filter((service) => service.kind === 'service' && service.published)
}

export function pickerService(services: Service[], id: typeof PICKER_TABS[number]['id']): Service | null {
  const tab = PICKER_TABS.find((item) => item.id === id)
  if (!tab) return null
  const candidates = publishedServices(services)
  return candidates.find((service) => service.slug === tab.slug)
    ?? candidates.find((service) => service.group === 'ip' && service.subgroup === tab.subgroup)
    ?? null
}

export function homepageServices(services: Service[]): Service[] {
  const candidates = publishedServices(services)
  const selected = FEATURED_SLUGS.map((slug) => candidates.find((service) => service.slug === slug))
    .filter((service): service is Service => Boolean(service))
  for (const service of candidates) {
    if (selected.length >= 6) break
    if (!selected.some((item) => item.id === service.id)) selected.push(service)
  }
  return selected
}
