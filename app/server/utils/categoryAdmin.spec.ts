// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

import '../../test/setup-server'
import { createMockDb } from '../../test/helpers/mock-db'

import {
  loadAdminCategories,
  loadProductCategoryIds,
  moveCategoryInOrder,
  setProductCategory,
  updateCategory,
} from './categoryAdmin'

const dbInsert = vi.hoisted(() => vi.fn())
const dbUpdate = vi.hoisted(() => vi.fn())
const dbDelete = vi.hoisted(() => vi.fn())
vi.mock(import('./dbWrite'), () => ({ dbInsert, dbUpdate, dbDelete }))

const invalidateCatalog = vi.hoisted(() => vi.fn())
vi.mock(import('./catalog'), async (importOriginal) => ({
  ...(await importOriginal()),
  invalidateCatalog,
}))

/**
 * Category management on the shared osCommerce tables. What matters: the tree
 * reads like the storefront, a write touches exactly the rows the legacy admin
 * would, and nothing gets through that would break the storefront — a cycle
 * (its path building recurses) or two categories on the same URL.
 */

interface Row {
  categories_id: number
  parent_id: number
  sort_order: number | null
  categories_name: string
  has_name: number
}

const row = (id: number, parent: number, name: string, sort: number | null = null): Row => ({
  categories_id: id,
  parent_id: parent,
  sort_order: sort,
  categories_name: name,
  has_name: 1,
})

/** A slice of the real tree, in the SQL order (parent, sort_order, name). */
const TREE: Row[] = [
  row(21, 0, 'Bücher', 10),
  row(24, 0, 'Papeterie', 30),
  row(52, 0, 'Lebensmittel', 80),
  row(29, 21, 'Karten', 40),
  row(41, 24, 'Postkarten', 10),
  row(39, 24, 'Bücher', 30),
  row(38, 24, 'Notizblocks', 40),
  // A tie, as the legacy data is full of: the name decides.
  row(54, 52, 'Bulgur', 0),
  row(58, 52, 'Salze', 0),
]

