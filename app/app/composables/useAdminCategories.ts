/** A category as GET /admin/api/categories returns it (see server/utils/categoryAdmin.ts). */
export interface AdminCategory {
  id: number
  parentId: number
  name: string
  path: string[]
  slug: string
  depth: number
  productCount: number
  shownInStorefront: boolean
}

/**
 * The admin's category tree (depth-first, storefront order) plus lookups the
 * category, product list and product detail views share.
 */
export async function useAdminCategories() {
  const { data, error, pending, refresh } = await useFetch<{ categories: AdminCategory[] }>(
    '/admin/api/categories',
    { key: 'admin-categories' },
  )
  const categories = computed(() => data.value?.categories ?? [])
  const byId = computed(() => new Map(categories.value.map((c) => [c.id, c])))

  /** "Papeterie › Postkarten"; an id missing from the tree shows as "#id". */
  function label(id: number): string {
    return byId.value.get(id)?.path.join(' › ') ?? `#${id}`
  }

  /**
   * The id itself and all ids below it. Relies on the depth-first order: the
   * subtree is the run of deeper entries right after the category.
   */
  function subtreeIds(id: number): Set<number> {
    const list = categories.value
    const start = list.findIndex((c) => c.id === id)
    const ids = new Set<number>([id])
    if (start === -1) return ids
    for (let i = start + 1; i < list.length && list[i].depth > list[start].depth; i++) {
      ids.add(list[i].id)
    }
    return ids
  }

  return { categories, error, pending, refresh, label, subtreeIds }
}
