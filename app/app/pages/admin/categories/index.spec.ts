import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { readBody } from 'h3'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import CategoryList from './index.vue'

import { waitFor, waitForText } from '~~/test/helpers/wait'

/**
 * The category tree: one row per category, indented by depth, with arrows to
 * move it among its siblings and an inline form to rename it or hang it under
 * another category. The parent choice leaves out the category itself and
 * everything below it — the server refuses those.
 */
function cat(id: number, parentId: number, path: string[], over: Record<string, unknown> = {}) {
  return {
    id,
    parentId,
    name: path.at(-1),
    path,
    slug: '',
    depth: path.length - 1,
    productCount: 0,
    shownInStorefront: true,
    ...over,
  }
}

const tree = () => [
  cat(21, 0, ['Bücher']),
  cat(29, 21, ['Bücher', 'Karten'], { productCount: 12 }),
  cat(24, 0, ['Papeterie']),
  cat(41, 24, ['Papeterie', 'Postkarten'], { productCount: 1234 }),
  cat(52, 0, ['Lebensmittel'], { shownInStorefront: false }),
]

let categories: ReturnType<typeof tree> = []
let loadFails = false
let loads = 0
let loadMessage: string | undefined = 'kaputt'
let saveFails: string | null = null
let saveResult = { changed: true }
const saves: { id: number; body: unknown }[] = []

registerEndpoint('/admin/api/categories', () => {
  loads++
  if (loadFails) throw createError({ statusCode: 500, statusMessage: loadMessage })
  return { categories }
})
function saveEndpoint(id: number) {
  registerEndpoint(`/admin/api/categories/${id}`, {
    method: 'POST',
    handler: async (event) => {
      saves.push({ id, body: await readBody(event) })
      if (saveFails) throw createError({ statusCode: 400, statusMessage: saveFails })
      return saveResult
    },
  })
}
;[21, 29, 24].forEach(saveEndpoint)

let moveFails: string | null = null
const moves: { id: number; body: unknown }[] = []
function moveEndpoint(id: number) {
  registerEndpoint(`/admin/api/categories/${id}/move`, {
    method: 'POST',
    handler: async (event) => {
      moves.push({ id, body: await readBody(event) })
      if (moveFails) throw createError({ statusCode: 500, statusMessage: moveFails })
      return { changed: true }
    },
  })
}
;[24, 52].forEach(moveEndpoint)

let unmount: (() => void) | null = null

beforeEach(() => {
  categories = tree()
  loadFails = false
  loadMessage = 'kaputt'
  saveFails = null
  saveResult = { changed: true }
  saves.length = 0
  moveFails = null
  moves.length = 0
  clearNuxtData()
})

afterEach(() => {
  unmount?.()
  unmount = null
})

