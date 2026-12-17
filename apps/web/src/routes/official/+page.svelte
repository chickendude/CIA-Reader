<script lang="ts">
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import OfficialCatalog from '$lib/components/library/OfficialCatalog.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const stats = $derived(Object.fromEntries(data.page.cards.map((card) => [card.id, card.stats])));
</script>

<svelte:head>
  <title>Official library | Parhiba</title>
  <meta
    name="description"
    content="Browse titles and series in Parhiba's official library and compare vocabulary coverage."
  />
</svelte:head>

{#snippet heading()}<PageTitle>Official library</PageTitle>{/snippet}

<PageLayout {heading}>
  {@render heading()}
  <OfficialCatalog
    cards={data.page.cards}
    series={data.seriesPage?.cards}
    total={data.page.totalCount}
    limit={data.page.limit}
    offset={data.page.offset}
    filters={data.filters}
    sort={data.sort}
    language={data.language}
    {stats}
    admin={data.user?.role === 'admin'}
    signedIn={!!data.user}
  />
</PageLayout>
