import { test, expect } from '@playwright/test'

import { closeDb, query } from './helpers/db'
import { ADMIN } from './helpers/shop'

import type { APIRequestContext } from '@playwright/test'

/**
 * Category management in the admin, against the real osCommerce tables: the
 * rows the legacy admin would write, and the storefront picking the change up
 * at once (the write drops the catalog cache).
 *
 * The other specs rely on the seeded tree (filter.spec.ts in particular), so
 * everything changed here is put back through the same endpoints at the end —
 * via the API rather than the DB, so the catalog cache is dropped again too.
 *
 * Seed (scripts/seed-e2e.mjs): Naturkost(1) › Öle(2), Schreibwaren(3) with
 * Karte (product 5), Zubehör(4), Lebensmittel(5) — top level in that order.
 */
test.describe.configure({ mode: 'serial' })
test.use({ httpCredentials: ADMIN })

async function restore(request: APIRequestContext) {
  // Naturkost back to the top — a no-op if it never left.
  await request.post('/admin/api/categories/1/move', { data: { direction: 'up' } })
  await request.post('/admin/api/categories/2', { data: { name: 'Öle', parentId: 1 } })
  await request.post('/admin/api/products/5/category', { data: { categoryId: 3 } })
}

test.afterAll(async ({ browser }) => {
  const ctx = await browser.newContext({ httpCredentials: ADMIN })
  await restore(ctx.request)
  await ctx.close()
  await closeDb()
})

async function storefront(request: APIRequestContext) {
  const res = await request.get('/api/products')
  expect(res.ok()).toBe(true)
  return (await res.json()) as {
    products: { id: string; category: string }[]
    categories: { slug: string; name: string }[]
  }
}

test('renames a category and hangs it under another one', async ({ page }) => {
  await page.goto('/admin/categories')
  await page.getByRole('button', { name: 'Öle bearbeiten' }).click()
  await page.getByLabel('Name').fill('Duftöle')
  await page.getByLabel('Liegt unter').selectOption({ label: 'Schreibwaren' })
  await page.getByRole('button', { name: 'Speichern' }).click()

  await expect(page.getByRole('status')).toHaveText('„Duftöle“ gespeichert.')
  // The tree now shows it below Schreibwaren, one level in.
  await expect(page.getByRole('row', { name: /Duftöle/ })).toBeVisible()

  const [cat] = await query(
    'SELECT parent_id, last_modified FROM categories WHERE categories_id = 2',
  )
  expect(cat.parent_id).toBe(3)
  expect(cat.last_modified).not.toBeNull()
  const [desc] = await query(
    'SELECT categories_name FROM categories_description WHERE categories_id = 2 AND language_id = 2',
  )
  expect(desc.categories_name).toBe('Duftöle')

  const shop = await storefront(page.request)
  expect(shop.categories.map((c) => c.slug)).toContain('schreibwaren/duftoele')
  expect(shop.categories.map((c) => c.slug)).not.toContain('naturkost/oele')
})

test('refuses to move a category below its own child', async ({ page }) => {
  // Öle (2) now sits below Schreibwaren (3).
  const res = await page.request.post('/admin/api/categories/3', { data: { parentId: 2 } })

  expect(res.status()).toBe(400)
  const [cat] = await query('SELECT parent_id FROM categories WHERE categories_id = 3')
  expect(cat.parent_id).toBe(0)
})

test('moves a product into another category', async ({ page }) => {
  await page.goto('/admin/products?category=3')
  await page.getByRole('link', { name: 'Karte', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Karte', exact: true })).toBeVisible()

  await page.getByLabel('Liegt in').selectOption({ label: 'Zubehör' })
  await page.getByRole('button', { name: 'Kategorie speichern' }).click()
  await expect(page.getByRole('status')).toHaveText('Kategorie gespeichert.')

  const links = await query(
    'SELECT categories_id FROM products_to_categories WHERE products_id = 5',
  )
  expect(links.map((l) => l.categories_id)).toStrictEqual([4])

  const shop = await storefront(page.request)
  expect(shop.products.find((p) => p.id === '5')?.category).toBe('zubehoer')
})

test('moves a category up, in the admin and in the shop', async ({ page }) => {
  await page.goto('/admin/categories')
  await page.getByRole('button', { name: 'Schreibwaren nach oben' }).click()

  // The tree reloads in the new order. (Disabled alone proves nothing: the
  // arrows are disabled while the request runs, too.)
  await expect(page.locator('tbody tr').first()).toContainText('Schreibwaren')
  await expect(page.getByRole('button', { name: 'Naturkost nach oben' })).toBeEnabled()
  const rows = await query(
    'SELECT categories_id, sort_order FROM categories WHERE parent_id = 0 ORDER BY sort_order',
  )
  expect(rows.map((r) => [r.categories_id, r.sort_order])).toStrictEqual([
    [3, 10],
    [1, 20],
    [4, 30],
    [5, 40],
  ])

  const shop = await storefront(page.request)
  const top = shop.categories.filter((c) => !c.slug.includes('/')).map((c) => c.slug)
  expect(top).toStrictEqual(['schreibwaren', 'naturkost', 'zubehoer'])
})
