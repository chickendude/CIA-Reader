<script lang="ts">
  import { grammarLabel } from '$lib/dictionary/grammar';
  import { reprocessWithToast } from '$lib/text/reprocess';
  import { readerChapterHref } from '$lib/components/reader/url-anchor.js';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import { page } from '$app/state';
  import { mediaTypes, seriesUnit, type MediaType } from '$lib/library/media';
  import ReviewPicker from '$lib/components/dictionary/ReviewPicker.svelte';
  import ReviewMediaFilter from '$lib/components/dictionary/ReviewMediaFilter.svelte';
  import FilterDropdown from '$lib/components/input/FilterDropdown.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import { reviewStatusLabels, reviewFilters, type ReviewFilter } from '$lib/dictionary/review-status';
  import { onDestroy, onMount } from 'svelte';
  import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
  import Button from '$lib/components/input/Button.svelte';
  import ReprocessSeries from '$lib/components/library/ReprocessSeries.svelte';
  import Pagination from '$lib/components/input/Pagination.svelte';
  import SubpageHeading from '$lib/components/shell/SubpageHeading.svelte';
  import ContextChoiceButton from '$lib/components/reader/ContextChoiceButton.svelte';
  import WordMergeButtons from '$lib/components/reader/WordMergeButtons.svelte';
  import type { PageProps } from './$types';

  const toastStore = getToastStore();
  const { pushToast } = toastStore;

  let { data }: PageProps = $props();
  let busy = $state(false);
  let message = $state('');
  const language = $derived(data.language.code);
  const title = $derived(data.language.displayName + ' dictionary review');
  const books = $derived(new Map(data.books.map(b => [b.id, b])));
  const anchor = $derived(data.result?.book.id ?? '');
  const book = $derived(data.grouped ? undefined : books.get(anchor));
  const selectedTitle = $derived(data.grouped ? undefined : data.titles.find(t => t.id === (book?.collectionId ?? anchor)));
  const series = $derived(data.series.find(s => s.id === (selectedTitle?.chapters[0]?.id ?? anchor)));
  const selection = $derived(data.selection);
  const episodeId = $derived(selection?.episodeId ?? null);
  const unit = $derived(series ? seriesUnit(series.mediaType, 1) : 'episode');
  const partLabel = $derived(unit[0]!.toUpperCase() + unit.slice(1));
  const partByText = $derived(new Map(selection?.parts.flatMap(part => part.textIds.map(id => [id, part.id] as const))));
  const scope = $derived(data.grouped ? 'Series' : 'Title');
  const sources = $derived(data.grouped ? data.series : data.titles);
  const media = $derived(mediaTypes.find(type => type === page.url.searchParams.get('media')
    && type === (data.grouped ? series : selectedTitle)?.mediaType));
  const choices = $derived(sources.filter(item => !media || item.mediaType === media).map(item => ({
    ...item, label: 'count' in item
      ? item.title + ' (' + item.count + ' ' + seriesUnit(item.mediaType, item.count) + ')' : item.label,
  })));

  let processingBook = $state(false);
  const processingSeries = $derived(!!selection?.reprocess?.remaining);
  const reprocessing = $derived(processingBook || processingSeries);
  $effect(() => {
    if (!selection?.reprocess?.remaining) return;
    const timer = setTimeout(() => void invalidateAll(), 6000);
    return () => clearTimeout(timer);
  });

  async function reprocess() {
    if (!book?.canReprocess || reprocessing || busy) return;
    processingBook = true;
    try {
      if (await reprocessWithToast(book, toastStore)) await invalidateAll();
    } finally {
      processingBook = false;
    }
  }

  let streamed = $state.raw<Partial<Record<ReviewFilter, number>> | null>();
  $effect(() => {
    const pending = data.seriesCounts;
    streamed = undefined;
    let active = true;
    pending?.then(counts => { if (active) streamed = counts; });
    return () => { active = false; };
  });
  const counts = $derived(data.result?.attentionCounts ?? streamed);
  const total = $derived(counts ? counts[data.status] ?? 0 : data.result?.total);

  const rows = $derived(data.result?.occurrences ?? []);
  const nextChecks = $derived(data.result?.nextAiChecks ?? []);
  let stopping = $state(false);
  let draft = $state<string | null>(null);
  const word = $derived(draft ?? data.query);
  let timer: ReturnType<typeof setTimeout>;
  let composing = false;
  let searchVersion = 0;

  beforeNavigate(({ type }) => {
    if (busy) stopping = true;
    if (type === 'link' || type === 'popstate') {
      clearTimeout(timer);
      searchVersion++;
      draft = null;
    }
  });
  onDestroy(() => clearTimeout(timer));

  onMount(() => {
    const refresh = () => void invalidateAll();
    window.addEventListener('context-choice-changed', refresh);
    return () => window.removeEventListener('context-choice-changed', refresh);
  });

  function link({
    status = data.status, textId = anchor, offset = 0, grouped = data.grouped, episode = episodeId, type = media,
  }: { status?: ReviewFilter; textId?: string; offset?: number; grouped?: boolean; episode?: string | null; type?: MediaType | null } = {}) {
    const params = new URLSearchParams({ textId, returnTo: data.destination.href });
    if (grouped) params.set('view', 'series');
    if (grouped && episode) params.set('episode', episode);
    if (type) params.set('media', type);
    if (status !== 'attention' || language === 'ru') params.set('status', status);
    if (word) params.set('q', word);
    if (offset) params.set('offset', String(offset));
    return `?${params}`;
  }

  async function changeFilter(url: string) {
    clearTimeout(timer);
    const version = ++searchVersion;
    await goto(url, { keepFocus: true, noScroll: true });
    if (version === searchVersion) draft = null;
  }

  function changeView(grouped: boolean) {
    const first = data.series.find(item => !media || item.mediaType === media) ?? data.series[0];
    const textId = grouped ? (series ?? first)?.id
      : episodeId ?? anchor;
    return changeFilter(link({ textId, grouped, type: grouped && !series && first?.mediaType !== media ? null : media }));
  }

  function changeMedia(type?: MediaType) {
    const keep = !type || (data.grouped ? series : selectedTitle)?.mediaType === type;
    const textId = keep ? anchor : sources.find(item => item.mediaType === type)?.id;
    return changeFilter(link({ type: type ?? null, textId, episode: keep ? episodeId : null }));
  }

  function queueSearch(value: string) {
    draft = value;
    const version = ++searchVersion;
    clearTimeout(timer);
    if (composing) return;
    timer = setTimeout(async () => {
      await goto(link(), { replaceState: true, keepFocus: true, noScroll: true });
      if (version === searchVersion) draft = null;
    }, value ? 180 : 0);
  }

  async function runAi(all: boolean) {
    if (busy || reprocessing || !data.result) return;
    busy = true;
    stopping = false;
    let saved = 0;
    let skipped = 0;
    try {
      // Fetch one title at a time so a large series can start immediately
      // and Stop does not have to wait for every episode to be indexed.
      const ids = all && selection ? selection.textIds : [anchor];
      const params = new URLSearchParams({ status: data.status, q: data.query });
      for (const [index, id] of ids.entries()) {
        if (stopping) break;
        let batch = nextChecks;
        const progress = ids.length > 1 ? `Title ${index + 1} of ${ids.length}. ` : '';
        if (all) {
          message = progress + 'Finding eligible occurrences…';
          const res = await fetch(`/api/v1/texts/${id}/review/ai-queue?${params}`);
          if (!res.ok) throw new Error((await res.json()).message ?? 'Could not load eligible occurrences');
          batch = await res.json();
        }
        for (const [i, check] of batch.entries()) {
          if (stopping) break;
          message = progress + `Checking ${i + 1} of ${batch.length}…`;
          const res = await fetch(`/api/v1/tokens/${check.id}/context/ai?version=${check.version}`, { method: 'POST' });
          // A word can disappear or acquire a saved choice while a longer batch runs.
          if (res.status === 204 || (all && (res.status === 404 || res.status === 409))) {
            skipped++;
            continue;
          }
          if (!res.ok) throw new Error((await res.json()).message ?? 'AI verification failed');
          saved++;
        }
      }
      if (!stopping && !saved && !skipped) {
        message = 'No eligible occurrences for these filters.';
        return;
      }
      message = '';
      const summary = `${saved} AI ${saved === 1 ? 'check' : 'checks'} saved.`;
      pushToast({ kind: 'success', message: [stopping && 'Stopped.', summary, skipped && `${skipped} skipped.`].filter(Boolean).join(' ') });
    } catch (e) {
      message = `${saved} saved. ${(e as Error).message}`;
    } finally {
      try {
        if (saved || skipped) await invalidateAll();
      } finally {
        busy = false;
        stopping = false;
      }
    }
  }

