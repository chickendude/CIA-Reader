<script lang="ts">
  import AuthorPicker from '$lib/components/library/AuthorPicker.svelte';
  import { mediaLabels, printTypes, type Author } from '$lib/library/media';
  import CollectionTitles from '$lib/components/library/CollectionTitles.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import { goto } from '$app/navigation';
  import type { PageProps } from './$types';

  import { untrack } from 'svelte';
  let { data }: PageProps = $props();

  let mediaType = $state<(typeof printTypes)[number]>('book');
  let author = $state<Author | null>(null);
  let title = $state('');
  let englishTitle = $state('');
  let romanizedTitle = $state('');
  let language = $state(untrack(() => data.languages[0]?.code ?? 'hi'));
  let kind = $state<'chapter_book' | 'course' | 'anthology'>('chapter_book');
  let description = $state('');
  let coverUrl = $state('');
  let saving = $state(false);
  let saveError = $state<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    if (!title.trim()) {
      saveError = 'Title is required';
      return;
    }
    saving = true;
    saveError = null;
    try {
      const res = await fetch('/api/v1/collections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title,
          englishTitle,
          romanizedTitle,
          language,
          kind,
          ...(kind === 'chapter_book' && { mediaType, author: author ?? undefined }),
          description: description.trim() || null,
          coverUrl: coverUrl.trim() || null,
        }),
      });
      if (!res.ok) {
        saveError = (await res.text().catch(() => '')) || `HTTP ${res.status}`;
        return;
      }
      const data = (await res.json()) as { collection: { id: string } };
      void goto(`/collections/${data.collection.id}`);
    } finally {
      saving = false;
    }
  }
</script>

<svelte:head>
  <title>New collection | Parhiba</title>
</svelte:head>

{#snippet heading()}
  <PageTitle>New collection</PageTitle>
{/snippet}

<PageLayout {heading}>
<div class="nc page-form">
  <header>{@render heading()}</header>
  <form onsubmit={submit} class="nc-form">
    <label class="nc-row">
      <span class="nc-l">Title</span>
      <!-- dir=auto so RTL (Yiddish) titles/descriptions lay out correctly. -->
      <input id="nc-title" type="text" dir="auto" bind:value={title} maxlength="200" required />
    </label>
    <CollectionTitles {title} {language} bind:englishTitle bind:romanizedTitle />
    <div class="nc-grid">
      <label class="nc-row">
        <span class="nc-l">Language</span>
        <select id="nc-lang" onchange={() => author = null} bind:value={language}>
          {#each data.languages as lang}
            <option value={lang.code}>{lang.displayName}</option>
          {/each}
        </select>
      </label>
      <label class="nc-row">
        <span class="nc-l">Kind</span>
        <select id="nc-kind" bind:value={kind}>
          <option value="chapter_book">Chapter book</option>
          <option value="course">Course</option>
          <option value="anthology">Anthology</option>
        </select>
      </label>
    </div>
    {#if kind === 'chapter_book'}
      <label class="nc-row">
        <span class="nc-l">Book type</span>
        <select bind:value={mediaType}>
          {#each printTypes as type}
            <option value={type}>{mediaLabels[type][0]}</option>
          {/each}
        </select>
      </label>
      {#key language}<AuthorPicker {language} bind:value={author} disabled={saving} />{/key}
    {/if}
    <label class="nc-row">
      <span class="nc-l">Description (optional)</span>
      <textarea id="nc-desc" dir="auto" bind:value={description} maxlength="2000" rows="3"></textarea>
    </label>
    <label class="nc-row">
      <span class="nc-l">Cover image URL (optional)</span>
      <input id="nc-cover" type="url" bind:value={coverUrl} maxlength="500" />
    </label>
    {#if saveError}
      <p class="nc-err" role="alert">{saveError}</p>
    {/if}
    <footer class="nc-foot">
      <button type="button" onclick={() => goto('/library')}>Cancel</button>
      <button type="submit" class="nc-submit" disabled={saving || !title.trim()}>
        {saving ? 'Creating…' : 'Create collection'}
      </button>
    </footer>
  </form>
</div>
</PageLayout>

<style>
  .nc-form {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .nc-row {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .nc-l {
    font-size: 0.66rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-3, var(--color-fg-muted));
    font-weight: 500;
  }
  .nc-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.85rem;
  }
  input,
  select,
  textarea {
    padding: 0.4rem 0.55rem;
    border: 1px solid var(--card-edge, var(--color-border));
    border-radius: 6px;
    background: var(--card, var(--color-bg));
    color: var(--ink, var(--color-fg));
    font: inherit;
    font-size: 0.9rem;
  }
  .nc-foot {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
    margin-top: 0.5rem;
  }
  .nc-foot button {
    background: transparent;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 6px;
    padding: 0.4rem 0.85rem;
    font: inherit;
    cursor: pointer;
    color: var(--ink, var(--color-fg));
  }
  .nc-submit {
    background: var(--accent, var(--color-accent)) !important;
    color: var(--accent-ink, var(--color-bg)) !important;
    border-color: var(--accent, var(--color-accent)) !important;
  }
  .nc-submit:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .nc-err {
    color: var(--err, #b94545);
    font-size: 0.82rem;
    margin: 0;
  }
</style>
