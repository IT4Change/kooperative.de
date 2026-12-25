<template>
  <div class="space-y-6">
    <NuxtLink to="/admin/products" class="text-sm text-[#00af8c] hover:underline"
      >‹ Zurück zur Liste</NuxtLink
    >

    <div v-if="error" class="bg-red-50 text-red-700 border border-red-200 rounded p-4 text-sm">
      {{
        error.statusCode === 404 ? 'Produkt nicht gefunden.' : error.statusMessage || error.message
      }}
    </div>

    <template v-if="data">
      <div class="flex flex-wrap items-center gap-3">
        <h2 class="text-xl font-bold text-gray-800">{{ data.name || `Produkt #${data.id}` }}</h2>
        <span
          class="inline-block px-2.5 py-0.5 rounded-full text-xs font-medium"
          :class="data.active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'"
        >
          {{ data.active ? 'aktiv' : 'inaktiv' }}
        </span>
      </div>

      <div class="grid gap-6 md:grid-cols-2">
        <section class="bg-white rounded-lg shadow-sm border border-gray-200">
          <header class="px-5 py-3 border-b border-gray-100 font-semibold text-gray-800">
            Stammdaten <span class="text-xs font-normal text-gray-400">(nur Anzeige)</span>
          </header>
          <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 px-5 py-4 text-sm">
            <dt class="text-gray-500">Nr.</dt>
            <dd class="font-mono">{{ data.id }}</dd>
            <dt class="text-gray-500">Modell</dt>
            <dd class="font-mono">{{ data.model || '–' }}</dd>
            <dt class="text-gray-500">Preis (netto)</dt>
            <dd class="font-mono tabular-nums">{{ euro(data.price) }}</dd>
            <dt class="text-gray-500">MwSt.</dt>
            <dd class="font-mono tabular-nums">
              {{ data.taxRate != null ? `${data.taxRate.toLocaleString('de-DE')} %` : '–' }}
            </dd>
            <dt class="text-gray-500">Preis (brutto)</dt>
            <dd class="font-mono tabular-nums">{{ euro(gross) }}</dd>
            <dt class="text-gray-500">Bestand</dt>
            <dd class="font-mono">{{ data.quantity.toLocaleString('de-DE') }}</dd>
            <dt class="text-gray-500">Verkauft</dt>
            <dd class="font-mono">{{ data.ordered.toLocaleString('de-DE') }}</dd>
            <dt class="text-gray-500">Angelegt</dt>
            <dd>{{ dateTime(data.dateAdded) }}</dd>
            <dt class="text-gray-500">Geändert</dt>
            <dd>{{ dateTime(data.lastModified) }}</dd>
          </dl>
        </section>

        <section class="bg-white rounded-lg shadow-sm border border-gray-200">
          <header class="px-5 py-3 border-b border-gray-100 font-semibold text-gray-800">
            Kategorie
          </header>
          <form class="px-5 py-4 space-y-3 text-sm" @submit.prevent="save">
            <p v-if="data.categoryIds.length === 0" class="text-amber-700">
              Keiner Kategorie zugeordnet – erscheint in keinem Shop.
            </p>
            <div v-else-if="data.categoryIds.length > 1" class="text-amber-800 space-y-1">
              <p>Im alten Shop in mehreren Kategorien verlinkt:</p>
              <ul class="list-disc pl-5">
                <li v-for="cid in data.categoryIds" :key="cid">{{ label(cid) }}</li>
              </ul>
              <p>Speichern ersetzt alle durch die gewählte Kategorie.</p>
            </div>
            <label class="flex flex-col gap-1 text-xs text-gray-600">
              Liegt in
              <select
                v-model.number="categoryId"
                class="px-3 py-2 border border-gray-300 rounded text-sm bg-white"
              >
                <option :value="0" disabled>– Kategorie wählen –</option>
                <option v-for="c in categories" :key="c.id" :value="c.id">
                  {{ label(c.id) }}{{ c.shownInStorefront ? '' : ' (im neuen Shop ausgeblendet)' }}
                </option>
              </select>
            </label>
            <div class="flex items-center gap-3">
              <button
                type="submit"
                class="px-3 py-2 bg-[#00af8c] text-white rounded text-sm hover:bg-[#009579] disabled:opacity-50"
                :disabled="busy || categoryId === 0 || unchanged"
              >
                Kategorie speichern
              </button>
              <span
                v-if="message"
                :class="messageIsError ? 'text-red-600' : 'text-green-700'"
                role="status"
                >{{ message }}</span
              >
            </div>
            <p class="text-xs text-gray-400">Wirkt sofort im alten und im neuen Shop.</p>
          </form>
        </section>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
  definePageMeta({ layout: 'admin' })

  interface ProductDetail {
    id: number
    model: string
    name: string
    price: number | null
    taxRate: number | null
    active: boolean
    quantity: number
    ordered: number
    dateAdded: string | null
    lastModified: string | null
    categoryIds: number[]
  }

  const route = useRoute()
  const { euro, dateTime, errorMessage } = useAdminFormat()
  const { categories, label } = await useAdminCategories()
  const { data, error, refresh } = await useFetch<ProductDetail>(
    `/admin/api/products/${route.params.id}`,
  )
  useHead({ title: () => `${data.value?.name || 'Produkt'} – Admin` })

  const gross = computed(() =>
    data.value?.price != null && data.value.taxRate != null
      ? data.value.price * (1 + data.value.taxRate / 100)
      : null,
  )

  const categoryId = ref(0)
  watch(
    () => data.value?.categoryIds,
    (ids) => {
      categoryId.value = ids?.length === 1 ? ids[0] : 0
    },
    { immediate: true },
  )
  const unchanged = computed(
    () => data.value?.categoryIds.length === 1 && data.value.categoryIds[0] === categoryId.value,
  )

  const busy = ref(false)
  const message = ref('')
  const messageIsError = ref(false)

  async function save() {
    busy.value = true
    message.value = ''
    try {
      await $fetch(`/admin/api/products/${route.params.id}/category`, {
        method: 'POST',
        body: { categoryId: categoryId.value },
      })
      messageIsError.value = false
      message.value = 'Kategorie gespeichert.'
      await Promise.all([refresh(), refreshNuxtData('admin-categories')])
    } catch (e) {
      messageIsError.value = true
      message.value = `Fehler: ${errorMessage(e)}`
    } finally {
      busy.value = false
    }
  }
</script>
