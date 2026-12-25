// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

import '../../../test/setup-server'
import { callHandler } from '../../../test/helpers/event'
import { createMockDb } from '../../../test/helpers/mock-db'

import categoryMove from './api/categories/[id]/move.post'
import categoryUpdate from './api/categories/[id].post'
import categoryList from './api/categories/index.get'
import productCategory from './api/products/[id]/category.post'
import productDetail from './api/products/[id].get'

const loadAdminCategories = vi.hoisted(() => vi.fn())
const updateCategory = vi.hoisted(() => vi.fn())
const setProductCategory = vi.hoisted(() => vi.fn())
const loadProductCategoryIds = vi.hoisted(() => vi.fn())
const moveCategoryInOrder = vi.hoisted(() => vi.fn())
vi.mock(import('../../utils/categoryAdmin'), () => ({
  loadAdminCategories,
  updateCategory,
  setProductCategory,
  loadProductCategoryIds,
  moveCategoryInOrder,
}))
const getCatalog = vi.hoisted(() => vi.fn())
vi.mock(import('../../utils/catalog'), () => ({ getCatalog }))

/**
 * The category endpoints of the admin. The logic lives in categoryAdmin.ts and
 * has its own spec; these check what the handlers add: parsing and refusing the
 * request, and handing the operator's IP on to the audit log.
 */
function useMockDb(stubs: Parameters<typeof createMockDb>[0] = []) {
  const db = createMockDb(stubs)
  globalThis.useDB = (() => db.pool) as never
  return db
}

beforeEach(() => {
  vi.clearAllMocks()
  updateCategory.mockResolvedValue({ changed: true })
  setProductCategory.mockResolvedValue({ changed: true })
  loadProductCategoryIds.mockResolvedValue([29])
  moveCategoryInOrder.mockResolvedValue({ changed: true })
  getCatalog.mockResolvedValue({ products: [], categories: [] })
})

describe('GET /admin/api/categories', () => {
  it('returns the tree', async () => {
    const db = useMockDb()
    loadAdminCategories.mockResolvedValue([{ id: 21 }])

    const res = await callHandler(categoryList)

    expect(res).toStrictEqual({ categories: [{ id: 21 }] })
    expect(loadAdminCategories).toHaveBeenCalledWith(db.pool)
  })
})

describe('POST /admin/api/categories/[id]', () => {
  const post = async (id: string, body: unknown) =>
    callHandler(categoryUpdate, { method: 'POST', params: { id }, body, remoteAddress: '10.0.0.1' })

  it('hands name and parent on', async () => {
    const db = useMockDb()

    const res = await post('29', { name: 'Planetenkarten', parentId: '24' })

    expect(res).toStrictEqual({ ok: true, id: 29, changed: true })
    expect(updateCategory).toHaveBeenCalledWith(
      db.pool,
      29,
      { name: 'Planetenkarten', parentId: 24 },
      { remoteIp: '10.0.0.1' },
    )
  })

  it('passes on only what was sent', async () => {
    useMockDb()

    await post('29', { parentId: 0 })

    expect(updateCategory.mock.calls[0][2]).toStrictEqual({ parentId: 0 })
  })

  it('accepts an empty body as no change', async () => {
    useMockDb()

    await post('29', {})

    expect(updateCategory.mock.calls[0][2]).toStrictEqual({})
  })

  it.each([
    ['an id that is no number', 'abc', { name: 'X' }, 'Ungültige Kategorie-ID'],
    ['id 0', '0', { name: 'X' }, 'Ungültige Kategorie-ID'],
    ['a name that is no string', '29', { name: 5 }, 'Ungültiger Name'],
    ['a negative parent', '29', { parentId: -1 }, 'Ungültige übergeordnete Kategorie'],
    ['a fractional parent', '29', { parentId: 2.5 }, 'Ungültige übergeordnete Kategorie'],
  ])('refuses %s', async (_, id, body, statusMessage) => {
    useMockDb()

    await expect(post(id, body)).rejects.toMatchObject({ statusCode: 400, statusMessage })
    expect(updateCategory).not.toHaveBeenCalled()
  })
})

