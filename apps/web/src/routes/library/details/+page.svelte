<script lang="ts">
  import AuthorName from '$lib/components/library/AuthorName.svelte';
  import { onDestroy } from 'svelte';
  import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
  import { seriesRange } from '$lib/library/series-range';
  import TextField from '$lib/components/input/TextField.svelte';
  import { episodeLabel, mediaLabels, seriesParams, seriesUnit, titleDetailsHref } from '$lib/library/media';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import SubpageHeading from '$lib/components/shell/SubpageHeading.svelte';
  import Button from '$lib/components/input/Button.svelte';
  import Pagination from '$lib/components/input/Pagination.svelte';
  import BookStudyDeck from '$lib/components/library/BookStudyDeck.svelte';
  import VocabularySummary from '$lib/components/library/VocabularySummary.svelte';
  import DetailsLink from '$lib/components/library/DetailsLink.svelte';
  import SeasonFilter from '$lib/components/library/SeasonFilter.svelte';
  import ReprocessSeries from '$lib/components/library/ReprocessSeries.svelte';
  import MediaMark from '$lib/components/library/MediaMark.svelte';
  import '$lib/styles/entry-table.css';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const series = $derived(data.kind === 'series');
  const signedIn = $derived(Boolean(data.user));
  const unit = $derived(seriesUnit(data.mediaType, data.positions.length));
  const plural = $derived(seriesUnit(data.mediaType, 2));
  const label = $derived(plural[0]?.toUpperCase() + plural.slice(1));
  let field = $state<HTMLInputElement>();
  let draft = $state<string | null>(null);
  let problem = $state('');
  const input = $derived(draft ?? data.range);
  const editing = $derived(input.trim() !== data.range);
  const debounceMs = 650;
  let timer: ReturnType<typeof setTimeout>;
  beforeNavigate(({ type }) => {
    if (type === 'link' || type === 'popstate') {
      clearTimeout(timer);
      draft = null;
      problem = '';
    }
  });
  onDestroy(() => clearTimeout(timer));

  function changeSeason(season: string) {
    clearTimeout(timer);
    draft = null;
    problem = '';
    const params = new URLSearchParams(data.query);
    params.delete('parts');
    if (season) params.set('season', season);
    else params.delete('season');
    void goto('/library/details?' + params, { keepFocus: true, noScroll: true });
  }

  function clearRange() {
    filter('', true);
    field?.focus();
  }

  function filter(value: string, immediate = false) {
    clearTimeout(timer);
    draft = value;
    problem = '';
    timer = setTimeout(async () => {
      const range = value.trim();
      problem = seriesRange(range, data.positions).error;
      if (problem) return;
      const params = new URLSearchParams(data.query);
      if (range) params.set('parts', range);
      else params.delete('parts');
      await goto('/library/details?' + params, { replaceState: true, keepFocus: true, noScroll: true });
      // A slower response must not overwrite the next number being typed.
      if (draft === value && data.range === range) draft = null;
    }, immediate ? 0 : debounceMs);
  }

  const number = new Intl.NumberFormat('en');
  function hrefFor(offset: number) {
    const params = new URLSearchParams(data.query);
    if (offset) params.set('offset', String(offset));
    return '/library/details?' + params + '#parts';
  }

  $effect(() => {
    if (data.ready + data.failed >= data.count && !(data.kind === 'series' && data.reprocess?.remaining)) return;
    const timer = setTimeout(() => void invalidateAll(), 6000);
    return () => clearTimeout(timer);
  });
</script>

<svelte:head><title>{data.title} | Library | Parhiba</title></svelte:head>