function treeDb(rows: Row[] = TREE, extra: Parameters<typeof createMockDb>[0] = []) {
  return createMockDb([
    ...extra,
    { match: 'FROM categories c', rows },
    {
      match: 'GROUP BY categories_id',
      rows: [
        { categories_id: 29, n: 12 },
        { categories_id: 41, n: '3' },
      ],
    },
  ])
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('loadAdminCategories', () => {
  it('lists the tree depth-first, siblings in the order of the query', async () => {
    const db = treeDb()

    const list = await loadAdminCategories(db.pool)

    expect(db.sql(0)).toContain('ORDER BY c.parent_id, c.sort_order, cd.categories_name')
    expect(list.map((c) => [c.id, c.depth])).toStrictEqual([
      [21, 0],
      [29, 1],
      [24, 0],
      [41, 1],
      [39, 1],
      [38, 1],
      [52, 0],
      [54, 1],
      [58, 1],
    ])
  })

  it('carries name path, slug and the direct product count', async () => {
    const list = await loadAdminCategories(treeDb().pool)

    expect(list.find((c) => c.id === 29)).toStrictEqual({
      id: 29,
      parentId: 21,
      name: 'Karten',
      path: ['Bücher', 'Karten'],
      slug: 'buecher/karten',
      depth: 1,
      productCount: 12,
      shownInStorefront: true,
    })
    expect(list.find((c) => c.id === 41)?.productCount).toBe(3)
    expect(list.find((c) => c.id === 24)?.productCount).toBe(0)
  })

  it('flags what the storefront drops', async () => {
    const list = await loadAdminCategories(treeDb().pool)
    const shown = Object.fromEntries(list.map((c) => [c.id, c.shownInStorefront]))

    expect(shown[52]).toBe(false)
    expect(shown[54]).toBe(false)
    expect(shown[24]).toBe(true)
  })

  it('treats a row with a missing parent as top level', async () => {
    const list = await loadAdminCategories(treeDb([row(7, 999, 'Waise')]).pool)

    expect(list).toMatchObject([{ id: 7, parentId: 0, depth: 0, path: ['Waise'] }])
  })

  it('names a category without a German description by its id', async () => {
    const nameless = { ...row(8, 0, ''), has_name: 0 }

    const list = await loadAdminCategories(treeDb([nameless]).pool)

    expect(list[0].name).toBe('#8')
  })

  it('copes with an empty table', async () => {
    await expect(loadAdminCategories(treeDb([]).pool)).resolves.toStrictEqual([])
  })

  it('reads the sort order as a number, a missing one as null', async () => {
    const db = createMockDb([
      {
        match: 'FROM categories c',
        rows: [
          {
            categories_id: '5',
            parent_id: '0',
            sort_order: '3',
            categories_name: 'X',
            has_name: '1',
          },
        ],
      },
    ])

    const list = await loadAdminCategories(db.pool)

    expect(list).toMatchObject([{ id: 5, parentId: 0, name: 'X' }])
  })
})

describe('updateCategory', () => {
  it('renames and moves in one go — Karten become Planetenkarten in Papeterie', async () => {
    const db = treeDb()

    const result = await updateCategory(
      db.pool,
      29,
      { name: 'Planetenkarten', parentId: 24 },
      { remoteIp: '10.0.0.1' },
    )

    expect(result).toStrictEqual({ changed: true })
    expect(dbUpdate).toHaveBeenCalledWith(
      db.pool,
      'categories_description',
      { categories_id: 29, language_id: 2 },
      { categories_name: 'Planetenkarten' },
      { remoteIp: '10.0.0.1' },
    )
    expect(dbUpdate).toHaveBeenCalledWith(
      db.pool,
      'categories',
      { categories_id: 29 },
      // Behind Notizblocks (40), the last one in Papeterie so far.
      { parent_id: 24, sort_order: 50, last_modified: expect.any(Date) },
      { remoteIp: '10.0.0.1' },
    )
    expect(invalidateCatalog).toHaveBeenCalledTimes(1)
  })

  it('only stamps last_modified on a rename', async () => {
    const db = treeDb()

    await updateCategory(db.pool, 29, { name: '  Planetenkarten  ' })

    expect(dbUpdate).toHaveBeenCalledTimes(2)
    expect(dbUpdate).toHaveBeenNthCalledWith(
      1,
      db.pool,
      'categories_description',
      expect.anything(),
      {
        categories_name: 'Planetenkarten',
      },
      {},
    )
    expect(dbUpdate).toHaveBeenLastCalledWith(
      db.pool,
      'categories',
      { categories_id: 29 },
      { last_modified: expect.any(Date) },
      {},
    )
  })

  it('leaves the name alone on a pure move', async () => {
    const db = treeDb()

    await updateCategory(db.pool, 29, { parentId: 0 })

    expect(dbUpdate).toHaveBeenCalledTimes(1)
    expect(dbUpdate.mock.calls[0][1]).toBe('categories')
    expect(dbUpdate.mock.calls[0][3]).toMatchObject({ parent_id: 0, sort_order: 90 })
  })

  it('starts a category without siblings at the first step', async () => {
    await updateCategory(treeDb().pool, 41, { parentId: 29 })

    expect(dbUpdate.mock.calls[0][3]).toMatchObject({ parent_id: 29, sort_order: 10 })
  })

  it('counts a sibling without sort order as 0', async () => {
    const rows = [row(1, 0, 'A', 10), row(2, 0, 'B', 20), row(3, 1, 'C', null)]

    await updateCategory(treeDb(rows).pool, 2, { parentId: 1 })

    expect(dbUpdate.mock.calls[0][3]).toMatchObject({ parent_id: 1, sort_order: 10 })
  })

  it('writes nothing when nothing changes', async () => {
    const result = await updateCategory(treeDb().pool, 29, { name: 'Karten', parentId: 21 })

    expect(result).toStrictEqual({ changed: false })
    expect(dbUpdate).not.toHaveBeenCalled()
    expect(invalidateCatalog).not.toHaveBeenCalled()
  })

  it('creates the German description a category was missing', async () => {
    const db = treeDb([{ ...row(8, 0, ''), has_name: 0 }])

    await updateCategory(db.pool, 8, { name: 'Neu' })

    expect(dbInsert).toHaveBeenCalledWith(
      db.pool,
      'categories_description',
      { categories_id: 8, language_id: 2, categories_name: 'Neu' },
      {},
    )
  })

  it('refuses an unknown category', async () => {
    await expect(updateCategory(treeDb().pool, 4711, { name: 'X' })).rejects.toMatchObject({
      statusCode: 404,
    })
  })

  it('refuses an unknown parent', async () => {
    await expect(updateCategory(treeDb().pool, 29, { parentId: 4711 })).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: 'Übergeordnete Kategorie nicht gefunden',
    })
  })

  it.each([
    ['itself', 24, 24],
    ['its own child', 24, 41],
  ])('refuses a move below %s — the storefront would recurse forever', async (_, id, parentId) => {
    await expect(updateCategory(treeDb().pool, id, { parentId })).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: 'Eine Kategorie kann nicht unter sich selbst verschoben werden',
    })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it.each([
    ['empty', '   ', 'Name fehlt'],
    ['too long', 'x'.repeat(33), 'Name zu lang (max. 32 Zeichen)'],
    ['outside latin1', 'Karten ★', 'Name enthält Zeichen, die die Datenbank nicht speichern kann'],
    ['without a slug', '!!!', 'Name ergibt keine gültige Adresse'],
  ])('refuses a name that is %s', async (_, name, statusMessage) => {
    await expect(updateCategory(treeDb().pool, 29, { name })).rejects.toMatchObject({
      statusCode: 400,
      statusMessage,
    })
  })

  it('refuses a top-level name without a slug as well', async () => {
    await expect(updateCategory(treeDb().pool, 24, { name: '???' })).rejects.toMatchObject({
      statusMessage: 'Name ergibt keine gültige Adresse',
    })
  })

  it('accepts umlauts and ß — they are latin1', async () => {
    await updateCategory(treeDb().pool, 29, { name: 'Grüße & Maße' })

    expect(dbUpdate.mock.calls[0][3]).toStrictEqual({ categories_name: 'Grüße & Maße' })
  })

  it('refuses two categories on the same address', async () => {
    await expect(
      updateCategory(treeDb().pool, 29, { name: 'Postkarten', parentId: 24 }),
    ).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: 'Am Zielort gibt es schon eine Kategorie „Postkarten“',
    })
  })
})

