import { loadProductCategoryIds } from '../../../../utils/categoryAdmin'

import type { RowDataPacket } from 'mysql2/promise'

/**
 * One product for the admin, read-only apart from its category (which has its
 * own endpoint). Name from products_description (German, language_id = 2).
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
            p.products_last_modified, pd.products_name,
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

  return {
    id: Number(r.products_id),
    model: String(r.products_model || ''),
    name: String(r.products_name || ''),
    price: r.products_price != null ? Number(r.products_price) : null,
    taxRate: r.tax_rate != null ? Number(r.tax_rate) : null,
    active: Number(r.products_status) === 1,
    quantity: Number(r.products_quantity || 0),
    ordered: Number(r.products_ordered || 0),
    dateAdded: r.products_date_added ?? null,
    lastModified: r.products_last_modified ?? null,
    categoryIds: await loadProductCategoryIds(db, id),
  }
})
