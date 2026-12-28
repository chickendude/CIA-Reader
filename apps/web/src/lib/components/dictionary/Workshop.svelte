<script lang="ts">
  import { grammarLabel } from '$lib/dictionary/grammar';
  import { mediaTypes, seriesUnit } from '$lib/library/media';
  import EnglishLoanFlag from './EnglishLoanFlag.svelte';
  import { formatHeadwords } from '$lib/dictionary/headwords';
  import { readerChapterHref } from '$lib/components/reader/url-anchor.js';
  import { numberedMeanings } from '$lib/dictionary/meanings';
  import Pagination from '$lib/components/input/Pagination.svelte';
  import ReviewPicker from './ReviewPicker.svelte';
  import ReviewMediaFilter from './ReviewMediaFilter.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import { afterNavigate, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { SvelteSet } from 'svelte/reactivity';
  import { onMount, untrack } from 'svelte';
  import {
    blankWorkshopWord,
    type WorkshopWord as Word,
    type Draft,
    type Match,
    type ReviewItem,
  } from '$lib/dictionary/workshop';
  import { workshop as send } from '$lib/dictionary/workshop-client';
  import WorkshopReports from './WorkshopReports.svelte';
  import WorkshopEditor from '$lib/components/dictionary/WorkshopEditor.svelte';
  import type { loadWorkshop } from '$lib/server/dictionary/workshop-page';
  import { reprocessWithToast } from '$lib/text/reprocess.js';
  import Button from '$lib/components/input/Button.svelte';

  const toastStore = getToastStore();
  import { dictionaryProfile } from '$lib/dictionary/profiles';
  type PageData = Awaited<ReturnType<typeof loadWorkshop>>;
  let { data, visible = true }: { data: PageData; visible?: boolean } = $props();
  const language = $derived(data.language.code);
  const scriptLetters = $derived(new RegExp('\\p{Script=' + data.language.script + '}', 'u'));
  const profile = $derived(dictionaryProfile(language));
  function workshop<T>(action: string, fields: Record<string, unknown>, signal?: AbortSignal) {
    return send<T>(action, fields, signal, language);
  }
  let word = $state<Word>(untrack(() => data.initial ?? blankWorkshopWord(data.observed)));
  let draft = $state<Draft>(untrack(() => structuredClone($state.snapshot(word.draft))));
  let selectionSource = $state<'none' | 'editor' | 'list'>(
    untrack(() => data.initial || data.observed ? 'editor' : 'none'),
  );
  let tab = $state<'dictionary' | 'review'>(
    untrack(() => (data.initial || data.browse ? 'dictionary' : 'review')),
  );
  let query = $state(untrack(() => data.query)),
    offset = $state(untrack(() => data.offset)),
    refresh = $state(0);
  let reviewLinks = $state(untrack(() => page.url.searchParams.has('relations')));
  // Shallow history updates leave page.url at the last full navigation.
  // Keep the latest filters together until the next navigation replaces them.
  let listUrl: URL = $derived(page.url);
  export function currentUrl() {
    return listUrl;
  }
  const limit = 40;
  const bookPreference = $derived(`parhiba.${profile.preferenceKey ?? language}.reviewBook.${page.data.user?.id}`);
  const kindPreference = $derived(`parhiba.${profile.preferenceKey ?? language}.reviewKind.${page.data.user?.id}`);
  const reviewTypes = $derived([
    { value: '', label: 'All items' },
    { value: 'unresolved', label: 'Unresolved forms' },
    { value: 'stutter', label: 'Possible stutters' },
    { value: 'missing-definition', label: 'Missing definitions' },
    { value: 'ignored', label: 'Ignored in books' },
  ].filter(item => item.value !== 'stutter' || data.stutterReview));
  let rememberedBook = $state('');
  let rememberedKind = $state<string | null>(null);
  $effect(() => {
    try {
      rememberedBook = localStorage.getItem(bookPreference) ?? '';
      rememberedKind = localStorage.getItem(kindPreference);
    } catch {
      rememberedBook = '';
      rememberedKind = null;
    }
  });
  const scope = $derived.by(() => {
    const params = listUrl.searchParams;
    if (params.has('textId') || params.has('series') || params.has('media')) return params;
    // Older preferences contain just a book ID. Series selections need both filters.
    return rememberedBook.includes('=')
      ? new URLSearchParams(rememberedBook) : new URLSearchParams({ textId: rememberedBook });
  });
  const media = $derived(mediaTypes.find(type => type === scope.get('media') && data.titles.some(b => b.mediaType === type)));
  const groups = $derived(media ? data.series.filter(group => group.mediaType === media) : data.series);
  const titles = $derived(media ? data.titles.filter(b => b.mediaType === media) : data.titles);
  const series = $derived(groups.find(group => group.id === scope.get('series')));
  const episode = $derived(series?.parts.find(part => part.id === scope.get('episode')));
  // Old links and saved filters identify a chapter by its text ID.
  const selectedId = $derived(scope.get('textId'));
  const title = $derived(series
    ? titles.find(item => item.id === episode?.id)
    : titles.find(item => item.id === selectedId || item.chapters.some(c => c.id === selectedId)));
  const chapter = $derived(title?.chapters.find(c => c.id === selectedId));
  const book = $derived(chapter?.id ?? (series ? '' : title?.id ?? ''));

  const kind = $derived.by(() => {
    const requested = listUrl.searchParams.get('kind') ?? rememberedKind;
    return reviewTypes.find(type => type.value === requested)?.value ?? '';
  });

  function reviewFilters() {
    const params = new URLSearchParams();
    if (media) params.set('media', media);
    if (series) params.set('series', series.id);
    if (!series || chapter) params.set('textId', book);
    if (episode) params.set('episode', episode.id);
    return params;
  }

  function updateListUrl(id?: string, filters = reviewFilters(), reviewKind = kind) {
    const url = new URL(listUrl);
    if (tab === 'review') {
      url.searchParams.set('view', 'review');
      for (const key of ['media', 'series', 'episode', 'textId']) url.searchParams.delete(key);
      for (const [key, value] of filters) url.searchParams.set(key, value);
      url.searchParams.set('kind', reviewKind);
    } else url.searchParams.delete('view');
    if (reviewLinks) url.searchParams.set('relations', '1');
    else url.searchParams.delete('relations');
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    if (offset) url.searchParams.set('offset', String(offset));
    else url.searchParams.delete('offset');
    if (id) url.searchParams.set('id', id);
    else url.searchParams.delete('id');
    url.searchParams.delete('word');
    listUrl = url;
    replaceState(url, page.state);
  }

  afterNavigate(({ type, from }) => {
    if (!visible || (type !== 'link' && type !== 'popstate') || from?.url.searchParams.get('mode') === 'public') return;
    tab = data.initial || data.browse ? 'dictionary' : 'review';
    reviewLinks = page.url.searchParams.has('relations');
    query = data.query;
    offset = data.offset;
    if (data.initial && data.initial.draft.id !== word.draft.id) {
      remember();
      display(data.initial, null);
      selectionSource = 'editor';
    }
  });

  function selectFilter(param: 'textId' | 'series' | 'episode' | 'kind' | 'media', selected: string) {
    const filters = reviewFilters();
    if (param === 'media' || param === 'series') {
      filters.delete('episode');
      filters.delete('series');
      filters.set('textId', '');
    }
    if ((param === 'series' && selected) || param === 'episode') filters.delete('textId');
    if (param !== 'kind') {
      if (selected || (param === 'textId' && !series)) filters.set(param, selected);
      else filters.delete(param);
    }
    offset = 0;
    updateListUrl(undefined, filters, param === 'kind' ? selected : kind);
    if (active) {
      remember();
      clearSelection();
    }
    if (param === 'kind') rememberedKind = selected;
    else rememberedBook = filters.toString();
    try {
      if (param === 'kind') localStorage.setItem(kindPreference, selected);
      else localStorage.setItem(bookPreference, rememberedBook);
    } catch {
      toastStore.pushToast({ kind: 'error', message: 'Your browser could not save this filter for next time.' });
    }
  }
  let rows = $state<Match[]>([]),
    queue = $state<ReviewItem[]>([]),
    total = $state(0),
    pending = $state(false);
  let active = $state<ReviewItem | null>(null),
    working = $state(false),
    generation = $state(0);
  let sampleBook = $state('');
  const sample = $derived(active?.samples.find((s) => s.book === sampleBook) ?? active?.samples[0]);
  function stutterQuestion({ before, match, after }: ReviewItem['samples'][number]['context']) {
    return 'Does the marked ' + data.language.displayName + ' expression represent a speaker stuttering? Consider ordinary repetition and compounds too. ' +
      'Answer in English with “Stutter”, “Keep separate”, or “Uncertain”. Give a brief reason and, if it is a stutter, identify the intended word.\n\n' +
      `${before}【${match}】${after}`.trim();
  }
  const reviewBook = $derived(data.books.find((b) => b.id === (sample?.book ?? book)));
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
    return () => { mounted = false; };
  });
  let reprocessing = $state(false);
  async function reprocessBook() {
    if (!reviewBook?.canReprocess || reprocessing) return;
    reprocessing = true;
    try {
      if (await reprocessWithToast(reviewBook, toastStore)) refresh++;
    } finally {
      reprocessing = false;
    }
  }
  let selection = 0;
  let openingManually = false;
  const drafts = new Map<string, Draft>();
  const key = () => word.draft.id ?? 'new:' + word.draft.lemma + ':' + word.draft.pos;
  function remember() {
    if (selectionSource === 'none') return;
    if (JSON.stringify(word.draft) !== JSON.stringify(draft))
      drafts.set(key(), $state.snapshot(draft));
    else drafts.delete(key());
  }
  function display(w: Word, row: ReviewItem | null, restore = true) {
    word = w;
    if (!row || row !== active) sampleBook = row?.samples[0]?.book ?? '';
    active = row;
    draft = structuredClone(
      drafts.get(key()) && restore ? drafts.get(key())! : $state.snapshot(w.draft),
    );
    generation++;
  }
  function clearSelection() {
    selection++;
    openingManually = false;
    selectionSource = 'none';
    display(blankWorkshopWord(), null, false);
  }
  async function open(
    id: string | null,
    { lemma = '', row = null, pos = 'NOUN', attach = '', fromList = false, signal }: {
      lemma?: string;
      row?: ReviewItem | null;
      pos?: string;
      attach?: string;
      fromList?: boolean;
      signal?: AbortSignal;
    } = {},
  ) {
    const ticket = ++selection;
    openingManually = !signal;
    try {
      const next = id ? await workshop<Word>('word', { id }, signal) : blankWorkshopWord(lemma, pos);
      if (ticket !== selection || signal?.aborted) return;
      remember();
      display(next, row);
      selectionSource = fromList ? 'list' : 'editor';
      if (attach && !draft.other.includes(attach)) draft.other = [...draft.other, attach];
    } catch (e) {
      if (ticket === selection && !signal?.aborted) toastStore.pushToast({ kind: 'error', message: (e as Error).message });
    } finally {
      if (ticket === selection) openingManually = false;
    }
  }
  export function selectedReviewScope() {
    if (chapter) return { textId: chapter.id, grouped: false, media };
    const textId = series?.id ?? (book || (media && titles[0]?.id) || '');
    return { textId, grouped: !!series, episode: episode?.id, media };
  }

  export function previewSelection() {
    return { id: word.draft.id, query: tab === 'dictionary' ? query : '' };
  }

  export async function showEntry(id: string, search: string) {
    tab = 'dictionary';
    query = search;
    offset = 0;
    if (word.draft.id !== id) await open(id);
  }

  function openResult(result: Match | ReviewItem, signal?: AbortSignal) {
    const row = 'word' in result ? result : null;
    return open(result.id, { lemma: row?.word, row, fromList: true, signal });
  }
  function isSelected(result: Match | ReviewItem) {
    if ('word' in result) return active?.word === result.word && active.kind === result.kind
      && active.id === result.id && active.occurrence === result.occurrence;
    return !active && word.draft.id === result.id;
  }
  async function selectFirstIfNeeded(results: (Match | ReviewItem)[], signal: AbortSignal) {
    if (openingManually) return;
    const selected = results.slice(0, limit).find(isSelected);
    if (selected) {
      if ('samples' in selected) {
        active = selected;
        if (!selected.samples.some((item) => item.book === sampleBook)) {
          sampleBook = selected.samples[0]?.book ?? '';
        }
      }
      return;
    }
    if (selectionSource === 'editor') return;
    if (results[0]) await openResult(results[0], signal);
    else if (selectionSource === 'list') {
      remember();
      clearSelection();
    }
  }
  const merging = new SvelteSet<string>();
  async function merge(target: Match) {
    const { id, version, lemma, pos } = word.draft;
    if (!id || !target.id || merging.has(id)) return;
    const name = lemma + ' (' + pos + ')';
    const code = language;
    merging.add(id);
    try {
      const job = await workshop<{ id: string }>('merge', { id, target: target.id, version });
      toastStore.pushToast({ message: 'Merging ' + name + ' into ' + target.lemma + ' (' + target.pos + ')…' });
      for (let delay = 400; ; delay = Math.min(delay * 2, 4000)) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!mounted || language !== code) return;
        const status = await workshop<{ finished: boolean; failure: string | null }>('mergeStatus', job);
        if (status.failure) throw new Error(status.failure);
        if (status.finished) break;
      }
      toastStore.pushToast({ kind: 'success', message: 'Merged ' + name + ' into ' + target.lemma + ' (' + target.pos + ').' });
      drafts.delete(id);
      // A curator can switch entries or start another edit while the merge runs.
      if (mounted && language === code && word.draft.id === id && !openingManually) {
        updateListUrl(target.id);
        await open(target.id, { row: active });
      }
      refresh++;
    } catch (cause) {
      toastStore.pushToast({ kind: 'error', message: name + '. ' + (cause as Error).message });
    } finally {
      merging.delete(id);
    }
  }
  function saved(w: Word) {
    drafts.delete(key());
    display(w, active, false);
    toastStore.pushToast({ kind: 'success', message: 'Dictionary entry saved.' });
    refresh++;
  }
  async function openFollowing(row: ReviewItem, removed: boolean) {
    const index = queue.findIndex(
      (r) => r.word === row.word && r.id === row.id && r.kind === row.kind && r.occurrence === row.occurrence,
    );
    const next = index >= 0 ? queue[index + 1] : null;
    if (next && index + 1 === limit && !removed) offset += limit;
    if (next) await openResult(next);
    else {
      remember();
      clearSelection();
    }
  }
  async function decideStutter(confirm: boolean) {
    if (!active || !sample || working) return;
    working = true;
    try {
      await workshop('stutter', { chapter: sample.chapterId, start: sample.start,
        surface: active.word, hash: sample.hash, confirm });
      await openFollowing(active, true);
      refresh++;
      toastStore.pushToast({ kind: 'success', message: confirm ? 'Stutter confirmed' : 'Kept as separate words' });
    } catch (e) {
      toastStore.pushToast({ kind: 'error', message: (e as Error).message });
    } finally {
      working = false;
    }
  }
  async function ignore() {
    if (!active || !sample) return;
    working = true;
    try {
      const row = active;
      const inChapter = !!reviewBook?.collectionId;
      await workshop('ignore', {
        book: sample.book,
        word: row.word,
        ignore: row.kind !== 'ignored',
      });
      await openFollowing(row, row.samples.length === 1);
      refresh++;
      toastStore.pushToast({ kind: 'success', message: row.kind === 'ignored' ? 'Restored to review'
        : inChapter ? 'Ignored in this chapter' : 'Ignored in this book' });
    } catch (e) {
      toastStore.pushToast({ kind: 'error', message: (e as Error).message });
    } finally {
      working = false;
    }
  }
  $effect(() => {
    if (!visible) return;
    const showReviews = reviewLinks;
    const view = tab,
      q = query,
      b = book,
      mediaType = media,
      collection = !series && !chapter && title?.chapters.length ? title.id : undefined,
      seriesId = chapter ? undefined : series?.id,
      episodeId = chapter ? undefined : episode?.id,
      k = kind,
      start = offset;
    // Track explicit refreshes alongside the search filters.
    void refresh;
    const ctrl = new AbortController();
    pending = true;
    const timer = setTimeout(async () => {
      try {
        if (view === 'dictionary') {
          const matches = await workshop<Match[]>(showReviews ? 'relationQueue' : 'search', { query: q, limit: limit + 1, offset: start }, ctrl.signal);
          if (ctrl.signal.aborted) return;
          rows = matches;
          if (!rows.length && start > 0) offset = Math.max(0, start - limit);
          else await selectFirstIfNeeded(matches, ctrl.signal);
        } else {
          const result = await workshop<{ rows: ReviewItem[]; total: number }>(
            'queue',
            { query: q, book: collection ? null : b || null, collection, media: mediaType, series: seriesId, episode: episodeId,
              kind: k, limit: limit + 1, offset: start },
            ctrl.signal,
          );
          if (ctrl.signal.aborted) return;
          queue = result.rows;
          total = result.total;
          if (!result.rows.length && start > 0) offset = Math.max(0, start - limit);
          else await selectFirstIfNeeded(result.rows, ctrl.signal);
        }
      } catch (e) {
        if (!ctrl.signal.aborted) toastStore.pushToast({ kind: 'error', message: (e as Error).message });
      } finally {
        if (!ctrl.signal.aborted) pending = false;
      }
    }, 120);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  });
