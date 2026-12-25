import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { describe, it, expect } from 'vitest'
import { defineComponent, h } from 'vue'

import { useAdminCategories } from './useAdminCategories'

/**
 * Lookups over the admin's category tree. subtreeIds leans on the depth-first
 * order of the API: a subtree is the run of deeper entries after its root.
 */
const CATEGORIES = [
  { id: 21, depth: 0, path: ['Bücher'] },
  { id: 29, depth: 1, path: ['Bücher', 'Karten'] },
  { id: 30, depth: 2, path: ['Bücher', 'Karten', 'Alt'] },
  { id: 24, depth: 0, path: ['Papeterie'] },
]
registerEndpoint('/admin/api/categories', () => ({ categories: CATEGORIES }))

async function setup() {
  let api!: Awaited<ReturnType<typeof useAdminCategories>>
  await mountSuspended(
    defineComponent({
      async setup() {
        api = await useAdminCategories()
        return () => h('div')
      },
    }),
  )
  return api
}

describe('useAdminCategories', () => {
  it('labels a category by its path, an unknown one by its id', async () => {
    const { label } = await setup()

    expect(label(30)).toBe('Bücher › Karten › Alt')
    expect(label(4711)).toBe('#4711')
  })

  it('collects a category and everything below it', async () => {
    const { subtreeIds } = await setup()

    expect([...subtreeIds(21)]).toStrictEqual([21, 29, 30])
    expect([...subtreeIds(29)]).toStrictEqual([29, 30])
    expect([...subtreeIds(24)]).toStrictEqual([24])
  })

  it('returns just the id for one missing from the tree', async () => {
    const { subtreeIds } = await setup()

    expect([...subtreeIds(4711)]).toStrictEqual([4711])
  })
})
