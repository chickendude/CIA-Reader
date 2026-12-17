<script lang="ts">
  import LanguageManager from '$lib/components/shell/LanguageManager.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import SubpageHeading from '$lib/components/shell/SubpageHeading.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  <title>Manage languages | Parhiba</title>
</svelte:head>

{#snippet heading()}
  <SubpageHeading title="Manage languages" href="/library" closeLabel="Back to library" />
{/snippet}

<PageLayout {heading}>
  {@render heading()}
  <LanguageManager
    managed={data.availableLanguages}
    knownCounts={data.knownCounts}
    addable={data.addableLanguages}
    currentLanguage={data.currentLanguage}
    error={form?.message !== undefined ? form : undefined}
  />
</PageLayout>
