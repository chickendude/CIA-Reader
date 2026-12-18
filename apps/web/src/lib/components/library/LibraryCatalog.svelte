<script lang="ts">
  import { goto, invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import type { ComponentProps, Snippet } from 'svelte';
  import { LANGUAGES, isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
  import { seriesDetailsHref, titleDetailsHref, seriesUnit, mediaGroups, mediaLabels, type MediaFilter, type MediaType } from '$lib/library/media';
  import type { CoverageSort, LibraryGridCard, SeriesCard } from '$lib/server/texts/library';
  import type { BookWordStats } from '$lib/server/texts/book-stats';
  import Button from '$lib/components/input/Button.svelte';
  import Pagination from '$lib/components/input/Pagination.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import DetailsLink from './DetailsLink.svelte';
  import VocabularySummary from './VocabularySummary.svelte';
  import MediaMark from './MediaMark.svelte';
  import BookActions from './BookActions.svelte';
  import BookMetrics from './BookMetrics.svelte';
  import MediaEditor from './MediaEditor.svelte';

  let {
    cards,
    series,
    total,
    offset,
    limit,
    language,
    filters,
    sort,
    admin,
    signedIn,
    stats,
    progress,
    personalActions,
  }: {
    cards: LibraryGridCard[];
    series?: SeriesCard[];
    total: number;
    offset: number;
    limit: number;
    language: LanguageCode | null;
    filters: MediaFilter;
    sort: CoverageSort;
    admin: boolean;
    signedIn: boolean;
    stats: Record<string, BookWordStats | null>;
    progress?: Record<string, number>;
    personalActions?: Snippet<[LibraryGridCard, (() => void) | undefined]>;
  } = $props();
  type Editor = ComponentProps<typeof MediaEditor>['initial'];
  let editor = $state<Editor>();
  const personal = $derived(!!personalActions);
  const publicPage = $derived(page.url.pathname === '/official');

  // NLP jobs finish after the upload. Refresh while the visible titles
  // are processing and once more when coverage catches up.
  let refreshing = false;
  $effect(() => {
    const pending = series?.some(group => group.ready + group.failed < group.count) || cards.some((c) => c.status === 'pending' || c.status === 'processing');
    if (!pending && !refreshing) return;
    const timer = setTimeout(() => {
      refreshing = pending;
      void invalidateAll();
    }, 3500);
    return () => clearTimeout(timer);
  });

  function href(changes: Record<string, string | undefined>) {
    const url = new URL(page.url);
    if (personal) url.searchParams.set('tab', 'your');
    url.searchParams.delete('offset');
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    return url.pathname + url.search;
  }

  function seriesHref(name: string, type: MediaType, code: string) {
    if (!personal && !publicPage && code !== language) {
      return '/official?' + new URLSearchParams({ language: code, media: type, series: name });
    }
    return href({
      series: name,
      media: type,
      view: undefined,
      q: undefined,
      ...(publicPage && { language: code }),
    });
  }

  function add(grouped: boolean) {
    editor = {
      language: language ?? 'hi',
      mediaType: filters.mediaType ?? 'book',
      seriesTitle: filters.series,
      grouped,
    };
  }

  function edit(card: LibraryGridCard) {
    if (!isSupportedLanguage(card.language)) return;
    const mediaType = card.mediaType ?? 'book';
    editor = {
      language: card.language,
      mediaType,
      grouped: Boolean(card.seriesTitle),
      seriesTitle: card.seriesTitle ?? undefined,
      edit: {
        id: card.id,
        title: card.title,
        collection: card.chapterCount != null,
        mediaType,
        seriesTitle: card.seriesTitle ?? null,
        seriesPosition: card.seriesPosition ?? null,
      },
    };
  }

  async function saved(code: LanguageCode, type: MediaType, name: string | null) {
    editor = undefined;
    const dest = name
      ? seriesHref(name, type, code)
      : !personal && !publicPage && code !== language
        ? '/official?' + new URLSearchParams({ language: code, media: type, sort: 'recent' })
        : href({
            media: type,
            view: undefined,
            series: undefined,
            q: undefined,
            sort: 'recent',
            ...(publicPage && { language: code }),
          });
    await goto(dest, { invalidateAll: true, noScroll: true });
  }

  function search(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get('q') ?? '').trim();
    void goto(href({ q: value }), { keepFocus: true, noScroll: true });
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
</nav>

<div class="tools">
  <form onsubmit={search} role="search">
    {#key filters.query}
      <TextField
        type="search"
        name="q"
        value={filters.query ?? ''}
        placeholder="Search titles and series"
        aria-label="Search titles and series"
      />
    {/key}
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
    </Button>
  </form>
  {#if publicPage}
    <select
      aria-label="Language"
      value={language ?? ''}
      onchange={(e) => goto(href({ language: e.currentTarget.value, series: undefined }))}
    >
      <option value="">All languages</option>
      {#each Object.values(LANGUAGES) as lang}<option value={lang.code}>{lang.displayName}</option
        >{/each}
    </select>
  {/if}
  {#if signedIn && !series && !filters.series}
    <select
      aria-label="Sort titles by"
      value={sort}
      onchange={(e) => goto(href({ sort: e.currentTarget.value }), { noScroll: true })}
    >
      <option value="reading">coverage</option>
      <option value="unique">unique</option>
      <option value="recent">date added</option>
    </select>
  {/if}
  <SegmentedControl
    label="Catalog view"
    value={series ? 'series' : 'titles'}
    options={[
      { value: 'titles', label: 'Titles' },
      { value: 'series', label: 'Series' },
    ]}
    onChange={(v) => goto(href({ view: v === 'series' ? v : undefined, series: undefined }), { noScroll: true })}
  />
</div>

<div class="summary">
  <div class="count">
    {#if filters.series}
      <h2 dir="auto">{filters.series}</h2>
      {#if filters.mediaType && language}
        <DetailsLink href={seriesDetailsHref(filters.series, filters.mediaType, language, personal)} title={filters.series} />
      {/if}
      <a href={href({ series: undefined, view: 'series', q: undefined })}>All series</a>
    {/if}
    <span>{total.toLocaleString('en')} {series ? 'series' : total === 1 ? 'title' : 'titles'}</span>
    {#if filters.query}<a href={href({ q: undefined })}>Clear search</a>{/if}
  </div>
  {#if personal || admin}
    <div class="actions">
      {#if !filters.series}<Button onclick={() => add(true)}>New series</Button>{/if}
      <Button variant="primary" onclick={() => add(!!filters.series)}
        >{filters.series ? 'Add to series' : 'Add media'}</Button
      >
    </div>
  {/if}
</div>

{#if series}
  <div class="groups">
    {#each series as group}
      {@const details = seriesDetailsHref(group.seriesTitle, group.mediaType, group.language, personal)}
      <article class="group">
        <div class="identity">
          <MediaMark type={group.mediaType} />
          <div class="info">
            <h2><a href={details} dir="auto">{group.seriesTitle}</a></h2>
            <div class="meta">
              <span>{mediaLabels[group.mediaType][0]}</span>
              {#if !language}<span>{LANGUAGES[group.language].displayName}</span>{/if}
              <span>{group.count} {seriesUnit(group.mediaType, group.count)}</span>
            </div>
          </div>
        </div>
        <VocabularySummary stats={group.stats} {signedIn} />
        <div class="group-footer">
          <a class="open" href={seriesHref(group.seriesTitle, group.mediaType, group.language)}>View series →</a>
          {#if group.ready < group.count}
            <span role="status">{group.ready} of {group.count} analyzed{group.failed ? ', ' + group.failed + ' failed' : ''}</span>
          {/if}
        </div>
        <div class="shortcuts"><DetailsLink href={details} title={group.seriesTitle} /></div>
      </article>
    {/each}
  </div>
{:else}
  <div class="titles">
    {#each cards as card (card.id)}
      {@const media = card.mediaType ?? 'book'}
      {@const path = card.chapterCount != null ? '/collections/' + card.id
        : personal ? '/reader/' + card.id : '/library/' + card.id}
      <article class="title-card">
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
            <a class="series" href={seriesHref(card.seriesTitle, media, card.language)}>
              <bdi>{card.seriesTitle}</bdi> <span>#{card.seriesPosition}</span>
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
          <DetailsLink href={titleDetailsHref(card.id, card.chapterCount != null, card.visibility)} title={card.title} />
        {#if personalActions}
          {@render personalActions(card, card.visibility === 'official' ? undefined : () => edit(card))}
        {:else if admin || card.isOwner}
          <BookActions
            id={card.id}
            title={card.title}
            englishTitle={card.englishTitle} romanizedTitle={card.romanizedTitle}
            collection={card.chapterCount != null}
            reparseSource={card.status !== 'processing' ? card.sourceType : undefined}
            canRename={admin}
            catalogAction={admin ? 'remove' : undefined}
            onMedia={admin ? () => edit(card) : undefined}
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
  .actions,
  .summary,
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
    /* Hide dividers at the start of a wrapped row, leaving room for focus outlines. */
    overflow: clip;
    overflow-clip-margin: 4px;
    border-bottom: 1px solid var(--rule);
    margin-bottom: 1rem;
  }
  .types a {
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
  select,
  .actions {
    font-size: 0.85rem;
  }
  .tools {
    align-items: stretch;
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
  .summary {
    margin: 1rem 0 0.7rem;
    justify-content: space-between;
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
    align-items: center;
  }
  .shortcuts :global(.book-actions) { position: relative; inset: auto; }
  .identity { display: flex; gap: 1rem; align-items: center; min-width: 0; }
  .identity > :global(div:first-child) { flex: none; }
  .identity .meta { margin-top: .3rem; }
  .group-footer {
    grid-column: 1;
    padding-inline-start: 4.4rem;
    font-size: .78rem;
    display: flex;
    flex-wrap: wrap;
    gap: .6rem;
    align-items: baseline;
    color: var(--ink-3);
  }
  .group :global(.vocabulary) { grid-column: 2; grid-row: 1 / 3; }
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
  h2 a:hover {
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
  .open,
  .count a {
    position: relative;
    color: var(--accent-ink, var(--ink));
    font-size: 0.85rem;
  }
  :global([data-theme='dark']) :is(.series, .open, .count a) {
    color: var(--accent);
  }
  .series {
    display: inline-block;
    margin-top: 0.45rem;
  }
  .series span {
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
  @container catalog (width < 52rem) {
    .group { grid-template-columns: minmax(0, 1fr); gap: 1rem; padding-inline-end: 1.2rem; }
    .group :global(.vocabulary) { grid-column: auto; grid-row: auto; }
    .identity { padding-inline-end: 2.25rem; gap: .75rem; }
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
    form {
      flex-basis: 100%;
    }
    .types {
      --spacing: 1rem;
    }
  }
</style>
