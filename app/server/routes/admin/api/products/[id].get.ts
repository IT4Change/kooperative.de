import { getCatalog } from '../../../../utils/catalog'
import { loadProductCategoryIds } from '../../../../utils/categoryAdmin'
import { stripHtml } from '../../../../utils/converter'

import type { RowDataPacket } from 'mysql2/promise'

const IMAGE_BASE = 'https://shop.kooperative.de/images/'
const LEGACY_PRODUCT_URL = 'https://shop.kooperative.de/product_info.php?products_id='

const IMAGE_SLOTS = [
  ['products_image', 'Hauptbild'],
  ['products_image_detail_1', 'Detailbild 1'],
  ['products_image_detail_2', 'Detailbild 2'],
  ['products_image_detail_3', 'Detailbild 3'],
  ['products_image_detail_4', 'Detailbild 4'],
  ['products_image_detail_5', 'Detailbild 5'],
] as const

// The legacy text fields hold HTML from the old admin. `plain` is exactly what
// the storefront shows (stripHtml), `html` what is stored — the admin page
// renders both as text and never injects the HTML.
const TEXT_FIELDS = [
  ['products_description', 'Beschreibung'],
  ['products_content', 'Inhalt'],
  ['products_description2', 'Weitere Angaben'],
  ['products_sizes', 'Größe / Einheit'],
] as const

/** Where the product appears in the new storefront, or why it does not. */
async function storefrontPlacement(
  db: ReturnType<typeof useDB>,
  id: number,
  active: boolean,
  categoryIds: number[],
) {
  if (!active) return { path: null, groupedUnder: null, reason: 'inactive' as const }
  if (categoryIds.length === 0) {
    return { path: null, groupedUnder: null, reason: 'uncategorised' as const }
  }
  const key = String(id)
  const { products } = await getCatalog(db)
  // A size variant has no page of its own: it is listed under its base product.
  const product = products.find((p) => p.id === key || p.variants?.some((v) => v.productId === key))
  if (!product) return { path: null, groupedUnder: null, reason: 'hidden' as const }
  return {
    path: `/shop/${product.id}/${product.slug}`,
    groupedUnder: product.id === key ? null : product.name,
    reason: null,
  }
}

const text = (value: string | number | null | undefined) => (value == null ? '' : String(value))
const date = (value: unknown) => (value as string | null) ?? null

/**
 * One product for the admin with everything the legacy record holds, read-only
 * apart from its category (which has its own endpoint). Texts from
 * products_description (German, language_id = 2).
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Ungültige Produkt-ID' })
  }
  const db = useDB()
  // tax_rates may hold one row per zone for a class; for display one is enough.
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT p.products_id, p.products_model, p.products_price, p.products_status,
            p.products_quantity, p.products_ordered, p.products_date_added,
            p.products_last_modified, p.products_date_available, p.products_weight,
            p.products_image, p.products_image_detail_1, p.products_image_detail_2,
            p.products_image_detail_3, p.products_image_detail_4, p.products_image_detail_5,
            pd.products_name, pd.products_description, pd.products_description2,
            pd.products_content, pd.products_sizes, pd.products_url, pd.products_viewed,
            pd.products_seo_url, pd.products_head_title_tag, pd.products_head_desc_tag,
            pd.products_head_keywords_tag,
            (SELECT tr.tax_rate FROM tax_rates tr
             WHERE tr.tax_class_id = p.products_tax_class_id LIMIT 1) AS tax_rate
     FROM products p
     LEFT JOIN products_description pd ON p.products_id = pd.products_id AND pd.language_id = 2
     WHERE p.products_id = ?
     LIMIT 1`,
    [id],
  )
  const r = rows[0]
  if (!r) throw createError({ statusCode: 404, statusMessage: 'Produkt nicht gefunden' })

  const active = Number(r.products_status) === 1
  const categoryIds = await loadProductCategoryIds(db, id)

  return {
    id: Number(r.products_id),
    model: text(r.products_model),
    name: text(r.products_name),
    price: r.products_price != null ? Number(r.products_price) : null,
    taxRate: r.tax_rate != null ? Number(r.tax_rate) : null,
    active,
    quantity: Number(r.products_quantity || 0),
    ordered: Number(r.products_ordered || 0),
    viewed: Number(r.products_viewed || 0),
    weight: Number(r.products_weight || 0),
    dateAdded: date(r.products_date_added),
    lastModified: date(r.products_last_modified),
    dateAvailable: date(r.products_date_available),
    images: IMAGE_SLOTS.flatMap(([column, slot]) => {
      const file = text(r[column]).trim()
      return file ? [{ slot, file, url: IMAGE_BASE + encodeURI(file) }] : []
    }),
    texts: TEXT_FIELDS.map(([column, label]) => ({
      key: column,
      label,
      html: text(r[column]),
      plain: stripHtml(r[column] ?? null),
    })),
    seo: {
      title: text(r.products_head_title_tag),
      description: text(r.products_head_desc_tag),
      keywords: text(r.products_head_keywords_tag),
      url: text(r.products_seo_url),
    },
    externalUrl: text(r.products_url),
    legacyUrl: `${LEGACY_PRODUCT_URL}${id}`,
    storefront: await storefrontPlacement(db, id, active, categoryIds),
    categoryIds,
  }
})
