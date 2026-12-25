import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import ProductList from './index.vue'

import { waitFor } from '~~/test/helpers/wait'

/**
 * Product list: search, an "active only" switch, a category filter and paging.
 * Each row names its categories and links to the product page.
 */
interface Row {
  id: number
  model: string
  name: string
  price: number | null
  active: boolean
  ordered: number
  quantity: number
  categoryIds: number[]
}

const ROWS: Row[] = [
  {
    id: 12,
    model: 'ART-1',
    name: 'Honig',
    price: 11.9,
    active: true,
    ordered: 1234,
    quantity: 5,
    categoryIds: [41, 99],
  },
  {
    id: 13,
    model: '',
    name: 'Karte',
    price: null,
    active: false,
    ordered: 0,
    quantity: 0,
    categoryIds: [],
  },
]

const CATEGORIES = [
  { id: 24, parentId: 0, name: 'Papeterie', path: ['Papeterie'], depth: 0 },
  { id: 41, parentId: 24, name: 'Postkarten', path: ['Papeterie', 'Postkarten'], depth: 1 },
]
registerEndpoint('/admin/api/categories', () => ({ categories: CATEGORIES }))

let rows: Row[] = []
let total = 0
let fail = false
let failMessage: string | undefined = 'kaputt'
const seen: Record<string, string>[] = []

const queryOf = (path: string) => Object.fromEntries(new URLSearchParams(path.split('?')[1] ?? ''))

registerEndpoint('/admin/api/products', (event) => {
  seen.push(queryOf(event.path))
  if (fail) throw createError({ statusCode: 500, statusMessage: failMessage })
  return { total, page: 1, limit: 50, products: rows }
})

let unmount: (() => void) | null = null

beforeEach(() => {
  rows = ROWS
  total = 2
  fail = false
  failMessage = 'kaputt'
  seen.length = 0
  clearNuxtData()
})

afterEach(() => {
  unmount?.()
  unmount = null
})

async function mount(route = '/admin/products') {
  const wrapper = await mountSuspended(ProductList, { route })
  unmount = () => {
    wrapper.unmount()
  }
  return wrapper
}

const query = () => useRouter().currentRoute.value.query

/**
 * Waits until the URL carries the expected parameters. A router push loads the
 * target route's chunk on the way, so how many ticks it needs is not something
 * a test can know in advance.
 */
async function urlBecomes(expected: Record<string, string | undefined>) {
  await waitFor(
    () => Object.entries(expected).every(([key, value]) => query()[key] === value),
    `URL ${JSON.stringify(expected)}, last seen ${JSON.stringify(query())}`,
  )
  await nextTick()
}

describe('the table', () => {
  it('shows a product with price, sales and state', async () => {
    const wrapper = await mount()
    const cells = wrapper
      .findAll('tbody tr')[0]
      .findAll('td')
      .map((c) => c.text())

    // 99 is missing from the tree: shown by its id rather than dropped.
    expect(cells).toStrictEqual([
      '12',
      'ART-1',
      'Honig',
      'Papeterie › Postkarten, #99',
      '11,90 €',
      '1.234',
      'aktiv',
    ])
  })

  it('links a product to its page', async () => {
    const wrapper = await mount()

    expect(wrapper.find('tbody a').attributes('href')).toBe('/admin/products/12')
  })

  it('marks what the legacy shop left blank', async () => {
    const wrapper = await mount()
    const cells = wrapper
      .findAll('tbody tr')[1]
      .findAll('td')
      .map((c) => c.text())

    // A missing price is not a price of zero.
    expect(cells).toStrictEqual(['13', '–', 'Karte', '–', '–', '0', 'inaktiv'])
  })

  it('says so when nothing matches', async () => {
    rows = []
    total = 0

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Keine Produkte gefunden.')
  })

  it('reports a failing query', async () => {
    fail = true

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Fehler beim Laden')
    expect(wrapper.text()).toContain('kaputt')
  })

  it('falls back to the raw error when the server sends no message', async () => {
    fail = true
    failMessage = undefined

    const wrapper = await mount()

    expect(wrapper.text()).toMatch(/Fehler beim Laden: .+/)
  })

  it('counts the whole result', async () => {
    total = 1234

    const wrapper = await mount()

    expect(wrapper.text()).toContain('1.234 Produkte')
  })
})

describe('filtering', () => {
  it('carries the search term into the URL', async () => {
    const wrapper = await mount()
    await wrapper.get('input[type="search"]').setValue('Honig')

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Suchen')!
      .trigger('click')
    await urlBecomes({ q: 'Honig' })

    expect(query().q).toBe('Honig')
  })

  it('searches on Enter as well', async () => {
    const wrapper = await mount()
    const input = wrapper.get('input[type="search"]')
    await input.setValue('ART-1')

    await input.trigger('keyup.enter')
    await urlBecomes({ q: 'ART-1' })

    expect(query().q).toBe('ART-1')
  })

  it('switches to active products only', async () => {
    const wrapper = await mount()

    await wrapper.get('input[type="checkbox"]').trigger('change')
    await urlBecomes({ active: '1' })

    expect(query().active).toBe('1')
  })

  it('switches back', async () => {
    const wrapper = await mount('/admin/products?active=1')
    expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true)

    await wrapper.get('input[type="checkbox"]').trigger('change')
    await urlBecomes({ active: undefined })

    expect(query().active).toBeUndefined()
  })

  it('passes all filters on to the API', async () => {
    await mount('/admin/products?q=Honig&active=1&category=41')

    expect(seen.at(-1)).toMatchObject({ q: 'Honig', active: '1', category: '41' })
  })

  it('offers every category by its path', async () => {
    const wrapper = await mount()
    const options = wrapper.findAll('select option').map((o) => o.text())

    expect(options).toStrictEqual(['alle Kategorien', 'Papeterie', 'Papeterie › Postkarten'])
  })

  it('narrows to a category, keeping the other filters', async () => {
    const wrapper = await mount('/admin/products?q=Karte&page=2')

    await wrapper.get('select').setValue('41')
    await urlBecomes({ category: '41' })

    // A new filter starts over on page 1.
    expect(query()).toStrictEqual({ q: 'Karte', category: '41' })
  })

  it('shows the active category filter and lifts it again', async () => {
    const wrapper = await mount('/admin/products?category=41')
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('41')

    await wrapper.get('select').setValue('')
    await urlBecomes({ category: undefined })

    expect(query().category).toBeUndefined()
  })
})

describe('paging', () => {
  it('stays hidden for a single page', async () => {
    const wrapper = await mount()

    expect(wrapper.text()).not.toContain('Seite')
  })

  it('appears once the result spills over', async () => {
    total = 120

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Seite 1 / 3')
  })

  it('keeps the search term while paging', async () => {
    total = 120
    const wrapper = await mount('/admin/products?q=Honig')

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Weiter'))!
      .trigger('click')
    await urlBecomes({ page: '2' })

    // Losing the term would silently page through the whole catalogue.
    expect(query()).toStrictEqual({ q: 'Honig', page: '2' })
  })

  it('leaves the first page out of the URL', async () => {
    total = 120
    const wrapper = await mount('/admin/products?page=2')

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Zurück'))!
      .trigger('click')
    await urlBecomes({ page: undefined })

    expect(query().page).toBeUndefined()
  })

  it('cannot go past either end', async () => {
    total = 120

    const first = await mount()
    expect(first.get('button[disabled]').text()).toContain('Zurück')
    first.unmount()

    const last = await mount('/admin/products?page=3')
    expect(last.findAll('button[disabled]').at(-1)?.text()).toContain('Weiter')
  })
})
