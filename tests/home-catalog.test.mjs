import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/home-catalog.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
const { homepageServices, pickerService } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

function item(slug, overrides = {}) {
  return {
    id: slug, slug, group: 'ip', subgroup: 'Вести', kind: 'service', published: true,
    title: slug, price: '100 ₽', needs: [{ text: 'ИНН' }], ...overrides,
  }
}

test('homepage reads updated service data and ignores unpublished or instruction entries', () => {
  const updated = item('vedenie-usn', { title: 'Новое название', price: '2 750 ₽', needs: [{ text: 'Новый документ' }] })
  const catalog = [
    updated,
    item('uvedomlenie-usn-dohody', { published: false }),
    item('deklaraciya-usn-dohody'),
    item('nulevaya-usn-dohody'),
    item('zakrytie-ip', { subgroup: 'Закрыть' }),
    item('3-ndfl-socialnye-vychety', { group: 'person' }),
    item('next-service'),
    item('docx-file', { kind: 'instruction', group: 'instructions' }),
  ]
  const selected = homepageServices(catalog)
  assert.equal(selected.length, 6)
  assert.strictEqual(selected[0], updated)
  assert.equal(selected[0].price, '2 750 ₽')
  assert.deepEqual(selected[0].needs, [{ text: 'Новый документ' }])
  assert.ok(selected.some((service) => service.slug === 'next-service'))
  assert.ok(!selected.some((service) => service.kind === 'instruction' || !service.published))
  assert.equal(pickerService(catalog, 'keep')?.title, 'Новое название')
  assert.equal(pickerService(catalog, 'close')?.slug, 'zakrytie-ip')
})
