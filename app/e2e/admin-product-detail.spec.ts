import { test, expect } from '@playwright/test'

import { ADMIN } from './helpers/shop'

/**
 * The read-only product page in the admin, against the real osCommerce tables:
 * images, texts and where the product shows up in the storefront.
 *
 * Seed (scripts/seed-e2e.mjs): Olivenöl 0,5 Liter (3, with olivenoel.jpg) and
 * 1 Liter (4) are grouped into one storefront product; Salz (8) sits in the
 * hidden Lebensmittel tree; Ausgelistet (7) is inactive; Honig (1) has a
 * description and sizes.
 */
test.use({ httpCredentials: ADMIN })

test.beforeEach(async ({ page }) => {
  // Images come from the live legacy shop; the suite stays off the network.
  await page.route('https://shop.kooperative.de/**', async (route) => route.abort())
})

test('shows the image and leads to the product in the storefront', async ({ page }) => {
  await page.goto('/admin/products/3')

  const image = page.getByRole('img', { name: 'Hauptbild: olivenoel.jpg' })
  await expect(image).toHaveAttribute('src', 'https://shop.kooperative.de/images/olivenoel.jpg')
  await expect(page.getByRole('link', { name: 'Im alten Shop ansehen ↗' })).toHaveAttribute(
    'href',
    'https://shop.kooperative.de/product_info.php?products_id=3',
  )

  const shopLink = page.getByRole('link', { name: 'Im neuen Shop ansehen ↗' })
  const href = await shopLink.getAttribute('href')
  expect(href).toMatch(/^\/shop\/3\//)
  await page.goto(href!)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Olivenöl')
})

test('names the base product of a size variant', async ({ page }) => {
  await page.goto('/admin/products/4')

  await expect(page.getByText('Keine Bilder hinterlegt.')).toBeVisible()
  await expect(page.getByTestId('shop-links')).toContainText('als Größe von „Olivenöl“')
  await expect(page.getByRole('link', { name: 'Im neuen Shop ansehen ↗' })).toHaveAttribute(
    'href',
    /^\/shop\/3\//,
  )
})

test('shows the texts as the storefront does', async ({ page }) => {
  await page.goto('/admin/products/1')

  await expect(page.getByTestId('text-products_description')).toContainText('Honig aus der Region')
  await expect(page.getByTestId('text-products_sizes')).toContainText('500 g Glas')
})

test('says why a product is missing from the storefront', async ({ page }) => {
  await page.goto('/admin/products/8')
  await expect(page.getByTestId('shop-links')).toContainText(
    'Erscheint nicht im neuen Shop (Kategorie dort ausgeblendet).',
  )
  await expect(page.getByRole('link', { name: 'Im alten Shop ansehen ↗' })).toBeVisible()

  await page.goto('/admin/products/7')
  await expect(page.getByTestId('shop-links')).toContainText('Inaktiv – in keinem Shop sichtbar.')
  await expect(page.getByTestId('shop-links').getByRole('link')).toHaveCount(0)
})
