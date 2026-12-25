import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { readBody } from 'h3'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import ProductDetail from './[id].vue'

import { waitFor, waitForText } from '~~/test/helpers/wait'

/**
 * The product page: master data for reading, and the one thing that can be
 * changed — the category. A product the legacy admin linked into several
 * categories is pointed out, because saving collapses those links into one.
 */
const ID = 1139

function base() {
  return {
    id: ID,
    model: 'PK-60',
    name: 'Planetenkarte 2023/2024',
    price: 10,
    taxRate: 7,
    active: true,
    quantity: 4,
    ordered: 1234,
    dateAdded: '2023-09-01T10:00:00',
    lastModified: null as string | null,
    categoryIds: [29],
  }
}

const CATEGORIES = [
  { id: 21, parentId: 0, name: 'Bücher', path: ['Bücher'], depth: 0, shownInStorefront: true },
  {
    id: 29,
    parentId: 21,
    name: 'Karten',
    path: ['Bücher', 'Karten'],
    depth: 1,
    shownInStorefront: true,
  },
  {
    id: 24,
    parentId: 0,
    name: 'Papeterie',
    path: ['Papeterie'],
    depth: 0,
    shownInStorefront: true,
  },
  {
    id: 52,
    parentId: 0,
    name: 'Lebensmittel',
    path: ['Lebensmittel'],
    depth: 0,
    shownInStorefront: false,
  },
]

let detail: ReturnType<typeof base> | Record<string, unknown> = base()
let detailStatus = 200
let detailMessage: string | undefined = 'Datenbank weg'
let saveFails: string | null = null
const saves: unknown[] = []
let detailLoads = 0
let categoryLoads = 0

registerEndpoint(`/admin/api/products/${ID}`, () => {
  detailLoads++
  if (detailStatus !== 200) {
    throw createError({ statusCode: detailStatus, statusMessage: detailMessage })
  }
  return detail
})
registerEndpoint('/admin/api/categories', () => {
  categoryLoads++
  return { categories: CATEGORIES }
})
registerEndpoint(`/admin/api/products/${ID}/category`, {
  method: 'POST',
  handler: async (event) => {
    const body = await readBody(event)
    saves.push(body)
    if (saveFails) throw createError({ statusCode: 400, statusMessage: saveFails })
    detail = { ...detail, categoryIds: [body.categoryId] }
    return { ok: true, changed: true }
  },
})

let unmount: (() => void) | null = null

beforeEach(() => {
  detail = base()
  detailStatus = 200
  detailMessage = 'Datenbank weg'
  saveFails = null
  saves.length = 0
  detailLoads = 0
  categoryLoads = 0
  clearNuxtData()
})

afterEach(() => {
  unmount?.()
  unmount = null
})

async function mount() {
  const wrapper = await mountSuspended(ProductDetail, { route: `/admin/products/${ID}` })
  unmount = () => {
    wrapper.unmount()
  }
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mount>>

/** The master data as "label: value" pairs. */
function facts(w: Wrapper): Record<string, string> {
  const dts = w.findAll('dt').map((d) => d.text())
  const dds = w.findAll('dd').map((d) => d.text())
  return Object.fromEntries(dts.map((d, i) => [d, dds[i]]))
}

const saveButton = (w: Wrapper) => w.get('form button[type="submit"]')

describe('master data', () => {
  it('shows the product with net and gross price', async () => {
    const wrapper = await mount()

    expect(wrapper.get('h2').text()).toBe('Planetenkarte 2023/2024')
    expect(wrapper.text()).toContain('aktiv')
    expect(facts(wrapper)).toMatchObject({
      'Nr.': '1139',
      Modell: 'PK-60',
      'Preis (netto)': '10,00 €',
      'MwSt.': '7 %',
      'Preis (brutto)': '10,70 €',
      Bestand: '4',
      Verkauft: '1.234',
      Geändert: '–',
    })
  })

  it('marks what the legacy record left blank', async () => {
    detail = { ...base(), name: '', model: '', price: null, taxRate: null, active: false }

    const wrapper = await mount()

    expect(wrapper.get('h2').text()).toBe(`Produkt #${ID}`)
    expect(wrapper.text()).toContain('inaktiv')
    expect(facts(wrapper)).toMatchObject({
      Modell: '–',
      'Preis (netto)': '–',
      'MwSt.': '–',
      'Preis (brutto)': '–',
    })
  })

  it('has no gross price without a tax rate', async () => {
    detail = { ...base(), taxRate: null }

    const wrapper = await mount()

    expect(facts(wrapper)['Preis (brutto)']).toBe('–')
  })

  it('says so for an unknown product', async () => {
    detailStatus = 404

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Produkt nicht gefunden.')
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('reports other errors with their message', async () => {
    detailStatus = 500

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Datenbank weg')
  })

  it('falls back to the raw error when the server sends no message', async () => {
    detailStatus = 500
    detailMessage = undefined

    const wrapper = await mount()

    expect(wrapper.find('.bg-red-50').text()).not.toBe('')
  })
})

describe('category', () => {
  it('preselects the current category and offers all by path', async () => {
    const wrapper = await mount()
    const select = wrapper.get('form select')

    expect((select.element as HTMLSelectElement).value).toBe('29')
    expect(select.findAll('option').map((o) => o.text())).toStrictEqual([
      '– Kategorie wählen –',
      'Bücher',
      'Bücher › Karten',
      'Papeterie',
      'Lebensmittel (im neuen Shop ausgeblendet)',
    ])
  })

  it('only allows saving once a different category is chosen', async () => {
    const wrapper = await mount()
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()

    await wrapper.get('form select').setValue('24')

    expect(saveButton(wrapper).attributes('disabled')).toBeUndefined()
  })

  it('moves the product and reloads product and tree', async () => {
    const wrapper = await mount()
    const [details, trees] = [detailLoads, categoryLoads]

    await wrapper.get('form select').setValue('24')
    await wrapper.get('form').trigger('submit')
    await waitForText(wrapper, 'Kategorie gespeichert.')

    expect(saves).toStrictEqual([{ categoryId: 24 }])
    await waitFor(() => detailLoads > details && categoryLoads > trees, 'reload')
    await waitFor(
      () => saveButton(wrapper).attributes('disabled') !== undefined,
      'button disabled again',
    )
  })

  it('shows a refusal', async () => {
    saveFails = 'Kategorie nicht gefunden'
    const wrapper = await mount()

    await wrapper.get('form select').setValue('24')
    await wrapper.get('form').trigger('submit')
    await waitForText(wrapper, 'Fehler: Kategorie nicht gefunden')

    expect(wrapper.get('[role="status"]').classes()).toContain('text-red-600')
  })

  it('points out several legacy links and that saving replaces them', async () => {
    detail = { ...base(), categoryIds: [29, 24] }

    const wrapper = await mount()

    expect(wrapper.text()).toContain('in mehreren Kategorien verlinkt')
    expect(wrapper.findAll('form li').map((l) => l.text())).toStrictEqual([
      'Bücher › Karten',
      'Papeterie',
    ])
    expect((wrapper.get('form select').element as HTMLSelectElement).value).toBe('0')
  })

  it('warns about a product in no category', async () => {
    detail = { ...base(), categoryIds: [] }

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Keiner Kategorie zugeordnet')
    expect(saveButton(wrapper).attributes('disabled')).toBeDefined()
  })
})