describe('moveCategoryInOrder', () => {
  /** The sort_order each write set, keyed by category id. */
  const written = () =>
    Object.fromEntries(
      dbUpdate.mock.calls.map((c) => [
        (c[2] as { categories_id: number }).categories_id,
        (c[3] as { sort_order: number }).sort_order,
      ]),
    )

  it('swaps with the sibling above and renumbers', async () => {
    const db = treeDb()

    const result = await moveCategoryInOrder(db.pool, 39, 'up', { remoteIp: '10.0.0.1' })

    expect(result).toStrictEqual({ changed: true })
    // Postkarten 10, Bücher 30, Notizblocks 40 → Bücher, Postkarten, Notizblocks.
    expect(written()).toStrictEqual({ 39: 10, 41: 20, 38: 30 })
    expect(dbUpdate).toHaveBeenCalledWith(
      db.pool,
      'categories',
      { categories_id: 39 },
      { sort_order: 10, last_modified: expect.any(Date) },
      { remoteIp: '10.0.0.1' },
    )
    expect(invalidateCatalog).toHaveBeenCalledTimes(1)
  })

  it('swaps with the sibling below', async () => {
    await moveCategoryInOrder(treeDb().pool, 21, 'down')

    // Bücher 10, Papeterie 30, Lebensmittel 80 → Papeterie, Bücher, Lebensmittel.
    expect(written()).toStrictEqual({ 24: 10, 21: 20, 52: 30 })
  })

  it('writes only the rows whose value changes', async () => {
    const rows = [row(1, 0, 'A', 10), row(2, 0, 'B', 20), row(3, 0, 'C', 30)]

    await moveCategoryInOrder(treeDb(rows).pool, 3, 'up')

    expect(written()).toStrictEqual({ 3: 20, 2: 30 })
  })

  it('dissolves a tie, which a plain swap of values could not', async () => {
    await moveCategoryInOrder(treeDb().pool, 58, 'up')

    expect(written()).toStrictEqual({ 58: 10, 54: 20 })
  })

  it.each([
    ['up', 21],
    ['down', 52],
  ] as const)('leaves the order alone when there is no further %s', async (direction, id) => {
    const result = await moveCategoryInOrder(treeDb().pool, id, direction)

    expect(result).toStrictEqual({ changed: false })
    expect(dbUpdate).not.toHaveBeenCalled()
    expect(invalidateCatalog).not.toHaveBeenCalled()
  })

  it('refuses an unknown category', async () => {
    await expect(moveCategoryInOrder(treeDb().pool, 4711, 'up')).rejects.toMatchObject({
      statusCode: 404,
    })
  })
})

