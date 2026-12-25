import { moveCategoryInOrder } from '../../../../../utils/categoryAdmin'

/**
 * Moves a category one place up or down among its siblings: body
 * `{ direction: 'up' | 'down' }`. The order applies to both shops.
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Ungültige Kategorie-ID' })
  }
  const body = await readBody(event)
  const direction = body?.direction
  if (direction !== 'up' && direction !== 'down') {
    throw createError({ statusCode: 400, statusMessage: 'Ungültige Richtung' })
  }
  const result = await moveCategoryInOrder(useDB(), id, direction, {
    remoteIp: getRequestIP(event, { xForwardedFor: true }),
  })
  return { ok: true, id, direction, ...result }
})
