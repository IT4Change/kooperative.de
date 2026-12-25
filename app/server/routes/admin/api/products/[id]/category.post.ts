import { setProductCategory } from '../../../../../utils/categoryAdmin'

/**
 * Moves a product into one category: body `{ categoryId }`. Replaces every
 * existing category link of the product, in both shops.
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Ungültige Produkt-ID' })
  }
  const body = await readBody(event)
  const categoryId = Number(body?.categoryId)
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Ungültige Kategorie' })
  }
  const result = await setProductCategory(useDB(), id, categoryId, {
    remoteIp: getRequestIP(event, { xForwardedFor: true }),
  })
  return { ok: true, id, categoryId, ...result }
})