</script>

<svelte:head><title>{title} | Parhiba</title></svelte:head>

{#snippet heading()}
  <SubpageHeading {title} href={data.destination.href} closeLabel={data.destination.label} />
{/snippet}

<PageLayout {heading}>
<div class="review-page">
  <div class="heading">
    {@render heading()}
  </div>

  {#if data.result}
    <ReviewMediaFilter items={sources} value={media} onChange={changeMedia} />
    <div class="filters" class:grouped={data.grouped}>
      {#if data.series.length}
        <SegmentedControl
          label="Review scope"
          value={data.grouped}
          options={[{ value: false, label: 'Titles' }, { value: true, label: 'Series' }]}
          onChange={changeView}
        />
      {/if}
      <div class="field book-field"><span>{scope}</span>
        <ReviewPicker label={scope} value={selectedTitle?.id ?? anchor} {choices}
          onChange={textId => changeFilter(link({ textId, episode: null }))} />
      </div>
      {#if selectedTitle?.chapters.length}
        <div class="field book-field"><span>Chapter</span>
          <ReviewPicker label="Chapter" value={book?.id ?? ''} placeholder="All chapters"
            clearLabel="Clear chapter" choices={selectedTitle.chapters}
            onChange={id => changeFilter(link({ textId: id || selectedTitle?.id }))} />
        </div>
      {:else if selection && series}
        <div class="field book-field"><span>{partLabel}</span>
          <ReviewPicker label={partLabel} value={episodeId ?? ''} placeholder={'All ' + seriesUnit(series.mediaType, 2)}
            clearLabel={'Clear ' + unit}
            choices={selection.parts.map(part => ({ ...part, mediaType: series!.mediaType }))}
            onChange={episode => changeFilter(link({ episode: episode || null }))} />
        </div>
      {/if}
      <label class="field">Word
        <TextField type="search" lang={language} name="q" maxlength={200} value={word}
          oninput={event => queueSearch(event.currentTarget.value)}
          oncompositionstart={() => { composing = true; clearTimeout(timer); }}
          oncompositionend={event => { composing = false; queueSearch(event.currentTarget.value); }} />
      </label>
      <div class="field"><span>Review status</span>
        <FilterDropdown label="Review status" value={data.status} options={reviewFilters.map(status => ({
          value: status, label: reviewStatusLabels[status],
          detail: counts ? (counts[status] ?? 0).toLocaleString()
            : status === data.status && total != null ? total.toLocaleString() : streamed === null ? undefined : '…',
          href: link({ status }),
        }))} />
      </div>
    </div>

    <div class="summary">
      {#if book?.canReprocess}
        <Button disabled={reprocessing || busy} onclick={reprocess}>
          {reprocessing ? 'Reprocessing…' : book.collectionId ? 'Reprocess chapter' : 'Reprocess book'}
        </Button>
      {:else if series && selection?.reprocess?.total}
        <ReprocessSeries title={selection.title} media={series.mediaType} count={episodeId ? 1 : series.count}
          progress={selection.reprocess} target={{ review: anchor, language, ...(episodeId && { episode: episodeId }) }} disabled={busy} />
      {/if}
      {#if data.result.stale && !reprocessing}
        <span role="status">{episodeId ? `This ${unit} needs reprocessing.`
          : data.grouped ? 'Some titles need reprocessing.' : 'This book needs reprocessing.'}</span>
      {/if}
      {#if rows.length}
        <Button disabled={busy || reprocessing || !data.aiConfigured || nextChecks.length === 0} onclick={() => void runAi(false)}>
          AI check next {nextChecks.length}
        </Button>
        <Button disabled={busy || reprocessing || !data.aiConfigured || !data.result.hasAiAlternatives} onclick={() => void runAi(true)}>
          {episodeId ? 'AI check ' + unit : data.grouped ? 'AI check full series' : 'AI check all'}
        </Button>
        {#if busy}
          <Button disabled={stopping} onclick={() => stopping = true}>{stopping ? 'Stopping…' : 'Stop'}</Button>
        {/if}
      {/if}
    </div>
    {#if !rows.length}<p class="count">No occurrences match this filter.</p>{/if}
    {#if rows.length}<p class="hint">{data.aiConfigured
      ? `AI checks send the passages and candidate definitions to ${data.aiModel}.`
      : 'Set OPENAI_API_KEY to enable AI checks.'}</p>{/if}
    {#if message}<p role="status">{message}</p>{/if}
    {#each rows as { token, textId, chapterIdx, context, heading, surface, status, key, sourceEnd, spanEntries, reason, canMergeNext } (key)}
      {@const candidates = [token, ...token.candidates].filter(c => c.lemmaId && spanEntries.includes(c.lemmaId))}
      <article>
        <header>
          <h2 lang={language}>{heading}</h2>
          <span class="status">{status === 'none_fit' ? 'Uncertain (no fitting entry)'
            : status === 'unconfirmed' ? 'Uncertain (unconfirmed)' : reviewStatusLabels[status]}</span>
          <a href={readerChapterHref(textId, chapterIdx, { token: String(token.idx), sp: '0' })}>Read context</a>
        </header>
        {#if selectedTitle?.chapters.length && !book}
          <a class="source" dir="auto" href={link({ textId })}>{books.get(textId)?.title}</a>
        {:else if data.grouped}
          <a class="source" dir="auto" href={episodeId ? link({ textId, grouped: false })
            : link({ episode: partByText.get(textId) })}>{books.get(textId)?.title}</a>
        {/if}
        <p class="sentence" lang={language}>{context.before}<mark>{context.match}</mark>{context.after}</p>
        {#if reason}<p class="review-note"><strong>Saved review note</strong> {reason}</p>{/if}
        {#if canMergeNext || token.mergeOptions?.length}
          <WordMergeButtons {language} chapterId={token.chapterId} first={canMergeNext ? token.idx : undefined}
            options={token.mergeOptions} disabled={busy || reprocessing} onSaved={invalidateAll} />
        {/if}
        {#if status === 'unparsed' || candidates.length === 0}
          <Button href={`/dictionary/${language}?view=review&textId=${textId}&word=${encodeURIComponent(surface)}`}>Find dictionary entry</Button>
        {:else}
        {#each candidates as candidate}
          {#if candidate.lemmaId}<div class="candidate">
            <div><strong lang={language}>{candidate.headword}</strong> <small>{candidate.pos} {grammarLabel(candidate)}</small>
              {#if candidate.glossDefault}<p>{candidate.glossDefault}</p>{/if}
            </div>
            {#if token.confirmedMerge}
              {#if token.canVerifyContext}
                <WordMergeButtons {language} chapterId={token.chapterId} confirmed={token.confirmedMerge} disabled={busy || reprocessing} onSaved={invalidateAll} />
              {/if}
            {:else}
              <ContextChoiceButton {token} {sourceEnd} {spanEntries} lemmaId={candidate.lemmaId} label={`${candidate.headword} ${candidate.pos}`} selectedBy={candidate.selectedBy} />
            {/if}
          </div>{/if}
        {/each}
        {/if}
      </article>
    {/each}
    <Pagination offset={data.result.offset} limit={20} {total} hasNext={data.result.hasNext} hrefFor={(offset) => link({ offset })} />
  {:else}<p>No {data.language.displayName} {data.grouped ? 'series' : 'titles'} are available for review.</p>{/if}
</div>
</PageLayout>

<style>
  .review-page { max-width: 64rem; }
  .heading, .summary, header, .candidate {
    display: flex; align-items: center; flex-wrap: wrap; gap: .65rem 1rem;
  }
  .heading, .candidate { justify-content: space-between; }
  .heading { margin-bottom: 1rem; }
  .heading :global(header) { margin-bottom: 0; }
  .filters {
    container-type: inline-size;
    display: flex; flex-wrap: wrap;
    align-items: end; gap: .65rem 1rem; padding-block: 1rem; border-block: 1px solid var(--rule);
  }
  .filters :global(.segments span) { display: grid; min-height: 2.125rem; box-sizing: border-box; place-items: center; }
  .field { flex: 1 1 11rem; display: grid; gap: .25rem; min-width: 0; color: var(--ink-2); font-size: .85rem; }
  .book-field { flex: 2 1 17rem; }
  .review-page :global([aria-label="Media type"]) { margin-block-end: .75rem; }
  @media (min-width: 44.01rem) {
    .filters.grouped { display: grid; grid-template-columns: auto repeat(2, minmax(0, 1fr)); }
    .grouped label { grid-column: 2; }
  }
  .source { display: inline-block; margin-top: .35rem; color: var(--ink-2); font-size: .85rem; overflow-wrap: anywhere; }
  @media (max-width: 44rem) {
    .book-field { flex-basis: 100%; }
  }
  .count { margin: 0; color: var(--ink-2); font-size: .9rem; }
  .summary { margin: 1rem 0; }
  .hint, .status, small { font-size: .8rem; color: var(--ink-3); }
  .hint { margin: -.35rem 0 1rem; }
  article {
    margin: .85rem 0; padding: clamp(.85rem, 2vw, 1.35rem);
    border: 1px solid var(--card-edge); border-radius: 12px; background: var(--card);
  }
  h2 { margin: 0; font: 600 1.35rem/1.4 var(--font-serif); }
  header a { margin-inline-start: auto; font-size: .85rem; }
  .sentence { margin: .65rem 0; line-height: 1.75; font-size: 1.1rem; overflow-wrap: anywhere; }
  mark { background: var(--accent-soft); color: var(--ink); border-bottom: 2px solid var(--accent); }
  .candidate { padding: .6rem 0; border-top: 1px solid var(--rule); }
  .candidate > div { flex: 1 1 12rem; overflow-wrap: anywhere; }
  .candidate p { margin: .2rem 0 0; font-size: .9rem; color: var(--ink-2); }
</style>