</script>

{#if visible}
  {#if data.reports.length}<WorkshopReports {language}
      reports={data.reports}
      open={(id) => open(id)}
      changed={() => {
        refresh++;
      }}
    />{/if}
  <div class="panes">
    <aside>
      <nav aria-label="Workshop views">
        {#each ['dictionary', 'review'] as const as name}<Button
            aria-pressed={tab === name}
            onclick={() => {
              reviewLinks = false;
              tab = name;
              query = '';
              offset = 0;
              updateListUrl();
            }}
            >{name === 'dictionary' ? 'Dictionary' : 'Review'}{#if name === 'review' && total}
              <small>{total.toLocaleString()}</small>{/if}</Button
          >{/each}
      </nav>
      {#if tab === 'review'}
        <ReviewMediaFilter items={data.titles} value={media} onChange={type => selectFilter('media', type ?? '')} />
        {#if groups.length}
          <ReviewPicker label="Review series" choices={groups} value={series?.id ?? ''} placeholder="All series"
            clearLabel="Clear series" onChange={value => selectFilter('series', value)} />
        {/if}
        {#if series}
          <ReviewPicker label={'Review ' + seriesUnit(series.mediaType, 1)} choices={series.parts}
            value={episode?.id ?? ''} placeholder={'All ' + seriesUnit(series.mediaType, 2)}
            clearLabel={'Clear ' + seriesUnit(series.mediaType, 1)}
            onChange={value => selectFilter('episode', value)} />
        {:else}
          <ReviewPicker label="Review book" choices={titles} value={title?.id ?? ''} placeholder="All titles"
            clearLabel="Clear title" onChange={value => selectFilter('textId', value)} />
        {/if}
        {#if title?.chapters.length}
          <ReviewPicker label="Review chapter" choices={title.chapters} value={chapter?.id ?? ''} placeholder="All chapters"
            clearLabel="Clear chapter" onChange={value => selectFilter('textId', value || (series ? '' : title?.id ?? ''))} />
        {/if}
        <select
          aria-label="Review type"
          value={kind}
          onchange={(event) => selectFilter('kind', event.currentTarget.value)}
        >
          {#each reviewTypes as type}
            <option value={type.value}>{type.label}</option>
          {/each}
        </select>
      {/if}
      {#if tab === 'dictionary' && language === 'ru'}
        <Button variant="text" aria-pressed={reviewLinks} onclick={() => {
          reviewLinks = !reviewLinks;
          offset = 0;
          query = '';
          updateListUrl();
        }}>Review related words</Button>
      {/if}
      <input
        type="search"
        aria-label="Search words"
        placeholder={tab === 'dictionary' ? 'Search ' + data.language.displayName + ' or English' : 'Find a word'}
        value={query}
        oninput={(event) => {
          query = event.currentTarget.value;
          offset = 0;
          updateListUrl();
        }}
      />
      <div class="controls">
        <Button
          disabled={!mounted || working}
          onclick={() => open(null, { lemma: scriptLetters.test(query) ? query : '' })}
        >New entry</Button>
        <Button disabled={pending} onclick={() => refresh++}>{pending ? 'Refreshing…' : 'Refresh'}</Button>
        {#if tab === 'review' && reviewBook?.canReprocess}
          <Button disabled={!mounted || reprocessing} title={reviewBook.title} onclick={reprocessBook}>
            {reprocessing ? 'Reprocessing…' : reviewBook.collectionId ? 'Reprocess chapter' : 'Reprocess book'}
          </Button>
        {/if}
      </div>
      <div class="results" aria-busy={pending}>
        {#if tab === 'dictionary'}
          {#each rows.slice(0, limit) as row (row.id)}
            <div class="dictionary-result" class:marked={row.englishLoan}>
              <Button variant="text" class={isSelected(row) ? 'chosen' : ''} disabled={working || pending}
                onclick={() => { updateListUrl(row.id); void openResult(row); }}>
                <strong lang={language} dir="auto">{formatHeadwords(row.lemma, row.alternativeHeadwords)}</strong>
                <small>{row.pos} {grammarLabel(row)}</small><span>{numberedMeanings(row.meaning)}</span>
              </Button>
              {#if row.englishLoan}<div class="result-flag"><EnglishLoanFlag /></div>{/if}
            </div>
          {/each}
          {#if !rows.length && !pending}<p>No matching entries.</p>{/if}
        {:else}
          {#each queue.slice(0, limit) as row}<Button
              variant="text"
              class={isSelected(row) ? 'chosen' : ''}
              disabled={working || pending}
              onclick={() => openResult(row)}
              ><strong lang={language} dir="auto">{row.word}</strong>
              {#if row.pos}<small>{row.pos.toLowerCase()}</small>{/if}
              <small>{row.count}</small><span
                >{row.kind === 'missing-definition'
                  ? 'Missing definition'
                  : row.kind === 'ignored'
                    ? 'Ignored'
                    : row.kind === 'stutter' ? 'Possible stutter' : 'Unresolved'}</span
              ></Button
            >{/each}
          {#if !queue.length && !pending}<p>No items in this view.</p>{/if}
        {/if}
      </div>
      {#if (tab === 'review' ? total : rows.length) || offset}
        <Pagination {offset} {limit} total={tab === 'review' ? total : undefined}
          hasNext={rows.length > limit} disabled={pending || working} onPage={(next) => { offset = next; updateListUrl(); }} />
      {/if}
    </aside>
    {#if selectionSource !== 'none'}<article>
      {#if active && sample}<div class="context">
          <div class="context-heading">
            {#if active.samples.length > 1}
              <select aria-label="Example book" bind:value={sampleBook} title={reviewBook?.title}>
                {#each active.samples as example}
                  <option value={example.book}>
                    {data.books.find((b) => b.id === example.book)?.label} ({example.count})
                  </option>
                {/each}
              </select>
            {/if}
            <Button title={reviewBook?.title}
              href={readerChapterHref(sample.book, sample.chapter, { token: String(sample.token), sp: '0' })}>View in text</Button>
          </div>
          <p lang={language} dir="auto">{sample.context.before}<mark>{sample.context.match}</mark>{sample.context.after}</p>
          {#if active.kind === 'stutter'}
            <div class="stutter-actions">
              <Button disabled={working} onclick={() => decideStutter(true)}>Confirm stutter</Button>
              <Button disabled={working} onclick={() => decideStutter(false)}>Keep separate</Button>
              <Button href={'https://chatgpt.com/?q=' + encodeURIComponent(stutterQuestion(sample.context))}
                target="_blank" rel="noreferrer">Ask ChatGPT ↗</Button>
            </div>
          {/if}
        </div>{/if}
      {#snippet reviewActions()}
        {#if active && active.kind !== 'missing-definition'}
          <Button onclick={ignore}>
            {active.kind === 'ignored' ? 'Restore' : 'Ignore'} in this {reviewBook?.collectionId ? 'chapter' : 'book'}
          </Button>
        {/if}
      {/snippet}
      {#if active?.kind !== 'stutter'}{#key generation}
        <WorkshopEditor
          {language}
          bind:draft
          bind:working
          {word}
          context={sample?.context}
          observed={active?.word ?? data.observed}
          reviewActions={active && sample ? reviewActions : undefined}
          onsaved={saved}
          onmerge={merge}
          merging={!!word.draft.id && merging.has(word.draft.id)}
          onopen={(id, lemma, pos, attach) => open(id, { lemma, row: active, pos, attach })}
          ondeleted={() => {
            drafts.delete(key());
            clearSelection();
            refresh++;
            toastStore.pushToast({ kind: 'success', message: 'Dictionary entry deleted.' });
          }}
        />
      {/key}{/if}
    </article>{/if}
  </div>
{/if}

<style>
  nav,
  .controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.55rem;
  }
  .controls {
    flex-wrap: wrap;
  }
  input,
  select {
    font: inherit;
    color: inherit;
    border: 1px solid var(--rule);
    background: var(--paper);
    padding: 0.45rem 0.65rem;
    border-radius: 0.4rem;
  }
  nav :global(button) {
    flex: 1;
  }
  .context mark {
    background: var(--accent-soft);
    color: var(--ink);
    border-bottom: 2px solid var(--accent);
  }
  small {
    font-size: 0.75rem;
  }
  .context-heading, .stutter-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .context-heading {
    justify-content: flex-end;
    white-space: nowrap;
  }
  .context-heading select {
    flex: 1;
    min-width: 0;
    text-overflow: ellipsis;
  }
  .stutter-actions {
    flex-wrap: wrap;
  }
</style>
