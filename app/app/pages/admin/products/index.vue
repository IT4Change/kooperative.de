<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <input
        v-model="search"
        type="search"
        aria-label="Produkte durchsuchen"
        placeholder="Suche: Nr., Name, Modell…"
        class="px-3 py-2 border border-gray-300 rounded text-sm w-72 focus:outline-none focus:ring-2 focus:ring-[#00af8c]/40 focus:border-[#00af8c]"
        @keyup.enter="pushQuery()"
      />
      <button
        class="px-3 py-2 bg-[#00af8c] text-white rounded text-sm hover:bg-[#009579]"
        @click="pushQuery()"
      >
        Suchen
      </button>
      <label class="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer">
        <input
          type="checkbox"
          :checked="onlyActive"
          class="rounded border-gray-300 text-[#00af8c] focus:ring-[#00af8c]"
          @change="toggleActive"
        />
        nur aktive
      </label>
      <select
        aria-label="Nach Kategorie filtern"
        :value="categoryFilter"
        class="px-3 py-2 border border-gray-300 rounded text-sm bg-white max-w-xs"
        @change="setCategory(($event.target as HTMLSelectElement).value)"
      >
        <option value="">alle Kategorien</option>
        <option v-for="c in categories" :key="c.id" :value="String(c.id)">
          {{ label(c.id) }}
        </option>
      </select>
      <span v-if="data" class="text-sm text-gray-500 ml-auto"
        >{{ data.total.toLocaleString('de-DE') }} Produkte</span
      >
    </div>

    <div v-if="error" class="bg-red-50 text-red-700 border border-red-200 rounded p-4 text-sm">
      Fehler beim Laden: {{ error.statusMessage || error.message }}
    </div>

    <div class="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr class="bg-gray-50 text-left text-gray-500 border-b border-gray-200">
            <th class="px-4 py-2.5 font-medium">Nr.</th>
            <th class="px-4 py-2.5 font-medium">Modell</th>
            <th class="px-4 py-2.5 font-medium">Name</th>
            <th class="px-4 py-2.5 font-medium">Kategorie</th>
            <th class="px-4 py-2.5 font-medium text-right">Preis (netto)</th>
            <th class="px-4 py-2.5 font-medium text-right">Verkauft</th>
            <th class="px-4 py-2.5 font-medium">Status</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
          <tr v-if="pending">
            <td colspan="7" class="px-4 py-8 text-center text-gray-400">Lädt…</td>
          </tr>
          <tr v-else-if="(data?.products.length ?? 0) === 0">
            <td colspan="7" class="px-4 py-8 text-center text-gray-400">
              Keine Produkte gefunden.
            </td>
          </tr>
          <tr v-for="p in data?.products ?? []" :key="p.id" class="hover:bg-gray-50">
            <td class="px-4 py-2.5 font-mono text-gray-500">{{ p.id }}</td>
            <td class="px-4 py-2.5 font-mono text-gray-500">{{ p.model || '–' }}</td>
            <td class="px-4 py-2.5">
              <NuxtLink :to="`/admin/products/${p.id}`" class="text-gray-800 hover:underline">{{
                p.name
              }}</NuxtLink>
            </td>
            <td class="px-4 py-2.5 text-gray-500">
              {{ p.categoryIds.length ? p.categoryIds.map(label).join(', ') : '–' }}
            </td>
            <td class="px-4 py-2.5 text-right font-mono tabular-nums">{{ euro(p.price) }}</td>
            <td class="px-4 py-2.5 text-right font-mono">
              {{ p.ordered.toLocaleString('de-DE') }}
            </td>
            <td class="px-4 py-2.5">
              <span
                class="inline-block px-2 py-0.5 rounded-full text-xs font-medium"
                :class="p.active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'"
              >
                {{ p.active ? 'aktiv' : 'inaktiv' }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="totalPages > 1" class="flex items-center justify-center gap-2 text-sm">
      <button
        class="px-3 py-1.5 border rounded disabled:opacity-40"
        :disabled="page <= 1"
        @click="setPage(page - 1)"
      >
        ‹ Zurück
      </button>
      <span class="px-2 text-gray-500">Seite {{ page }} / {{ totalPages }}</span>
      <button
        class="px-3 py-1.5 border rounded disabled:opacity-40"
        :disabled="page >= totalPages"
        @click="setPage(page + 1)"
      >
        Weiter ›
      </button>
    </div>

    <p class="text-xs text-gray-400">
      Anzeige aus der Shop-Datenbank. Die Kategorie eines Produkts lässt sich in seiner
      Detailansicht ändern.
    </p>
  </div>
</template>

<script setup lang="ts">
  definePageMeta({ layout: 'admin' })
  useHead({ title: 'Produkte – Admin' })

  const { euro } = useAdminFormat()
  const route = useRoute()
  const router = useRouter()

  const search = ref(typeof route.query.q === 'string' ? route.query.q : '')
  const onlyActive = computed(() => route.query.active === '1')
  const categoryFilter = computed(() =>
    typeof route.query.category === 'string' ? route.query.category : '',
  )
  const { categories, label } = await useAdminCategories()
  const page = computed(() => Math.max(1, Number(route.query.page) || 1))
  const LIMIT = 50

  interface ProductRow {
    id: number
    model: string
    name: string
    price: number | null
    active: boolean
    ordered: number
    quantity: number
    categoryIds: number[]
  }
  interface ProductList {
    total: number
    page: number
    limit: number
    products: ProductRow[]
  }

  const apiQuery = computed(() => ({
    q: route.query.q || '',
    active: route.query.active || '',
    category: categoryFilter.value,
    page: String(page.value),
    limit: String(LIMIT),
  }))
  const { data, error, pending } = await useFetch<ProductList>('/admin/api/products', {
    query: apiQuery,
  })
  const totalPages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / LIMIT)))

  function pushQuery(over: Record<string, string | undefined> = {}) {
    const query = prune({
      q: search.value || undefined,
      active: onlyActive.value ? '1' : undefined,
      category: categoryFilter.value || undefined,
      ...over,
    })
    void router.push({ path: '/admin/products', query })
  }
  function toggleActive() {
    pushQuery({ active: onlyActive.value ? undefined : '1' })
  }
  function setCategory(id: string) {
    pushQuery({ category: id || undefined })
  }
  function setPage(p: number) {
    pushQuery({ page: p > 1 ? String(p) : undefined })
  }
  function prune(q: Record<string, string | undefined>): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(q)) if (v != null && v !== '') out[k] = v
    return out
  }
</script>
