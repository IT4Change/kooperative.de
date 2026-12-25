import { updateCategory } from '../../../../utils/categoryAdmin'

import type { CategoryChange } from '../../../../utils/categoryAdmin'

/**
 * Renames and/or moves a category: body `{ name?, parentId? }` (parentId 0 =
 * top level). Applies to both shops, which share the category tables.
 */
export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Ungültige Kategorie-ID' })
  }
  const body = await readBody(event)
  const change: CategoryChange = {}
  if (body?.name !== undefined) {
    if (typeof body.name !== 'string') {
      throw createError({ statusCode: 400, statusMessage: 'Ungültiger Name' })
    }
    change.name = body.name
  }
  if (body?.parentId !== undefined) {
    const parentId = Number(body.parentId)
    if (!Number.isInteger(parentId) || parentId < 0) {
      throw createError({ statusCode: 400, statusMessage: 'Ungültige übergeordnete Kategorie' })
    }
    change.parentId = parentId
  }
  const result = await updateCategory(useDB(), id, change, {
    remoteIp: getRequestIP(event, { xForwardedFor: true }),
  })
  return { ok: true, id, ...result }
})
