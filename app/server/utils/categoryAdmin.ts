import { invalidateCatalog, isCategoryShownInStorefront } from './catalog'
import { buildCategoryPaths } from './converter'
import { dbDelete, dbInsert, dbUpdate } from './dbWrite'

import type { DbCategory } from './converter'
import type { WriteContext } from './dbWrite'
import type { Pool, RowDataPacket } from 'mysql2/promise'

/**
 * Category management for the admin: the category tree as it is stored in the
 * shared osCommerce DB, renaming, moving and reordering a category, and moving a
 * product to another category.
 *
 * Siblings are ordered by categories.sort_order, then name — in the admin, the
 * storefront and the legacy shop alike. Only the hidden subtrees stay in code
 * (catalog.ts).
 *
 * Every write also reaches the legacy shop, which reads the same tables.
 */

/** Gap between renumbered siblings, leaving room to slot one in by hand. */
const SORT_STEP = 10

/** German, the only language the shop maintains. */
const LANGUAGE_ID = 2

/** categories_description.categories_name is a VARCHAR(32). */
const NAME_MAX_LENGTH = 32

export interface AdminCategory {
  id: number
  /** 0 for a top-level category. */
  parentId: number
  name: string
  /** Names from the top level down, e.g. ['Papeterie', 'Postkarten']. */
  path: string[]
  /** Path slug in the DB tree, as the storefront derives it (before promotion). */
  slug: string
  /** 0 for a top-level category. */
  depth: number
  /** Products assigned directly to this category (not counting subcategories). */
  productCount: number
  /** False when the storefront drops the category (hidden subtree). */
  shownInStorefront: boolean
}

interface CategoryRow extends DbCategory {
  /** Every category has a row in `categories`, but not necessarily a German name. */
  has_name: number
}

async function loadRows(db: Pool): Promise<CategoryRow[]> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT c.categories_id, c.parent_id, c.sort_order,
            COALESCE(cd.categories_name, '') AS categories_name,
            cd.categories_id IS NOT NULL AS has_name
     FROM categories c
     LEFT JOIN categories_description cd
       ON c.categories_id = cd.categories_id AND cd.language_id = ${LANGUAGE_ID}
     ORDER BY c.parent_id, c.sort_order, cd.categories_name`,
  )
  return rows.map((r) => ({
    categories_id: Number(r.categories_id),
    parent_id: Number(r.parent_id),
    sort_order: r.sort_order == null ? null : Number(r.sort_order),
    categories_name: String(r.categories_name),
    has_name: Number(r.has_name),
  }))
}

/**
 * Parent of each row for walking up the tree. A row whose parent does not exist
 * counts as top level, as it does in the storefront.
 */
function parentMap(rows: DbCategory[]): Map<number, number> {
  const ids = new Set(rows.map((r) => r.categories_id))
  return new Map(rows.map((r) => [r.categories_id, ids.has(r.parent_id) ? r.parent_id : 0]))
}

/** True if `candidate` is `id` itself or lies below it. */
function isSelfOrDescendant(parents: Map<number, number>, id: number, candidate: number): boolean {
  for (let at = candidate; at !== 0; at = parents.get(at)!) {
    if (at === id) return true
  }
  return false
}

/**
 * The whole category tree, depth-first, siblings in the SQL order (sort_order,
 * then name). The data holds no cycles: the storefront's path building would
 * not survive one either, and updateCategory refuses to make one.
 */
export async function loadAdminCategories(db: Pool): Promise<AdminCategory[]> {
  const rows = await loadRows(db)
  const [countRows] = await db.execute<RowDataPacket[]>(
    'SELECT categories_id, COUNT(*) AS n FROM products_to_categories GROUP BY categories_id',
  )
  const counts = new Map(countRows.map((r) => [Number(r.categories_id), Number(r.n)]))
  const paths = buildCategoryPaths(rows)
  const parents = parentMap(rows)

  const children = new Map<number, CategoryRow[]>()
  for (const row of rows) {
    const parent = parents.get(row.categories_id)!
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent)!.push(row)
  }
  const out: AdminCategory[] = []
  const visit = (row: CategoryRow, depth: number, trail: string[]) => {
    const name = row.has_name ? row.categories_name : `#${row.categories_id}`
    const path = [...trail, name]
    const slug = paths.get(row.categories_id)!.slug
    out.push({
      id: row.categories_id,
      parentId: parents.get(row.categories_id)!,
      name,
      path,
      slug,
      depth,
      productCount: counts.get(row.categories_id) ?? 0,
      shownInStorefront: isCategoryShownInStorefront(slug),
    })
    for (const child of children.get(row.categories_id) ?? []) visit(child, depth + 1, path)
  }
  for (const row of children.get(0) ?? []) visit(row, 0, [])
  return out
}

