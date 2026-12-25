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

      <div class="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm" data-testid="shop-links">
        <a
          v-if="data.storefront.path"
          :href="data.storefront.path"
          target="_blank"
          rel="noopener"
          class="text-[#00af8c] hover:underline"
          >Im neuen Shop ansehen ↗</a
        >
        <span v-else class="text-amber-700">{{ notInStorefront }}</span>
        <span v-if="data.storefront.groupedUnder" class="text-gray-500"
          >als Größe von „{{ data.storefront.groupedUnder }}“</span
        >
        <a
          v-if="data.active"
          :href="data.legacyUrl"
          target="_blank"
          rel="noopener"
          class="text-[#00af8c] hover:underline"
          >Im alten Shop ansehen ↗</a
        >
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
            <dt class="text-gray-500">Aufrufe</dt>
            <dd class="font-mono">{{ data.viewed.toLocaleString('de-DE') }}</dd>
            <dt class="text-gray-500">Gewicht</dt>
            <dd class="font-mono tabular-nums">
              {{ data.weight ? `${data.weight.toLocaleString('de-DE')} kg` : '–' }}
            </dd>
            <dt class="text-gray-500">Verfügbar ab</dt>
            <dd>{{ dateTime(data.dateAvailable) }}</dd>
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

      <section
        class="bg-white rounded-lg shadow-sm border border-gray-200"
        aria-labelledby="images-heading"
      >
        <header
          id="images-heading"
          class="px-5 py-3 border-b border-gray-100 font-semibold text-gray-800"
        >
          Bilder <span class="text-xs font-normal text-gray-400">(nur Anzeige)</span>
        </header>
        <p v-if="data.images.length === 0" class="px-5 py-4 text-sm text-gray-500">
          Keine Bilder hinterlegt.
        </p>
        <ul v-else class="grid gap-4 px-5 py-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          <li v-for="img in data.images" :key="img.slot" data-testid="product-image">
            <figure class="space-y-1">
              <a :href="img.url" target="_blank" rel="noopener" class="block">
                <img
                  :src="img.url"
                  :alt="`${img.slot}: ${img.file}`"
                  loading="lazy"
                  class="w-full aspect-square object-contain bg-gray-50 border border-gray-200 rounded"
                />
              </a>
              <figcaption class="text-xs">
                <span class="block text-gray-600">{{ img.slot }}</span>
                <span class="block font-mono text-gray-400 break-all">{{ img.file }}</span>
              </figcaption>
            </figure>
          </li>
        </ul>
      </section>

      <section
        class="bg-white rounded-lg shadow-sm border border-gray-200"
        aria-labelledby="texts-heading"
      >
        <header
          id="texts-heading"
          class="px-5 py-3 border-b border-gray-100 font-semibold text-gray-800"
        >
          Texte
          <span class="text-xs font-normal text-gray-400"
            >(nur Anzeige, so wie der neue Shop sie zeigt)</span
          >
        </header>
        <div class="divide-y divide-gray-100">
          <div
            v-for="t in data.texts"
            :key="t.key"
            class="px-5 py-3 text-sm space-y-1"
            :data-testid="`text-${t.key}`"
          >
            <h3 class="text-xs font-medium text-gray-500">{{ t.label }}</h3>
            <p v-if="t.plain" class="text-gray-800 whitespace-pre-line">{{ t.plain }}</p>
            <p v-else class="text-gray-400">–</p>
            <details v-if="t.html && t.html !== t.plain" class="text-xs">
              <summary class="cursor-pointer text-gray-500 hover:text-gray-700">
                HTML-Quelltext
              </summary>
              <pre
                class="mt-1 p-2 bg-gray-50 border border-gray-200 rounded whitespace-pre-wrap break-words font-mono text-gray-700"
                >{{ t.html }}</pre>
            </details>
          </div>
        </div>
      </section>

      <section
        class="bg-white rounded-lg shadow-sm border border-gray-200"
        aria-labelledby="seo-heading"
      >
        <header
          id="seo-heading"
          class="px-5 py-3 border-b border-gray-100 font-semibold text-gray-800"
        >
          Suchmaschinen und Links
          <span class="text-xs font-normal text-gray-400">(nur Anzeige)</span>
        </header>
        <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 px-5 py-4 text-sm">
          <dt class="text-gray-500">Seitentitel</dt>
          <dd>{{ data.seo.title || '–' }}</dd>
          <dt class="text-gray-500">Meta-Beschreibung</dt>
          <dd class="whitespace-pre-line">{{ data.seo.description || '–' }}</dd>
          <dt class="text-gray-500">Keywords</dt>
          <dd>{{ data.seo.keywords || '–' }}</dd>
          <dt class="text-gray-500">SEO-URL (alter Shop)</dt>
          <dd class="font-mono break-all">{{ data.seo.url || '–' }}</dd>
          <dt class="text-gray-500">Hersteller-URL</dt>
          <dd class="break-all">{{ data.externalUrl || '–' }}</dd>
        </dl>
      </section>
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
    viewed: number
    weight: number
    dateAdded: string | null
    lastModified: string | null
    dateAvailable: string | null
    images: { slot: string; file: string; url: string }[]
    texts: { key: string; label: string; html: string; plain: string }[]
    seo: { title: string; description: string; keywords: string; url: string }
    externalUrl: string
    legacyUrl: string
    storefront: {
      path: string | null
      groupedUnder: string | null
      reason: 'inactive' | 'uncategorised' | 'hidden' | null
    }
    categoryIds: number[]
  }

  const NOT_IN_STOREFRONT = {
    inactive: 'Inaktiv – in keinem Shop sichtbar.',
    uncategorised: 'Ohne Kategorie – in keinem Shop sichtbar.',
    hidden: 'Erscheint nicht im neuen Shop (Kategorie dort ausgeblendet).',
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

  const notInStorefront = computed(() => NOT_IN_STOREFRONT[data.value!.storefront.reason!])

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
