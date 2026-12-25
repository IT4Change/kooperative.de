<template>
  <div class="space-y-4">
    <p class="text-sm text-gray-600">
      Änderungen wirken sofort in beiden Shops – alter und neuer Shop teilen sich die Kategorien,
      auch ihre Reihenfolge. Eine verschobene Kategorie steht zunächst am Ende ihrer neuen Ebene.
    </p>

    <div v-if="error" class="bg-red-50 text-red-700 border border-red-200 rounded p-4 text-sm">
      Fehler beim Laden: {{ error.statusMessage || error.message }}
    </div>

    <p
      v-if="message"
      class="text-sm"
      :class="messageIsError ? 'text-red-600' : 'text-green-700'"
      role="status"
    >
      {{ message }}
    </p>

    <div class="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr class="bg-gray-50 text-left text-gray-500 border-b border-gray-200">
            <th class="px-2 py-2.5 font-medium w-16"><span class="sr-only">Reihenfolge</span></th>
            <th class="px-4 py-2.5 font-medium">Kategorie</th>
            <th class="px-4 py-2.5 font-medium text-right">Produkte</th>
            <th class="px-4 py-2.5 font-medium">Nr.</th>
            <th class="px-4 py-2.5 font-medium" />
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          <tr v-if="pending">
            <td colspan="5" class="px-4 py-8 text-center text-gray-400">Lädt…</td>
          </tr>
          <tr v-else-if="categories.length === 0">
            <td colspan="5" class="px-4 py-8 text-center text-gray-400">Keine Kategorien.</td>
          </tr>
          <template v-for="c in categories" :key="c.id">
            <tr :class="editing === c.id ? 'bg-[#00af8c]/5' : 'hover:bg-gray-50'">
              <td class="px-2 py-1 whitespace-nowrap">
                <button
                  class="px-1.5 py-0.5 rounded text-gray-500 hover:bg-gray-200 disabled:opacity-25 disabled:hover:bg-transparent"
                  :aria-label="`${c.name} nach oben`"
                  :disabled="busy || isFirst(c)"
                  @click="reorder(c, 'up')"
                >
                  ↑
                </button>
                <button
                  class="px-1.5 py-0.5 rounded text-gray-500 hover:bg-gray-200 disabled:opacity-25 disabled:hover:bg-transparent"
                  :aria-label="`${c.name} nach unten`"
                  :disabled="busy || isLast(c)"
                  @click="reorder(c, 'down')"
                >
                  ↓
                </button>
              </td>
              <td class="px-4 py-2.5" :style="{ paddingLeft: `${1 + c.depth * 1.5}rem` }">
                <span :class="c.depth === 0 ? 'font-semibold text-gray-800' : 'text-gray-700'">{{
                  c.name
                }}</span>
                <span
                  v-if="!c.shownInStorefront"
                  class="ml-2 inline-block px-2 py-0.5 rounded-full text-xs bg-gray-100 text-gray-500"
                  >im neuen Shop ausgeblendet</span
                >
              </td>
              <td class="px-4 py-2.5 text-right font-mono tabular-nums">
                <NuxtLink
                  v-if="c.productCount > 0"
                  :to="`/admin/products?category=${c.id}`"
                  class="text-[#00af8c] hover:underline"
                  >{{ c.productCount.toLocaleString('de-DE') }}</NuxtLink
                >
                <span v-else class="text-gray-400">0</span>
              </td>
              <td class="px-4 py-2.5 font-mono text-gray-500">{{ c.id }}</td>
              <td class="px-4 py-2.5 text-right">
                <button
                  v-if="editing !== c.id"
                  class="text-[#00af8c] hover:underline"
                  :aria-label="`${c.name} bearbeiten`"
                  @click="startEdit(c)"
                >
                  Bearbeiten
                </button>
              </td>
            </tr>
            <tr v-if="editing === c.id" class="bg-[#00af8c]/5">
              <td colspan="5" class="px-4 pb-4">
                <form class="flex flex-wrap items-end gap-3" @submit.prevent="save(c)">
                  <label class="flex flex-col gap-1 text-xs text-gray-600">
                    Name
                    <input
                      v-model="form.name"
                      maxlength="32"
                      required
                      class="px-3 py-2 border border-gray-300 rounded text-sm w-64 focus:outline-none focus:ring-2 focus:ring-[#00af8c]/40 focus:border-[#00af8c]"
                    />
                  </label>
                  <label class="flex flex-col gap-1 text-xs text-gray-600">
                    Liegt unter
                    <select
                      v-model.number="form.parentId"
                      class="px-3 py-2 border border-gray-300 rounded text-sm w-80 bg-white"
                    >
                      <option :value="0">– oberste Ebene –</option>
                      <option v-for="p in parentOptions(c.id)" :key="p.id" :value="p.id">
                        {{ label(p.id) }}
                      </option>
                    </select>
                  </label>
                  <button
                    type="submit"
                    class="px-3 py-2 bg-[#00af8c] text-white rounded text-sm hover:bg-[#009579] disabled:opacity-50"
                    :disabled="busy"
                  >
                    Speichern
                  </button>
                  <button
                    type="button"
                    class="px-3 py-2 border rounded text-sm"
                    :disabled="busy"
                    @click="editing = null"
                  >
                    Abbrechen
                  </button>
                </form>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
  import type { AdminCategory } from '~/composables/useAdminCategories'

  definePageMeta({ layout: 'admin' })
  useHead({ title: 'Kategorien – Admin' })

  const { errorMessage } = useAdminFormat()
  const { categories, error, pending, refresh, label, subtreeIds } = await useAdminCategories()

  const editing = ref<number | null>(null)
  const form = reactive({ name: '', parentId: 0 })
  const busy = ref(false)
  const message = ref('')
  const messageIsError = ref(false)

  /** Every category except the given one and its subtree — the server refuses those too. */
  function parentOptions(id: number): AdminCategory[] {
    const excluded = subtreeIds(id)
    return categories.value.filter((c) => !excluded.has(c.id))
  }

  /** Siblings in the order both shops show them — the order of the API's list. */
  function siblings(c: AdminCategory): AdminCategory[] {
    return categories.value.filter((s) => s.parentId === c.parentId)
  }
  const isFirst = (c: AdminCategory) => siblings(c)[0].id === c.id
  const isLast = (c: AdminCategory) => siblings(c).at(-1)!.id === c.id

  async function reorder(c: AdminCategory, direction: 'up' | 'down') {
    busy.value = true
    message.value = ''
    try {
      await $fetch(`/admin/api/categories/${c.id}/move`, { method: 'POST', body: { direction } })
      await refresh()
    } catch (e) {
      messageIsError.value = true
      message.value = `Fehler: ${errorMessage(e)}`
    } finally {
      busy.value = false
    }
  }

  function startEdit(c: AdminCategory) {
    editing.value = c.id
    form.name = c.name
    form.parentId = c.parentId
    message.value = ''
  }

  async function save(c: AdminCategory) {
    busy.value = true
    message.value = ''
    try {
      const res = await $fetch<{ changed: boolean }>(`/admin/api/categories/${c.id}`, {
        method: 'POST',
        body: { name: form.name, parentId: form.parentId },
      })
      messageIsError.value = false
      message.value = res.changed ? `„${form.name.trim()}“ gespeichert.` : 'Keine Änderung.'
      editing.value = null
      await refresh()
    } catch (e) {
      messageIsError.value = true
      message.value = `Fehler: ${errorMessage(e)}`
    } finally {
      busy.value = false
    }
  }
</script>