export interface CategoryChange {
  name?: string
  parentId?: number
}

function badRequest(statusMessage: string): never {
  throw createError({ statusCode: 400, statusMessage })
}

/** Trimmed and checked against what the column can hold. */
function validName(raw: string): string {
  const name = raw.trim()
  if (!name) badRequest('Name fehlt')
  if (name.length > NAME_MAX_LENGTH) badRequest(`Name zu lang (max. ${NAME_MAX_LENGTH} Zeichen)`)
  // The osCommerce tables are latin1: anything beyond it would be stored as '?'.
  if (!/^[\u0020-\u007e\u00a0-\u00ff]+$/.test(name)) {
    badRequest('Name enthält Zeichen, die die Datenbank nicht speichern kann')
  }
  return name
}

/** Highest sort_order below a parent, ignoring one category; 0 if there is none. */
function lastSortOrder(rows: DbCategory[], parentId: number, except: number): number {
  return Math.max(
    0,
    ...rows
      .filter((r) => r.parent_id === parentId && r.categories_id !== except)
      .map((r) => r.sort_order ?? 0),
  )
}

/**
 * Renames and/or moves a category. A moved category goes to the end of its new
 * siblings. Refuses a move below itself (the storefront builds its paths
 * recursively and would never return from a cycle) and any change that gives
 * the category the same path slug as another one (two categories would share a
 * URL).
 */
export async function updateCategory(
  db: Pool,
  id: number,
  change: CategoryChange,
  ctx: WriteContext = {},
): Promise<{ changed: boolean }> {
  const rows = await loadRows(db)
  const row = rows.find((r) => r.categories_id === id)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Kategorie nicht gefunden' })

  const name = change.name === undefined ? row.categories_name : validName(change.name)
  const parentId = change.parentId ?? row.parent_id
  const renamed = !row.has_name || name !== row.categories_name
  const moved = parentId !== row.parent_id
  if (!renamed && !moved) return { changed: false }

  if (moved && parentId !== 0) {
    if (!rows.some((r) => r.categories_id === parentId)) {
      badRequest('Übergeordnete Kategorie nicht gefunden')
    }
    if (isSelfOrDescendant(parentMap(rows), id, parentId)) {
      badRequest('Eine Kategorie kann nicht unter sich selbst verschoben werden')
    }
  }

  const next = rows.map((r) =>
    r.categories_id === id ? { ...r, categories_name: name, parent_id: parentId } : r,
  )
  const paths = buildCategoryPaths(next)
  const slug = paths.get(id)!.slug
  if (!slug || slug.endsWith('/')) badRequest('Name ergibt keine gültige Adresse')
  const clash = next.find(
    (r) => r.categories_id !== id && paths.get(r.categories_id)?.slug === slug,
  )
  if (clash) badRequest(`Am Zielort gibt es schon eine Kategorie „${clash.categories_name}“`)

  if (renamed) {
    if (row.has_name) {
      await dbUpdate(
        db,
        'categories_description',
        { categories_id: id, language_id: LANGUAGE_ID },
        { categories_name: name },
        ctx,
      )
    } else {
      await dbInsert(
        db,
        'categories_description',
        { categories_id: id, language_id: LANGUAGE_ID, categories_name: name },
        ctx,
      )
    }
  }
  const placement = moved
    ? { parent_id: parentId, sort_order: lastSortOrder(rows, parentId, id) + SORT_STEP }
    : {}
  // last_modified as the legacy admin sets it on every category edit.
  await dbUpdate(
    db,
    'categories',
    { categories_id: id },
    { ...placement, last_modified: new Date() },
    ctx,
  )
  invalidateCatalog()
  return { changed: true }
}