async function mount() {
  const wrapper = await mountSuspended(CategoryList, { route: '/admin/categories' })
  unmount = () => {
    wrapper.unmount()
  }
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mount>>

/** The second cell holds the name; the first one the arrows. */
const nameCell = (r: ReturnType<Wrapper['find']>) => r.findAll('td')[1]

const rowOf = (w: Wrapper, name: string) =>
  w.findAll('tbody tr').find((r) => r.findAll('td')[1]?.text().startsWith(name))!

const arrow = (w: Wrapper, name: string, direction: 'oben' | 'unten') =>
  w.get(`button[aria-label="${name} nach ${direction}"]`)

async function edit(w: Wrapper, name: string) {
  await w.get(`button[aria-label="${name} bearbeiten"]`).trigger('click')
}

describe('the tree', () => {
  it('lists every category, indented by depth', async () => {
    const wrapper = await mount()

    expect(nameCell(rowOf(wrapper, 'Karten')).attributes('style')).toContain('padding-left: 2.5rem')
    expect(nameCell(rowOf(wrapper, 'Bücher')).attributes('style')).toContain('padding-left: 1rem')
  })

  it('links the product count to the filtered product list', async () => {
    const wrapper = await mount()
    const link = rowOf(wrapper, 'Postkarten').find('a')

    expect(link.text()).toBe('1.234')
    expect(link.attributes('href')).toBe('/admin/products?category=41')
    expect(rowOf(wrapper, 'Papeterie').find('a').exists()).toBe(false)
  })

  it('flags a category the new shop does not show', async () => {
    const wrapper = await mount()

    expect(rowOf(wrapper, 'Lebensmittel').text()).toContain('im neuen Shop ausgeblendet')
    expect(rowOf(wrapper, 'Papeterie').text()).not.toContain('ausgeblendet')
  })

  it('says so when there are no categories', async () => {
    categories = []

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Keine Kategorien.')
  })

  it('reports a failing load', async () => {
    loadFails = true

    const wrapper = await mount()

    expect(wrapper.text()).toContain('Fehler beim Laden: kaputt')
  })

  it('falls back to the raw error when the server sends no message', async () => {
    loadFails = true
    loadMessage = undefined

    const wrapper = await mount()

    expect(wrapper.text()).toMatch(/Fehler beim Laden: .+/)
  })
})

describe('order', () => {
  it('offers only the moves that exist among the siblings', async () => {
    const wrapper = await mount()
    const disabled = (name: string, direction: 'oben' | 'unten') =>
      arrow(wrapper, name, direction).attributes('disabled') !== undefined

    expect(disabled('Bücher', 'oben')).toBe(true)
    expect(disabled('Bücher', 'unten')).toBe(false)
    expect(disabled('Lebensmittel', 'unten')).toBe(true)
    // Below Bücher, Karten has no siblings at all.
    expect(disabled('Karten', 'oben')).toBe(true)
    expect(disabled('Karten', 'unten')).toBe(true)
  })

  it('moves a category and reloads the tree', async () => {
    const wrapper = await mount()
    const before = loads

    await arrow(wrapper, 'Papeterie', 'oben').trigger('click')
    await waitFor(() => loads > before, 'tree reloaded')

    expect(moves).toStrictEqual([{ id: 24, body: { direction: 'up' } }])
  })

  it('moves down as well', async () => {
    const wrapper = await mount()

    await arrow(wrapper, 'Papeterie', 'unten').trigger('click')
    await waitFor(() => moves.length === 1, 'move sent')

    expect(moves[0].body).toStrictEqual({ direction: 'down' })
  })

  it('reports a failed move', async () => {
    moveFails = 'Datenbank weg'
    const wrapper = await mount()

    await arrow(wrapper, 'Lebensmittel', 'oben').trigger('click')
    await waitForText(wrapper, 'Fehler: Datenbank weg')

    expect(wrapper.get('[role="status"]').classes()).toContain('text-red-600')
  })
})

describe('editing', () => {
  it('opens a form filled with name and parent', async () => {
    const wrapper = await mount()

    await edit(wrapper, 'Karten')

    expect((wrapper.get('form input').element as HTMLInputElement).value).toBe('Karten')
    expect((wrapper.get('form select').element as HTMLSelectElement).value).toBe('21')
  })

  it('does not offer the category itself or its subtree as parent', async () => {
    const wrapper = await mount()

    await edit(wrapper, 'Papeterie')
    const options = wrapper.findAll('form select option').map((o) => o.text())

    expect(options).toStrictEqual([
      '– oberste Ebene –',
      'Bücher',
      'Bücher › Karten',
      'Lebensmittel',
    ])
  })

  it('renames and moves — Karten become Planetenkarten in Papeterie', async () => {
    const wrapper = await mount()
    await edit(wrapper, 'Karten')

    await wrapper.get('form input').setValue('Planetenkarten')
    await wrapper.get('form select').setValue('24')
    await wrapper.get('form').trigger('submit')
    await waitForText(wrapper, '„Planetenkarten“ gespeichert.')

    expect(saves).toStrictEqual([{ id: 29, body: { name: 'Planetenkarten', parentId: 24 } }])
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it('says when there was nothing to change', async () => {
    saveResult = { changed: false }
    const wrapper = await mount()
    await edit(wrapper, 'Bücher')

    await wrapper.get('form').trigger('submit')

    await waitForText(wrapper, 'Keine Änderung.')
    expect(saves).toHaveLength(1)
  })

  it('shows the refusal and keeps the form open', async () => {
    saveFails = 'Am Zielort gibt es schon eine Kategorie „Postkarten“'
    const wrapper = await mount()
    await edit(wrapper, 'Karten')

    await wrapper.get('form').trigger('submit')
    await waitForText(wrapper, 'Fehler: Am Zielort gibt es schon eine Kategorie „Postkarten“')

    expect(wrapper.find('form').exists()).toBe(true)
    expect(wrapper.get('[role="status"]').classes()).toContain('text-red-600')
  })

  it('closes the form on cancel without saving', async () => {
    const wrapper = await mount()
    await edit(wrapper, 'Karten')

    await wrapper
      .findAll('form button')
      .find((b) => b.text() === 'Abbrechen')!
      .trigger('click')

    await waitFor(() => !wrapper.find('form').exists(), 'form closed')
    expect(saves).toHaveLength(0)
  })
})
