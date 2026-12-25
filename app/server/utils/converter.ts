import type { Product, ProductVariant, Category, CategorySlug } from '~/data/products'

export interface DbProduct {
  products_id: number
  /** DECIMAL — mysql2 returns these as strings unless `decimalNumbers` is set. */
  products_price: string
  products_model: string | null
  products_image: string | null
  products_image_detail_1: string
  products_image_detail_2: string
  products_image_detail_3: string
  products_image_detail_4: string
  products_image_detail_5: string
  products_date_added: Date | string | null
  /** DECIMAL — see products_price. */
  tax_rate: string
  products_name: string
  products_description: string | null
  products_description2: string | null
  products_content: string | null
  products_sizes: string | null
  products_viewed: number
  products_head_title_tag: string | null
  products_head_desc_tag: string | null
  products_head_keywords_tag: string | null
  category_id: number
  category_name: string
}

function grossPrice(netPrice: number, taxRate: number): number {
  return Math.round(netPrice * (1 + taxRate / 100) * 100) / 100
}

export interface DbCategory {
  categories_id: number
  categories_name: string
  parent_id: number
  sort_order: number | null
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

export interface CategoryPath {
  slug: CategorySlug
  parentSlug: CategorySlug | null
}

/**
 * Build unique path-based slugs for categories, walking up the parent chain.
 * Same-named categories (e.g. two "Bücher" entries) get disambiguated via their
 * parent's path: top-level "Bücher" → "buecher", Papeterie → "Bücher" → "papeterie/buecher".
 */
export function buildCategoryPaths(rows: DbCategory[]): Map<number, CategoryPath> {
  const byId = new Map<number, DbCategory>()
  for (const row of rows) byId.set(row.categories_id, row)

  const cache = new Map<number, CategoryPath>()

  function resolve(id: number): CategoryPath | null {
    if (cache.has(id)) return cache.get(id)!
    const row = byId.get(id)
    if (!row) return null
    const self = slugify(row.categories_name)
    if (row.parent_id === 0) {
      const path: CategoryPath = { slug: self, parentSlug: null }
      cache.set(id, path)
      return path
    }
    const parent = resolve(row.parent_id)
    const parentSlug = parent?.slug ?? null
    const slug = parentSlug ? `${parentSlug}/${self}` : self
    const path: CategoryPath = { slug, parentSlug }
    cache.set(id, path)
    return path
  }

  for (const row of rows) resolve(row.categories_id)
  return cache
}

// Matches size suffixes like "0,5 Liter", "10 Liter", "1 kg", "450 g"
// safe-regex's star-height heuristic flags the nested `(\d+(?:[,.]\d+)?)` group, but
// the alternatives are mutually exclusive and the input is our own catalog's product
// names (VARCHAR, never user-supplied) — no backtracking blowup is reachable here.
// eslint-disable-next-line security/detect-unsafe-regex
const SIZE_REGEX = /^(.+?)\s+(\d+(?:[,.]\d+)?)\s*(Liter|l|L|ml|kg|g)\s*$/

// Matches quantity tier suffixes like "10+", "50+", "800+"
const QUANTITY_REGEX = /^(.+?)\s+(\d+)\+\s*$/

interface ParsedVariant {
  baseName: string
  size: string
  amount: number
  unit: string
  type: 'size' | 'quantity'
  /** Only for `type: 'quantity'` — the tier threshold read off the "N+" suffix. */
  minQty?: number
}

function parseVariant(name: string): ParsedVariant | null {
  // Try size first
  const sizeMatch = SIZE_REGEX.exec(name)
  if (sizeMatch) {
    const baseName = sizeMatch[1].trim()
    const numStr = sizeMatch[2].replace(',', '.')
    const amount = parseFloat(numStr)
    let unit = sizeMatch[3]

    const unitLower = unit.toLowerCase()
    if (unitLower === 'liter' || unitLower === 'l') unit = 'L'
    if (unitLower === 'ml') unit = 'ml'
    if (unitLower === 'kg') unit = 'kg'
    if (unitLower === 'g') unit = 'g'

    const size = `${sizeMatch[2]} ${unit}`
    let refAmount = amount
    if (unit === 'ml') {
      refAmount = amount / 1000
      unit = 'L'
    }
    if (unit === 'g') {
      refAmount = amount / 1000
      unit = 'kg'
    }

    return { baseName, size, amount: refAmount, unit, type: 'size' }
  }

  // Try quantity tier
  const qtyMatch = QUANTITY_REGEX.exec(name)
  if (qtyMatch) {
    const baseName = qtyMatch[1].trim()
    const minQty = parseInt(qtyMatch[2])
    return {
      baseName,
      size: `ab ${minQty} Stk.`,
      amount: 1,
      unit: 'Stk',
      type: 'quantity',
      minQty,
    }
  }

  return null
}

/** The plain text the storefront shows for a legacy HTML field. */
export function stripHtml(html: string | null): string {
  if (!html) return ''
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&auml;/g, 'ä')
    .replace(/&ouml;/g, 'ö')
    .replace(/&uuml;/g, 'ü')
    .replace(/&szlig;/g, 'ß')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function buildImageUrl(filename: string | null): string | null {
  if (!filename || filename.trim() === '') return null
  return `https://shop.kooperative.de/images/${filename}`
}

function collectImages(row: DbProduct): string[] {
  const images: string[] = []
  const mainImg = buildImageUrl(row.products_image)
  if (mainImg) images.push(mainImg)
  for (const col of [
    row.products_image_detail_1,
    row.products_image_detail_2,
    row.products_image_detail_3,
    row.products_image_detail_4,
    row.products_image_detail_5,
  ]) {
    const img = buildImageUrl(col)
    if (img) images.push(img)
  }
  return images
}

function isoDate(value: Date | string | null): string | undefined {
  if (!value) return undefined
  const d = value instanceof Date ? value : new Date(value)
  if (isNaN(d.getTime()) || d.getFullYear() < 2000) return undefined
  return d.toISOString()
}

function extraFields(row: DbProduct, name: string) {
  return {
    slug: slugify(name),
    model: row.products_model || undefined,
    content: stripHtml(row.products_content) || undefined,
    details: stripHtml(row.products_description2) || undefined,
    metaTitle: row.products_head_title_tag || undefined,
    metaDescription: stripHtml(row.products_head_desc_tag) || undefined,
    metaKeywords: row.products_head_keywords_tag || undefined,
    viewCount: row.products_viewed || undefined,
    dateAdded: isoDate(row.products_date_added),
  }
}

export function convertCategory(row: DbCategory, paths: Map<number, CategoryPath>): Category {
  const path = paths.get(row.categories_id)
  return {
    slug: path?.slug ?? slugify(row.categories_name),
    name: row.categories_name,
    description: '',
    parentSlug: path?.parentSlug ?? null,
  }
}

/**
 * Groups DB rows into Products, merging size variants.
 * Variant detection: products with matching base name (minus size suffix)
 * and same category, where variant rows typically have no images.
 */
export function groupProducts(rows: DbProduct[], paths: Map<number, CategoryPath>): Product[] {
  const categoryFor = (row: DbProduct): CategorySlug =>
    paths.get(row.category_id)?.slug ?? slugify(row.category_name)
  // First pass: group variant rows by base name
  const groups = new Map<string, DbProduct[]>()
  const solos: DbProduct[] = []

  for (const row of rows) {
    const parsed = parseVariant(row.products_name)
    if (parsed) {
      const key = `${parsed.baseName}__${row.category_id}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(row)
    } else {
      solos.push(row)
    }
  }

  // Second pass: check if any solo product is actually the base of a variant group
  for (const row of solos) {
    const key = `${row.products_name.trim()}__${row.category_id}`
    if (groups.has(key)) {
      // This solo is the base product for an existing variant group
      groups.get(key)!.unshift(row)
    } else {
      groups.set(`__solo__${row.products_id}`, [row])
    }
  }

  const products: Product[] = []

  for (const [, group] of groups) {
    if (group.length === 1) {
      // Single product (no variants)
      const row = group[0]
      const parsed = parseVariant(row.products_name)
      const name = parsed ? parsed.baseName : row.products_name
      products.push({
        id: String(row.products_id),
        name,
        price: grossPrice(Number(row.products_price), Number(row.tax_rate)),
        description: stripHtml(row.products_description),
        category: categoryFor(row),
        unit: parsed ? parsed.size : row.products_sizes ? stripHtml(row.products_sizes) : undefined,
        images: collectImages(row),
        ...extraFields(row, name),
      })
    } else {
      // Multiple variants — find the base (the one with images)
      const sorted = [...group].sort((a, b) => {
        const aHasImg = a.products_image ? 1 : 0
        const bHasImg = b.products_image ? 1 : 0
        return bHasImg - aHasImg // images first
      })

      const base = sorted[0]
      const baseParsed = parseVariant(base.products_name)
      const baseName = baseParsed?.baseName ?? base.products_name

      // Collect all available images from the group for fallback
      const allGroupImages: string[] = []
      for (const row of sorted) {
        allGroupImages.push(...collectImages(row))
      }
      const fallbackImage = allGroupImages[0] ?? ''

      // Determine variant type from the first parsed variant. A group only ever
      // forms because one of its names parsed (see the first pass above), so
      // there is always one to read the type from.
      const variantType = sorted
        .map((r) => parseVariant(r.products_name))
        .find((p) => p !== null)!.type

      const variants: ProductVariant[] = sorted.map((row) => {
        const parsed = parseVariant(row.products_name)
        const rowImages = collectImages(row)
        if (parsed) {
          return {
            productId: String(row.products_id),
            size: parsed.size,
            price: grossPrice(Number(row.products_price), Number(row.tax_rate)),
            amount: parsed.amount,
            referenceUnit: parsed.unit,
            image: rowImages[0] ?? fallbackImage,
            // parseVariant already read the threshold off the name.
            ...(parsed.minQty !== undefined ? { minQty: parsed.minQty } : {}),
          }
        }
        // Base product without suffix (e.g. single unit for quantity tiers)
        return {
          productId: String(row.products_id),
          size: '1 Stk.',
          price: grossPrice(Number(row.products_price), Number(row.tax_rate)),
          amount: 1,
          referenceUnit: 'Stk',
          image: rowImages[0] ?? fallbackImage,
          minQty: 1,
        }
      })

      // Sort variants: by minQty for quantity tiers, by amount for size variants
      if (variantType === 'quantity') {
        variants.sort((a, b) => (a.minQty ?? 0) - (b.minQty ?? 0))
      } else {
        variants.sort((a, b) => a.amount - b.amount)
      }

      // Use description from the base product
      const baseDescription = stripHtml(base.products_description)
      // Collect images: base first, then any from variants as fallback
      let images = collectImages(base)
      if (images.length === 0) {
        for (const row of sorted) {
          images = collectImages(row)
          if (images.length > 0) break
        }
      }

      products.push({
        id: String(base.products_id),
        name: baseName,
        price: variants[0].price,
        description: baseDescription,
        category: categoryFor(base),
        images,
        variants,
        ...(variantType === 'quantity' ? { variantType: 'quantity' as const } : {}),
        ...extraFields(base, baseName),
      })
    }
  }

  // Sort by viewCount (popularity) descending, then name
  products.sort(
    (a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0) || a.name.localeCompare(b.name, 'de'),
  )

  // Ensure unique slugs
  const usedSlugs = new Set<string>()
  for (const p of products) {
    let slug = p.slug
    let i = 2
    while (usedSlugs.has(slug)) {
      slug = `${p.slug}-${i++}`
    }
    p.slug = slug
    usedSlugs.add(slug)
  }

  return products
}
