import { loadAdminCategories } from '../../../../utils/categoryAdmin'

/** The category tree of the shared DB, depth-first in storefront order. */
export default defineEventHandler(async () => {
  return { categories: await loadAdminCategories(useDB()) }
})
