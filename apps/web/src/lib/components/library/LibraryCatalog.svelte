<script lang="ts">
  import { isLibraryStaff } from '$lib/roles';
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { onDestroy, type ComponentProps, type Snippet } from 'svelte';
  import { LANGUAGES, isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
  import { episodeLabel, seasonParam, seriesParams, seriesDetailsHref, titleDetailsHref, seriesUnit, mediaGroups, mediaLabels, type MediaFilter, type MediaType } from '$lib/library/media';
  import type { User } from '$lib/server/db/schema';
  import type { CoverageSort, LibraryGridCard, SeriesCard, SortDirection } from '$lib/server/texts/library';
  import type { BookWordStats } from '$lib/server/texts/book-stats';
  import Button from '$lib/components/input/Button.svelte';
  import Pagination from '$lib/components/input/Pagination.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import AddToLibrary from './AddToLibrary.svelte';
  import DetailsLink from './DetailsLink.svelte';
  import ReprocessSeries from './ReprocessSeries.svelte';
  import VocabularySummary from './VocabularySummary.svelte';
  import MediaMark from './MediaMark.svelte';
  import BookActions from './BookActions.svelte';
  import BookMetrics from './BookMetrics.svelte';
  import SeasonFilter from './SeasonFilter.svelte';
  import MediaEditor from './MediaEditor.svelte';

  let {
    cards,
    series,
    seasons,
    total,
    offset,
    limit,
    language,
    currentLanguage,
    filters,
    sort,
    direction,
    role,
    stats,
    progress,
    personalActions,
  }: {
    cards: LibraryGridCard[];
    series?: SeriesCard[];
    seasons: (number | null)[];
    total: number;
    offset: number;
    limit: number;
    language: LanguageCode | null;
    currentLanguage?: LanguageCode | null;
    filters: MediaFilter;
    sort: CoverageSort;
    direction: SortDirection;
    role?: User['role'];
    stats: Record<string, BookWordStats | null>;
    progress?: Record<string, number>;
    personalActions?: Snippet<[LibraryGridCard]>;
  } = $props();
  type Editor = ComponentProps<typeof MediaEditor>['initial'];
  let editor = $state<Editor>();
  const signedIn = $derived(!!role);
  const admin = $derived(role === 'admin');
  const staff = $derived(isLibraryStaff(role));
  const personal = $derived(!!personalActions);
  const directionLabel = $derived(direction === 'asc' ? 'Sort descending' : 'Sort ascending');
  const publicPage = $derived(page.url.pathname === '/official');

  // NLP jobs finish after the upload. Refresh while the visible titles
  // are processing and once more when coverage catches up.
  let refreshing = false;
  $effect(() => {
    const pending = series?.some(group => group.reprocess?.remaining || group.ready + group.failed < group.count)
      || cards.some((c) => c.status === 'pending' || c.status === 'processing');
    if (!pending && !refreshing) return;
    const timer = setTimeout(() => {
      refreshing = pending;
      void invalidateAll();
    }, 3500);
    return () => clearTimeout(timer);
  });

  let draft = $state<string | null>(null);
  const query = $derived(draft ?? filters.query ?? '');
  let timer: ReturnType<typeof setTimeout>;
  let composing = false;
  beforeNavigate(({ type }) => {
    clearTimeout(timer);
    if (type === 'link' || type === 'popstate') draft = null;
  });
  onDestroy(() => clearTimeout(timer));

  function href(changes: Record<string, string | undefined>) {
    const url = new URL(page.url);
    if (personal) url.searchParams.set('tab', 'your');
    url.searchParams.delete('offset');
    if ('series' in changes) url.searchParams.delete('season');
    // Include edits even when another filter is used before the search timer fires.
    if (draft !== null) changes = { q: draft.trim(), ...changes };
    if (sort === 'position' && 'series' in changes && !changes.series) {
      changes = { sort: undefined, dir: undefined, ...changes };
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    return url.pathname + url.search;
  }

  function seriesHref(name: string, type: MediaType, code: string, season?: number) {
    if (!personal && !publicPage && code !== language) {
      return '/official?' + new URLSearchParams({ language: code, media: type, series: name, ...(season && { season: String(season) }) });
    }
    return href({
      series: name,
      season: seasonParam(season),
      sort: undefined,
      dir: undefined,
      media: type,
      view: undefined,
      q: undefined,
      ...(publicPage && { language: code }),
    });
  }

  function add() {
    editor = {
      language: language ?? currentLanguage ?? 'hi',
      mediaType: filters.mediaType ?? 'book',
      seriesTitle: filters.series,
      season: filters.season,
    };
  }

  async function saved(code: LanguageCode, type: MediaType, name: string | null, season: number | null) {
    editor = undefined;
    const dest = name
      ? seriesHref(name, type, code, season ?? undefined)
      : !personal && !publicPage && code !== language
        ? '/official?' + new URLSearchParams({ language: code, media: type, sort: 'recent' })
        : href({
            media: type,
            view: undefined,
            series: undefined,
            q: undefined,
            sort: 'recent',
            dir: undefined,
            ...(publicPage && { language: code }),
          });
    await goto(dest, { invalidateAll: true, noScroll: true });
  }

  async function updateFilters(changes: Record<string, string | undefined>, replaceState = false) {
    clearTimeout(timer);
    const text = draft;
    await goto(href(changes), { keepFocus: true, noScroll: true, replaceState });
    if (text !== null && draft === text && text === (filters.query ?? '')) draft = null;
  }

  function search(value: string) {
    draft = value;
    clearTimeout(timer);
    if (composing) return;
    if (!value.trim()) void updateFilters({}, true);
    else timer = setTimeout(() => void updateFilters({}, true), 250);
  }
</script>

<nav class="types" aria-label="Media type" data-sveltekit-noscroll>
  <a
    href={href({ media: undefined, series: undefined })}
    aria-current={!filters.mediaType ? 'page' : undefined}>All</a
  >
  {#each mediaGroups as group}
    {#each group.types as key, index}
      <a
        class:divider={index === 0}
        href={href({ media: key, series: undefined })}
        aria-current={filters.mediaType === key ? 'page' : undefined}>{mediaLabels[key][1]}</a
      >
    {/each}
  {/each}
  {#if personal || admin}
    <Button variant="primary" onclick={add}>{filters.series ? 'Add to series' : 'Add media'}</Button>
  {/if}
</nav>

<div class="tools">
  <form onsubmit={(event) => { event.preventDefault(); void updateFilters({ q: query.trim() }); }} role="search">
    <TextField
      type="search"
      name="q"
      value={query}
      placeholder="Search titles and series"
      aria-label="Search titles and series"
      oninput={(event) => search(event.currentTarget.value)}
      oncompositionstart={() => { composing = true; clearTimeout(timer); }}
      oncompositionend={(event) => { composing = false; search(event.currentTarget.value); }}
    />
    <Button type="submit" aria-label="Search">
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="2"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
      </svg>
      <Tooltip label="Search" />
    </Button>
  </form>
  {#if publicPage}
    <select
      aria-label="Language"
      value={language ?? ''}
      onchange={(e) => updateFilters({ language: e.currentTarget.value, series: undefined })}
    >
      <option value="">All languages</option>
      {#each Object.values(LANGUAGES) as lang}<option value={lang.code}>{lang.displayName}</option
        >{/each}
    </select>
  {/if}
  <div class="sorting">
    <select
      aria-label={series ? 'Sort series by' : 'Sort titles by'}
      value={sort}
      onchange={(e) => updateFilters({ sort: e.currentTarget.value, dir: undefined })}
    >
      {#if filters.series}<option value="position">Position</option>{/if}
      {#if signedIn && !series}
        <option value="reading">Coverage</option>
        <option value="unique">Unique coverage</option>
      {/if}
      <option value="recent">Date added</option>
      <option value="title">Title</option>
    </select>
    <Button
      aria-label={directionLabel}
      onclick={() => updateFilters({ dir: direction === 'asc' ? 'desc' : 'asc' })}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 4v16" />
        <path d={direction === 'asc' ? 'm2 8 4-4 4 4M13 6h2m-2 6h5m-5 6h8' : 'm2 16 4 4 4-4M13 6h8m-8 6h5m-5 6h2'} />
      </svg>
      <Tooltip label={directionLabel} />
    </Button>
  </div>
  <SegmentedControl
    label="Catalog view"
    value={series ? 'series' : 'titles'}
    options={[
      { value: 'titles', label: 'Titles' },
      { value: 'series', label: 'Series' },
    ]}
    onChange={(v) => updateFilters({
      view: v === 'series' ? v : undefined, series: undefined,
      ...(sort !== 'title' && sort !== 'recent' && { sort: undefined, dir: undefined }),
    })}
  />
</div>

<div class="count">
  {#if filters.series}
    <h2 dir="auto">{filters.series}</h2>
    {#if filters.mediaType && language}
      <DetailsLink href={seriesDetailsHref(filters.series, filters.mediaType, language, personal, filters.season)} title={filters.series} />
    {/if}
    <SeasonFilter {seasons} value={filters.season} onChange={season => updateFilters({ season })} />
    <a href={href({ series: undefined, view: 'series', q: undefined })}>All series</a>
  {/if}
  <span>{total.toLocaleString('en')} {series ? 'series' : total === 1 ? 'title' : 'titles'}</span>
  {#if filters.query}<a href={href({ q: undefined })}>Clear search</a>{/if}
</div>

{#if series}
  <div class="groups">
    {#each series as group (`${group.language}/${group.mediaType}/${group.seriesTitle}`)}
      {@const details = seriesDetailsHref(group.seriesTitle, group.mediaType, group.language, personal)}
      {@const showLibraryShortcut = !personal && staff}
      {@const reading = personal && signedIn && group.reading && (staff || !group.reading.staffOnly) ? group.reading : null}
      <article class="group" class:stacked={showLibraryShortcut || !!group.reprocess?.total}
        class:three-actions={showLibraryShortcut && !!group.reprocess?.total}>
        <div class="identity">
          <MediaMark type={group.mediaType} />
          <div class="info">
            <h2>
              <a href={reading ? `/reader/${reading.textId}` : details} dir="auto"
                aria-describedby={reading ? `reading-${reading.textId}` : undefined}>{group.seriesTitle}</a>
            </h2>
            <div class="meta">
              <span>{mediaLabels[group.mediaType][0]}</span>
              {#if !language}<span>{LANGUAGES[group.language].displayName}</span>{/if}
              {#if reading}
                {@const unit = group.mediaType === 'book' ? 'Book' : seriesUnit(group.mediaType, 1)}
                {#if reading.season}
                  <span class="part">{episodeLabel(reading.season, reading.number)}</span>
                {:else}
                  <span class="part">{unit} {reading.number}{reading.number <= group.count ? ' of ' + group.count : ''}</span>
                {/if}
              {:else}
                <span>{group.count} {seriesUnit(group.mediaType, group.count)}</span>
              {/if}
            </div>
            {#if reading}
              <div class="current-reading" id={`reading-${reading.textId}`}>
                <span>Currently reading ({reading.percent}%)</span>
                <span class="section-title" dir="auto">{reading.title}</span>
              </div>
            {/if}
          </div>
        </div>
        <VocabularySummary stats={group.stats} {signedIn} />
        {#if group.reprocess?.remaining}
          <div class="group-footer" role="status">
            Reprocessing {group.reprocess.total - group.reprocess.remaining} of {group.reprocess.total}
            {group.failed ? ', ' + group.failed + ' failed' : ''}
          </div>
        {:else if group.ready < group.count}
          <div class="group-footer" role="status">
            {group.ready} of {group.count} analyzed{group.failed ? ', ' + group.failed + ' failed' : ''}
          </div>
        {/if}
        <div class="shortcuts">
          <div class="title-links">
            <DetailsLink href={details} title={group.seriesTitle} />
            {#if group.reprocess?.total}
              <ReprocessSeries icon title={group.seriesTitle} count={group.count} media={group.mediaType}
                target={seriesParams(group.seriesTitle, group.mediaType, group.language, personal)} progress={group.reprocess} />
            {/if}
            {#if showLibraryShortcut}
              {@const params = seriesParams(group.seriesTitle, group.mediaType, group.language, false)}
              <AddToLibrary
                series
                title={group.seriesTitle}
                action={'/library?/importSeries&' + new URLSearchParams(params)}
                personalHref={group.inLibrary
                  ? seriesDetailsHref(group.seriesTitle, group.mediaType, group.language, true) : null}
              />
            {/if}
          </div>
        </div>
      </article>
    {/each}
  </div>
{:else}
  <div class="titles">
    {#each cards as card (card.id)}
      {@const media = card.mediaType ?? 'book'}
      {@const path = card.chapterCount != null ? '/collections/' + card.id
        : personal ? '/reader/' + card.id : '/library/' + card.id}
      {@const showLibraryShortcut = !personal && staff}
      <article class="title-card" class:stacked={showLibraryShortcut}>
        <div class="info">
          <h2><a href={path} dir="auto">{card.title}</a></h2>
          <div class="meta">
            <span>{mediaLabels[media][0]}</span>
            {#if !language && isSupportedLanguage(card.language)}<span
                >{LANGUAGES[card.language].displayName}</span
              >{/if}
            {#if card.chapterCount != null}<span>{card.chapterCount} chapters</span>{/if}
            {#if card.status && card.status !== 'ready'}<span>{card.status}</span>{/if}
          </div>
          {#if card.seriesTitle}
            <a class="series" href={seriesHref(card.seriesTitle, media, card.language, card.season ?? undefined)}>
              <bdi>{card.seriesTitle}</bdi> <span>{card.season && card.seriesPosition ? episodeLabel(card.season, card.seriesPosition) : '#' + card.seriesPosition}</span>
            </a>
          {/if}
          {#if progress && signedIn}<small>{progress[card.id] ?? 0}% read</small>{/if}
        </div>
        {#if card.status === 'pending' || card.status === 'processing'}
          <p class="processing" role="status">Analyzing text…</p>
        {:else}
          <BookMetrics stats={stats[card.id]} {signedIn} showUniqueCoverage={sort === 'unique'} />
        {/if}
        <div class="shortcuts">
          <div class="title-links">
            <DetailsLink href={titleDetailsHref(card.id, card.chapterCount != null, card.visibility)} title={card.title} />
            {#if showLibraryShortcut}
              <AddToLibrary
                action={`/library/${card.id}?/import` + (card.chapterCount != null ? '&collection=true' : '')}
                title={card.title}
                personalHref={card.isSaved || card.isOwner
                  ? card.chapterCount != null ? path : `/reader/${card.id}` : null}
              />
            {/if}
          </div>
        {#if personalActions}
          {@render personalActions(card)}
        {:else if staff || card.isOwner}
          <BookActions
            id={card.id}
            title={card.title}
            englishTitle={card.englishTitle} romanizedTitle={card.romanizedTitle}
            collection={card.chapterCount != null}
            reparseSource={(admin || card.isOwner) && card.status !== 'processing' ? card.sourceType : undefined}
            saved={card.isSaved && !card.isOwner}
            deleteTarget={staff && card.chapterCount == null ? { kind: 'official', id: card.id, title: card.title }
              : (admin || role === 'staff') && card.visibility === 'official'
                ? { kind: 'collection', id: card.id, title: card.title } : undefined}
            canEdit={admin}
            catalogAction={admin ? 'remove' : undefined}
            media={admin ? card : undefined}
          />
        {/if}
        </div>
      </article>
    {/each}
  </div>
{/if}
{#if !total}<p class="empty">{series ? 'No matching series.' : 'No matching titles.'}</p>{/if}
<Pagination {total} {limit} {offset} hrefFor={(n) => href({ offset: n ? String(n) : undefined })} />

{#if editor}<MediaEditor
    {personal}
    initial={editor}
    onClose={() => (editor = undefined)}
    onSave={saved}
  />{/if}

<style>
  .types,
  .tools,
  .meta,
  .count,
  form {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
  }
  .types {
    --spacing: 1.2rem;
    gap: 0 var(--spacing);
    align-items: stretch;
    /* Hide dividers at the start of a wrapped row, leaving room for focus outlines. */
    overflow: clip;
    overflow-clip-margin: 4px;
    border-bottom: 1px solid var(--rule);
    margin-bottom: 1rem;
  }
  .types :global(button) {
    margin-inline-start: auto;
    margin-block: 0.25rem;
  }
  .types a {
    display: flex;
    align-items: center;
    text-decoration: none;
    color: var(--ink-2);
    padding: 0.6rem 0.1rem;
    font-size: 0.9rem;
    border-bottom: 2px solid transparent;
  }
  .types a.divider {
    position: relative;
  }
  .types a.divider::before {
    content: '';
    position: absolute;
    inset-inline-start: calc(var(--spacing) / -2);
    top: 50%;
    transform: translateY(-50%);
    height: 1em;
    border-inline-start: 1px solid var(--ink-3);
    opacity: 0.65;
  }
  .types a[aria-current],
  .types a:hover {
    color: var(--ink);
    border-color: var(--accent);
  }
  .types a[aria-current] {
    font-weight: 650;
  }
  .tools,
  select {
    font-size: 0.85rem;
  }
  .tools {
    align-items: stretch;
  }
  .sorting {
    display: flex;
    gap: 0.35rem;
    min-width: 0;
  }
  .sorting :global(button) {
    width: 2.25rem;
    padding: 0;
  }
  form {
    flex: 1 1 17rem;
    gap: 0.35rem;
    flex-wrap: nowrap;
    min-width: 0;
  }
  select {
    min-width: 0;
    padding: 0.45rem;
    border: 1px solid var(--card-edge);
    border-radius: 7px;
    color: var(--ink);
    background: var(--card);
  }
  .count {
    margin: 1rem 0 0.7rem;
  }
  .count,
  small,
  .meta,
  .empty {
    color: var(--ink-3);
    font-size: 0.81rem;
  }
  .meta {
    gap: 0.5rem;
  }
  .meta span:first-child {
    color: var(--ink-2);
    font-size: 0.6rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .titles,
  .groups {
    display: grid;
    gap: 0.75rem;
  }
  article {
    display: grid;
    gap: 1.5rem;
    border: 1px solid var(--card-edge);
    padding: 1rem 1.2rem;
    border-radius: 12px;
    background: var(--card);
    min-width: 0;
    color: var(--ink);
    overflow-wrap: anywhere;
    box-shadow: var(--shadow-1);
  }
  article {
    position: relative;
    grid-template-columns: minmax(0, 1.4fr) minmax(15rem, 1fr);
  }
  .title-card { padding-inline-end: 6rem; }
  .shortcuts {
    display: flex;
    position: absolute;
    top: .45rem;
    right: .45rem;
    z-index: 2;
    align-items: flex-start;
  }
  .title-links { display: grid; justify-items: center; }
  .shortcuts :global(.book-actions) { position: relative; inset: auto; }
  .identity { display: flex; gap: 1rem; align-items: center; min-width: 0; }
  .identity > :global(div:first-child) { flex: none; }
  .part::first-letter { text-transform: uppercase; }
  .current-reading {
    display: grid;
    justify-items: start;
    gap: .15rem;
    margin-top: .65rem;
    font-size: .78rem;
    color: var(--ink-3);
  }
  .section-title {
    color: var(--ink);
    font-size: .85rem;
    line-height: 1.45;
  }
  .identity .meta { margin-top: .3rem; }
  .group-footer {
    grid-column: 1;
    padding-inline-start: 4.4rem;
    font-size: .78rem;
    color: var(--ink-3);
  }
  article:has(:global(.book-actions.open)) {
    z-index: 4;
  }
  article :global(.metrics) {
    margin: 0;
  }
  .group {
    padding-inline-end: 3.8rem;
    grid-template-columns: minmax(0, 1fr) minmax(29rem, 1.45fr);
    gap: .5rem 2rem;
    align-items: center;
  }
  .group.stacked { --actions: 2; min-height: calc(var(--actions) * var(--touch-target) + 1rem); }
  .group.three-actions { --actions: 3; }
  article:hover {
    border-color: var(--accent);
  }
  h2 {
    font-family: var(--font-serif);
    font-weight: 600;
    color: var(--ink);
    font-size: 1.3rem;
    line-height: 1.28;
    margin: 0;
  }
  h2 a {
    color: inherit;
    text-decoration: none;
  }
  .title-card h2 a:hover {
    text-decoration: underline;
  }
  h2 a::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 12px;
  }
  h2 a:focus-visible::after {
    outline: 2px solid var(--accent);
  }
  .series,
  .count a {
    position: relative;
    color: var(--accent-ink, var(--ink));
    font-size: 0.85rem;
  }
  :global([data-theme='dark']) :is(.series, .count a) {
    color: var(--accent);
  }
  .series {
    display: inline-block;
    margin-top: 0.45rem;
  }
  .series span {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  small {
    display: block;
    margin-top: 0.6rem;
  }
  .processing {
    align-self: center;
    color: var(--ink-3);
    font-size: 0.875rem;
  }
  .empty {
    text-align: center;
    margin: 2.5rem 0;
  }
  @container catalog (width >= 52rem) {
    .group:has(.group-footer) :global(.vocabulary) { grid-column: 2; grid-row: 1 / 3; }
  }
  @container catalog (width < 52rem) {
    .group { grid-template-columns: minmax(0, 1fr); gap: 1rem; padding-inline-end: 1.2rem; }
    .identity { gap: .75rem; }
    .identity .info { flex: 1; min-width: 0; }
    .identity :is(h2, .meta) { padding-inline-end: 2.25rem; }
    .group.stacked .identity { min-height: calc(var(--actions) * var(--touch-target) - .55rem); }
    .group.stacked .current-reading { padding-inline-end: 2.25rem; }
    .group-footer { padding-inline-start: 0; }
  }
  .groups { container: catalog / inline-size; }
  @media (max-width: 760px) {
    article {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.95rem;
    }
    article.title-card {
      padding-inline-end: 1.2rem;
    }
    .title-card .info {
      padding-inline-end: 4.9rem;
    }
    .title-card.stacked .info {
      min-height: calc(2 * var(--touch-target) - .55rem);
    }
    form {
      flex-basis: 100%;
    }
    .types {
      --spacing: 1rem;
    }
  }
  @media (max-width: 350px) {
    .types { --spacing: 0.625rem; }
    .tools { column-gap: 0.35rem; }
    select { padding-inline: 0.25rem; }
    .tools :global(.segments span) { padding-inline: 0.3rem; }
  }
</style>