describe('POST /admin/api/categories/[id]/move', () => {
  const post = async (id: string, body: unknown) =>
    callHandler(categoryMove, { method: 'POST', params: { id }, body, remoteAddress: '10.0.0.1' })

  it.each(['up', 'down'])('moves the category %s', async (direction) => {
    const db = useMockDb()

    const res = await post('41', { direction })

    expect(res).toStrictEqual({ ok: true, id: 41, direction, changed: true })
    expect(moveCategoryInOrder).toHaveBeenCalledWith(db.pool, 41, direction, {
      remoteIp: '10.0.0.1',
    })
  })

  it.each([
    ['an invalid id', '0', { direction: 'up' }, 'Ungültige Kategorie-ID'],
    ['an unknown direction', '41', { direction: 'left' }, 'Ungültige Richtung'],
    ['a missing direction', '41', {}, 'Ungültige Richtung'],
  ])('refuses %s', async (_, id, body, statusMessage) => {
    useMockDb()

    await expect(post(id, body)).rejects.toMatchObject({ statusCode: 400, statusMessage })
    expect(moveCategoryInOrder).not.toHaveBeenCalled()
  })

  it('refuses a request without a body', async () => {
    useMockDb()

    await expect(
      callHandler(categoryMove, { method: 'POST', params: { id: '41' } }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('POST /admin/api/products/[id]/category', () => {
  const post = async (id: string, body: unknown) =>
    callHandler(productCategory, {
      method: 'POST',
      params: { id },
      body,
      remoteAddress: '10.0.0.1',
    })

  it('moves the product', async () => {
    const db = useMockDb()

    const res = await post('1139', { categoryId: 24 })

    expect(res).toStrictEqual({ ok: true, id: 1139, categoryId: 24, changed: true })
    expect(setProductCategory).toHaveBeenCalledWith(db.pool, 1139, 24, { remoteIp: '10.0.0.1' })
  })

  it.each([
    ['an invalid product id', 'x', { categoryId: 24 }, 'Ungültige Produkt-ID'],
    ['a missing category', '1139', {}, 'Ungültige Kategorie'],
    ['category 0', '1139', { categoryId: 0 }, 'Ungültige Kategorie'],
  ])('refuses %s', async (_, id, body, statusMessage) => {
    useMockDb()

    await expect(post(id, body)).rejects.toMatchObject({ statusCode: 400, statusMessage })
    expect(setProductCategory).not.toHaveBeenCalled()
  })

  it('refuses a request without a body', async () => {
    useMockDb()

    await expect(
      callHandler(productCategory, { method: 'POST', params: { id: '1139' } }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('GET /admin/api/products/[id]', () => {
  const PRODUCT = {
    products_id: 1139,
    products_model: 'PK-60',
    products_price: '12.6168',
    products_status: 1,
    products_quantity: '4',
    products_ordered: 17,
    products_date_added: '2023-09-01 10:00:00',
    products_last_modified: '2024-01-02 11:00:00',
    products_date_available: '2023-10-01 00:00:00',
    products_weight: '0.35',
    products_image: 'shop/Karten/planeten 60.jpg',
    products_image_detail_1: '',
    products_image_detail_2: ' detail.png ',
    products_image_detail_3: '',
    products_image_detail_4: '',
    products_image_detail_5: '',
    products_name: 'Planetenkarte 2023/2024',
    products_description: '<b>Zweifache</b> Projektion<br>60&nbsp;cm',
    products_description2: null,
    products_content: 'Karte',
    products_sizes: '',
    products_url: 'www.example.org',
    products_viewed: 321,
    products_seo_url: 'planetenkarte-2023',
    products_head_title_tag: 'Planetenkarte',
    products_head_desc_tag: 'Die Karte',
    products_head_keywords_tag: 'planeten, karte',
    tax_rate: '7.0000',
  }
  const get = async (id = '1139') => callHandler(productDetail, { params: { id } })
  const shopProduct = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    slug: 'planetenkarte',
    name: 'Planetenkarte',
    ...extra,
  })

  it('maps everything the legacy record holds', async () => {
    const db = useMockDb([{ match: 'FROM products p', rows: [PRODUCT] }])
    getCatalog.mockResolvedValue({ products: [shopProduct('1139')], categories: [] })

    const res = await get()

    expect(res).toStrictEqual({
      id: 1139,
      model: 'PK-60',
      name: 'Planetenkarte 2023/2024',
      price: 12.6168,
      taxRate: 7,
      active: true,
      quantity: 4,
      ordered: 17,
      viewed: 321,
      weight: 0.35,
      dateAdded: '2023-09-01 10:00:00',
      lastModified: '2024-01-02 11:00:00',
      dateAvailable: '2023-10-01 00:00:00',
      images: [
        {
          slot: 'Hauptbild',
          file: 'shop/Karten/planeten 60.jpg',
          url: 'https://shop.kooperative.de/images/shop/Karten/planeten%2060.jpg',
        },
        {
          slot: 'Detailbild 2',
          file: 'detail.png',
          url: 'https://shop.kooperative.de/images/detail.png',
        },
      ],
      texts: [
        {
          key: 'products_description',
          label: 'Beschreibung',
          html: '<b>Zweifache</b> Projektion<br>60&nbsp;cm',
          plain: 'Zweifache Projektion 60 cm',
        },
        { key: 'products_content', label: 'Inhalt', html: 'Karte', plain: 'Karte' },
        { key: 'products_description2', label: 'Weitere Angaben', html: '', plain: '' },
        { key: 'products_sizes', label: 'Größe / Einheit', html: '', plain: '' },
      ],
      seo: {
        title: 'Planetenkarte',
        description: 'Die Karte',
        keywords: 'planeten, karte',
        url: 'planetenkarte-2023',
      },
      externalUrl: 'www.example.org',
      legacyUrl: 'https://shop.kooperative.de/product_info.php?products_id=1139',
      storefront: { path: '/shop/1139/planetenkarte', groupedUnder: null, reason: null },
      categoryIds: [29],
    })
    expect(db.calls[0].params).toStrictEqual([1139])
    expect(loadProductCategoryIds).toHaveBeenCalledWith(db.pool, 1139)
    expect(getCatalog).toHaveBeenCalledWith(db.pool)
  })

  it('finds a size variant under its base product', async () => {
    useMockDb([{ match: 'FROM products p', rows: [PRODUCT] }])
    getCatalog.mockResolvedValue({
      products: [
        shopProduct('7'),
        shopProduct('1138', { variants: [{ productId: '1138' }, { productId: '1139' }] }),
      ],
      categories: [],
    })

    const { storefront } = await get()

    expect(storefront).toStrictEqual({
      path: '/shop/1138/planetenkarte',
      groupedUnder: 'Planetenkarte',
      reason: null,
    })
  })

  it('says why a product is not in the storefront', async () => {
    useMockDb([{ match: 'FROM products p', rows: [PRODUCT] }])
    expect((await get()).storefront).toStrictEqual({
      path: null,
      groupedUnder: null,
      reason: 'hidden',
    })

    loadProductCategoryIds.mockResolvedValue([])
    expect((await get()).storefront.reason).toBe('uncategorised')

    useMockDb([{ match: 'FROM products p', rows: [{ ...PRODUCT, products_status: 0 }] }])
    expect((await get()).storefront.reason).toBe('inactive')
    // Neither case needs the catalogue.
    expect(getCatalog).toHaveBeenCalledTimes(1)
  })

  it('leaves blank what the legacy record never filled', async () => {
    useMockDb([
      {
        match: 'FROM products p',
        rows: [
          {
            products_id: 5,
            products_model: null,
            products_price: null,
            products_status: 0,
            products_quantity: null,
            products_ordered: null,
            products_date_added: null,
            products_last_modified: null,
            products_date_available: null,
            products_weight: null,
            products_image: null,
            products_name: null,
            products_viewed: null,
            tax_rate: null,
          },
        ],
      },
    ])

    const res = await get('5')

    expect(res).toMatchObject({
      model: '',
      name: '',
      price: null,
      taxRate: null,
      active: false,
      quantity: 0,
      ordered: 0,
      viewed: 0,
      weight: 0,
      dateAdded: null,
      lastModified: null,
      dateAvailable: null,
      images: [],
      seo: { title: '', description: '', keywords: '', url: '' },
      externalUrl: '',
    })
    expect(res.texts.every((t) => t.html === '' && t.plain === '')).toBe(true)
  })

  it('answers 404 for an unknown product', async () => {
    useMockDb()

    await expect(callHandler(productDetail, { params: { id: '4711' } })).rejects.toMatchObject({
      statusCode: 404,
    })
  })

  it('refuses an invalid id', async () => {
    useMockDb()

    await expect(callHandler(productDetail, { params: { id: '-3' } })).rejects.toMatchObject({
      statusCode: 400,
    })
  })
})
