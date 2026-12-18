<script lang="ts">
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import SubpageHeading from '$lib/components/shell/SubpageHeading.svelte';
  import UploadForm from './UploadForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const title = $derived(`Upload ${data.selectedLanguageDisplay} text`);
  const parent = $derived(data.collections.find((c) => c.id === data.parentCollectionId));
</script>

<svelte:head>
  <title>{title} | Parhiba</title>
</svelte:head>

{#snippet heading()}
  {#if parent}
    <SubpageHeading {title} href={`/collections/${parent.id}`} closeLabel={`Return to ${parent.title}`} />
  {:else}
    <PageTitle>{title}</PageTitle>
  {/if}
{/snippet}

<PageLayout {heading}>
  <div class="page-form">
    <header>{@render heading()}</header>
    {#key data.parentCollectionId ?? data.selectedLanguage}
      <UploadForm {data} {form} />
    {/key}
  </div>
</PageLayout>