export type OrderDirection = 'up' | 'down'

/**
 * Swaps a category with its neighbour among its siblings, then renumbers all
 * siblings in steps of SORT_STEP. The renumbering dissolves the ties the
 * legacy data is full of (many siblings at 0), which would otherwise make a
 * swap of two equal values a no-op. Only rows whose value changes are written.
 */
export async function moveCategoryInOrder(
  db: Pool,
  id: number,
  direction: OrderDirection,
  ctx: WriteContext = {},
): Promise<{ changed: boolean }> {
  const rows = await loadRows(db)
  const parents = parentMap(rows)
  if (!parents.has(id)) {
    throw createError({ statusCode: 404, statusMessage: 'Kategorie nicht gefunden' })
  }
  // loadRows returns the SQL order, so this is the order the shops show.
  const siblings = rows.filter((r) => parents.get(r.categories_id) === parents.get(id))
  const from = siblings.findIndex((r) => r.categories_id === id)
  const to = direction === 'up' ? from - 1 : from + 1
  if (to < 0 || to >= siblings.length) return { changed: false }
  ;[siblings[from], siblings[to]] = [siblings[to], siblings[from]]

  const now = new Date()
  for (const [index, sibling] of siblings.entries()) {
    const sortOrder = (index + 1) * SORT_STEP
    if (sibling.sort_order === sortOrder) continue
    await dbUpdate(
      db,
      'categories',
      { categories_id: sibling.categories_id },
      { sort_order: sortOrder, last_modified: now },
      ctx,
    )
  }
  invalidateCatalog()
  return { changed: true }
}

/** The categories a product is linked into, lowest id first. */
export async function loadProductCategoryIds(db: Pool, productId: number): Promise<number[]> {
  const [rows] = await db.execute<RowDataPacket[]>(
    'SELECT categories_id FROM products_to_categories WHERE products_id = ? ORDER BY categories_id',
    [productId],
  )
  return rows.map((r) => Number(r.categories_id))
}

/**
 * Puts a product into exactly one category. A product the legacy admin linked
 * into several categories loses the other links — the storefront shows only one
 * category per product anyway.
 *
 * The tables are MyISAM (no transactions), so the new link is written before
 * the old ones are removed: an interruption leaves the product in one category
 * too many, never in none.
 */
export async function setProductCategory(
  db: Pool,
  productId: number,
  categoryId: number,
  ctx: WriteContext = {},
): Promise<{ changed: boolean }> {
  const [productRows] = await db.execute<RowDataPacket[]>(
    'SELECT products_id FROM products WHERE products_id = ? LIMIT 1',
    [productId],
  )
  if (!productRows[0])
    throw createError({ statusCode: 404, statusMessage: 'Produkt nicht gefunden' })
  const [categoryRows] = await db.execute<RowDataPacket[]>(
    'SELECT categories_id FROM categories WHERE categories_id = ? LIMIT 1',
    [categoryId],
  )
  if (!categoryRows[0]) badRequest('Kategorie nicht gefunden')

  const current = await loadProductCategoryIds(db, productId)
  if (current.length === 1 && current[0] === categoryId) return { changed: false }

  if (!current.includes(categoryId)) {
    await dbInsert(
      db,
      'products_to_categories',
      { products_id: productId, categories_id: categoryId },
      ctx,
    )
  }
  for (const old of current.filter((c) => c !== categoryId)) {
    await dbDelete(
      db,
      'products_to_categories',
      { products_id: productId, categories_id: old },
      ctx,
    )
  }
  invalidateCatalog()
  return { changed: true }
}