{#snippet heading()}
  <SubpageHeading title={data.title} href={data.backHref} closeLabel="Back to library" />
{/snippet}

<PageLayout heading={series ? undefined : heading}>
  {#if !series}{@render heading()}{/if}
  <section class="overview" aria-label={series ? 'Series statistics' : 'Title statistics'}>
    <header>
      <MediaMark type={data.mediaType} />
      <div class="identity">
        {#if series}<PageTitle dir="auto">{data.title}</PageTitle>{/if}
        {#if data.kind !== 'series'}<AuthorName author={data.author} language={data.language} />{/if}
        <div class="meta">
          <strong>{mediaLabels[data.mediaType][0]}{series ? ' series' : ''}</strong>
          {#if series}
            <span aria-live="polite">{data.range ? data.count + ' of ' : ''}{data.positions.length} {unit}</span>
          {:else if data.kind === 'collection'}<span>{data.count} {data.count === 1 ? 'part' : 'parts'}</span>{/if}
          {#if data.kind !== 'series' && data.seriesHref}
            <a href={data.seriesHref}>{data.seriesTitle}{#if data.season && data.position} {episodeLabel(data.season, data.position)}{/if}</a>
          {/if}
        </div>
      </div>
      {#if data.kind === 'series'}
        <SeasonFilter seasons={data.seasons} value={data.season} onChange={changeSeason} />
        <form class="range" onsubmit={(event) => { event.preventDefault(); filter(input, true); }}>
          <TextField aria-label={label} bind:element={field} value={input}
            placeholder={data.seasons.length > 1 && data.season === undefined
              ? 'Episode numbers across seasons' : `filter ${plural} (1-10, 15, 17-20)`}
            autocomplete="off" spellcheck={false} aria-invalid={!!problem}
            aria-describedby={problem ? 'range-error' : undefined}
            oninput={(event) => filter(event.currentTarget.value)} />
          {#if input}
            <Button variant="text" onclick={clearRange}>Clear</Button>
          {/if}
          {#if problem}<small id="range-error" role="alert">{problem}</small>{/if}
        </form>
        {#if data.reprocess?.total}
          <ReprocessSeries title={data.title} count={data.seriesCount} media={data.mediaType}
            target={seriesParams(data.title, data.mediaType, data.language, data.query.catalog === 'personal')}
            progress={data.reprocess} />
        {/if}
      {:else}
        <Button href={data.openHref}>{data.kind === 'collection' ? 'Open collection' : 'Read'}</Button>
      {/if}
    </header>
    {#if data.ready < data.count}
      <p role="status">{data.ready} of {data.count} analyzed{data.failed ? ', ' + data.failed + ' failed' : ''}</p>
    {/if}
    <VocabularySummary stats={data.stats} bands={data.bands} {signedIn} detailed />
    {#if data.ready < data.count}
      <p>Anki export requires all parts to finish analysis.</p>
    {:else if data.bands.length}
      {#key JSON.stringify([data.id, data.title, data.mediaType, data.language, data.user?.id])}
        <BookStudyDeck book={data} books={data.books} bands={data.bands} query={data.query} {series} userId={data.user?.id} preferences={data.deckPreferences} disabled={editing} />
      {/key}
    {/if}
  </section>

  {#if series}
    <h2 id="parts">{label} <span>{data.count}</span></h2>
    <div class="entry-table-wrap">
      <table class="entry-table" aria-labelledby="parts">
        <thead>
          <tr>
            <th>#</th><th>Title</th>
            {#if signedIn}<th>Coverage</th>{/if}
            <th class="extra">Words</th><th class="extra">Unique</th><th class="extra">Unparsed</th>
            <th aria-label="Details"></th>
          </tr>
        </thead>
        <tbody>
          {#each data.parts as part}
            {@const details = titleDetailsHref(part.id, part.collection, part.visibility)}
            <tr class="linked-row">
              <td>{part.season && data.season === undefined ? episodeLabel(part.season, part.position) : part.position}</td>
              <td>
                <a class="row-link" dir="auto" href={part.collection ? '/collections/' + part.id
                  : part.visibility === 'official' ? details : '/reader/' + part.id}>{part.title}</a>
                {#if part.failed || part.pending}<small>{part.failed ? 'Analysis failed' : 'Analyzing…'}</small>{/if}
              </td>
              {#if signedIn}
                <td>
                  {#if part.stats?.learningPct != null}
                    {part.stats.learningPct}%
                    <div class="bar"><div style:width={part.stats.learningPct + '%'}></div></div>
                  {:else}N/A{/if}
                </td>
              {/if}
              {#each [part.stats?.words, part.stats?.uniqueWords, part.stats?.unparsedWords] as n}
                <td class="extra">{n == null ? 'N/A' : number.format(n)}</td>
              {/each}
              <td><DetailsLink href={details} title={part.title} /></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if data.count > data.limit}
      <Pagination {hrefFor} total={data.count} limit={data.limit} offset={data.offset} />
    {/if}
  {/if}
</PageLayout>

<style>
  .overview {
    padding: clamp(1rem, 2vw, 1.5rem);
    background: var(--card);
    border: 1px solid var(--card-edge);
    border-radius: 14px;
    box-shadow: var(--shadow-1);
  }
  header, .meta { display: flex; align-items: center; flex-wrap: wrap; gap: 1rem; }
  .identity { flex: 1 1 12rem; min-width: 0; }
  .identity :global(.page-title) { font-size: clamp(1.25rem, 2vw, 1.65rem); margin: 0 0 .25rem; }
  .meta { color: var(--ink-2); font-size: .88rem; gap: .5rem 1rem; overflow-wrap: anywhere; }
  .range {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: .3rem .65rem;
    align-items: center;
    width: min(100%, 19rem);
    font-size: .86rem;
    color: var(--ink-2);
  }
  .range :global(input) { background: var(--paper); }
  .range :global(input:placeholder-shown) { grid-column: 1 / -1; }
  .range small { grid-column: 1 / -1; }
  .range [role="alert"] { color: var(--err); }
  .meta strong { color: var(--ink); }
  .meta a { color: inherit; text-underline-offset: .18em; }
  .overview :global(.vocabulary) { margin: 1.25rem 0 .35rem; }
  .overview :global(section) { margin-top: 1.25rem; padding: 1rem 0 0; }
  h2 { margin: 1.6rem 0 .8rem; font: 600 1.25rem var(--font-serif); scroll-margin-top: 5rem; }
  h2 span, small, p { font: 400 .84rem var(--font-sans); color: var(--ink-3); }
  small { display: block; }
  .entry-table { font-variant-numeric: tabular-nums; }
  .entry-table tbody td { vertical-align: middle; padding-block: .5rem; }
  .entry-table :is(td, th):first-child { color: var(--ink-3); width: 1%; white-space: nowrap; }
  .entry-table :is(td, th):last-child { width: 2.5rem; }
  .entry-table :is(td, th):nth-child(n + 3) { text-align: right; white-space: nowrap; }
  .entry-table td:nth-child(2) { width: 52%; }
  .entry-table :global(.details-link) { z-index: 2; }
  .bar { height: .25rem; background: var(--rule); margin-top: .25rem; border-radius: 1rem; }
  .bar div { height: 100%; background: var(--accent); border-radius: inherit; }
  @media (width < 840px) {
    .extra { display: none; }
    .entry-table thead th, .entry-table tbody td { padding-inline: .35rem; }
    .entry-table :is(td, th):first-child { padding-left: .65rem; }
    .identity { flex-basis: 7rem; }
  }
</style>