describe('setProductCategory', () => {
  function productDb(links: number[], extra: Parameters<typeof createMockDb>[0] = []) {
    return createMockDb([
      ...extra,
      { match: 'FROM products WHERE', rows: [{ products_id: 1139 }] },
      { match: 'FROM categories WHERE', rows: [{ categories_id: 24 }] },
      { match: 'FROM products_to_categories', rows: links.map((c) => ({ categories_id: c })) },
    ])
  }

  it('links the new category before unlinking the old one', async () => {
    const db = productDb([29])

    const result = await setProductCategory(db.pool, 1139, 24, { remoteIp: '10.0.0.1' })

    expect(result).toStrictEqual({ changed: true })
    expect(dbInsert).toHaveBeenCalledWith(
      db.pool,
      'products_to_categories',
      { products_id: 1139, categories_id: 24 },
      { remoteIp: '10.0.0.1' },
    )
    expect(dbDelete).toHaveBeenCalledWith(
      db.pool,
      'products_to_categories',
      { products_id: 1139, categories_id: 29 },
      { remoteIp: '10.0.0.1' },
    )
    expect(dbInsert.mock.invocationCallOrder[0]).toBeLessThan(dbDelete.mock.invocationCallOrder[0])
    expect(invalidateCatalog).toHaveBeenCalledTimes(1)
  })

  it('drops the other links of a product linked several times', async () => {
    const db = productDb([24, 29, 41])

    await setProductCategory(db.pool, 1139, 24)

    expect(dbInsert).not.toHaveBeenCalled()
    expect(dbDelete.mock.calls.map((c) => c[2])).toStrictEqual([
      { products_id: 1139, categories_id: 29 },
      { products_id: 1139, categories_id: 41 },
    ])
  })

  it('links a product that had no category', async () => {
    await setProductCategory(productDb([]).pool, 1139, 24)

    expect(dbInsert).toHaveBeenCalledTimes(1)
    expect(dbDelete).not.toHaveBeenCalled()
  })

  it('writes nothing when the product already sits there alone', async () => {
    const result = await setProductCategory(productDb([24]).pool, 1139, 24)

    expect(result).toStrictEqual({ changed: false })
    expect(dbInsert).not.toHaveBeenCalled()
    expect(dbDelete).not.toHaveBeenCalled()
    expect(invalidateCatalog).not.toHaveBeenCalled()
  })

  it('refuses an unknown product', async () => {
    const db = productDb([], [{ match: 'FROM products WHERE', rows: [] }])

    await expect(setProductCategory(db.pool, 1, 24)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('refuses an unknown category', async () => {
    const db = productDb([], [{ match: 'FROM categories WHERE', rows: [] }])

    await expect(setProductCategory(db.pool, 1139, 4711)).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: 'Kategorie nicht gefunden',
    })
    expect(dbInsert).not.toHaveBeenCalled()
  })
})

describe('loadProductCategoryIds', () => {
  it('returns the linked ids as numbers', async () => {
    const db = createMockDb([
      {
        match: 'FROM products_to_categories',
        rows: [{ categories_id: '24' }, { categories_id: 41 }],
      },
    ])

    await expect(loadProductCategoryIds(db.pool, 1139)).resolves.toStrictEqual([24, 41])
    expect(db.calls[0].params).toStrictEqual([1139])
  })
})
