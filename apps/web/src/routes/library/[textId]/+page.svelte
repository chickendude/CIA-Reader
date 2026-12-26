<script lang="ts">
  import AuthorName from '$lib/components/library/AuthorName.svelte';
  import { episodeLabel, isPrint, mediaLabels, seriesDetailsHref } from '$lib/library/media';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import { reviewHref, supportsContextReview } from '$lib/dictionary/context-review';
  import { page } from '$app/state';
  import { enhance } from '$app/forms';
  import BookMetrics from '$lib/components/library/BookMetrics.svelte';
  import ReanalysisNotice from '$lib/components/library/ReanalysisNotice.svelte';
  import SubpageHeading from '$lib/components/shell/SubpageHeading.svelte';
  import BookStudyDeck from '$lib/components/library/BookStudyDeck.svelte';
  import BookComparison from './BookComparison.svelte';
  import { coverForId } from '$lib/components/library/cover.js';
  import type { PageProps } from './$types';
  let { data, form }: PageProps = $props();
  let importing = $state(false);
  const book = $derived(data.book);
  const seriesUrl = $derived(book.seriesTitle ? seriesDetailsHref(book.seriesTitle, book.mediaType, book.language, false, book.season ?? undefined) : null);
</script>

<svelte:head><title>{book.title} | Official | Parhiba</title></svelte:head>

{#snippet heading()}
  <SubpageHeading title={book.title} href="/library?tab=official" closeLabel="Back to official library" />
{/snippet}

<PageLayout {heading}>
<div class="book-page">
  <div class="book-header">
    {@render heading()}
    <BookComparison books={data.books} comparison={data.comparison} title={book.title} />
  </div>
  <div class="book-layout">
    <div class={`book-cover cover-${coverForId(book.id)}`}><span>{book.title}</span></div>
    <div class="book-info">
      <AuthorName author={book.author} language={book.language} />
      <div class="media">
        <span>{mediaLabels[book.mediaType ?? 'book'][0]}</span>
        {#if seriesUrl}<a href={seriesUrl}>{book.seriesTitle} {book.season && book.seriesPosition ? episodeLabel(book.season, book.seriesPosition) : '#' + book.seriesPosition}</a>{/if}
      </div>
      <section class="coverage" aria-label="Title statistics">
        <BookMetrics stats={book.words ? book : null} bands={data.deckBands} signedIn={data.isAuthenticated} showUniqueCoverage />
        {#if data.isStaff && book.analysisStale}<ReanalysisNotice />{/if}
      </section>
      {#key JSON.stringify([book.id, data.user?.id])}
        <BookStudyDeck {book} books={data.books} bands={data.deckBands} userId={data.user?.id} preferences={data.deckPreferences} />
      {/key}
      {#if data.isStaff || !book.staffOnly}
        <div class="reading">
          {#if data.canReview && supportsContextReview(book.language)}<a class="btn" href={reviewHref(book.language, page.url, book.id)}>Review dictionary matches</a>{/if}
          <a class="btn" href={`/reader/${book.id}`}>{isPrint(book.mediaType) ? 'Read book' : 'Read transcript'}</a>
          {#if data.isStaff}
            {#if book.personalTextId}<a class="btn" href={`/reader/${book.personalTextId}`}>Open in my library</a>
            {:else}<form method="POST" action="?/import" use:enhance={() => {
              importing = true;
              return async ({ update }) => { try { await update(); } finally { importing = false; } };
            }}><button class="btn" disabled={importing}>{importing ? 'Adding…' : 'Add to my library'}</button></form>{/if}
          {/if}
        </div>
      {/if}
      {#if form?.message}<p role="alert">{form.message}</p>{/if}
    </div>
  </div>
</div>
</PageLayout>

<style>
  .book-header { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: .75rem; margin-bottom: 1rem; }
  .book-header :global(.subpage-heading) { margin-bottom: 0; }
  .book-header :global(button[aria-haspopup="dialog"]) { grid-column: 2; }
  .book-layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 2.5rem; }
  .book-cover { min-height: 330px; align-self: start; padding: 2rem; border-radius: 10px; background: var(--accent); color: var(--accent-ink,white); display: flex; flex-direction: column; justify-content: space-between; box-shadow: 0 8px 24px #0002; }
  .book-cover span { font-family: var(--font-serif); font-size: 2rem; line-height: 1.3; }

  .media { display: flex; flex-wrap: wrap; gap: .7rem; margin-bottom: .8rem; color: var(--ink-2); font-size: .9rem; }
  .coverage { border-top: 1px solid var(--rule); padding: .5rem 0 1.5rem; }
  .coverage :global(.metrics) { max-width: 32rem; }
  .reading { display: flex; align-items: center; flex-wrap: wrap; gap: .75rem; }
  .btn { display: inline-block; padding: .6rem .85rem; border: 1px solid var(--rule); border-radius: 6px; background: var(--card); color: var(--ink); text-decoration: none; font: inherit; font-size: .85rem; cursor: pointer; }
  button:disabled { opacity: .6; cursor: wait; }
  @media(max-width: 700px) {  .book-layout { grid-template-columns: 1fr; gap: 1.5rem; } .book-cover { min-height: 180px; } }
</style>
