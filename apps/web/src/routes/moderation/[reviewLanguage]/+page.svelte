<script lang="ts">
  import { grammarLabel } from '$lib/dictionary/grammar';
  import { reprocessWithToast } from '$lib/text/reprocess';
  import { readerChapterHref } from '$lib/components/reader/url-anchor.js';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import FilterDropdown from '$lib/components/input/FilterDropdown.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import { reviewStatusLabels, reviewFilters, type ReviewFilter } from '$lib/dictionary/review-status';
  import { onDestroy, onMount } from 'svelte';
  import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
  import Button from '$lib/components/input/Button.svelte';
  import Pagination from '$lib/components/input/Pagination.svelte';
  import SubpageHeading from '$lib/components/shell/SubpageHeading.svelte';
  import ContextChoiceButton from '$lib/components/reader/ContextChoiceButton.svelte';
  import type { PageProps } from './$types';

  const toastStore = getToastStore();
  const { pushToast } = toastStore;

  let { data }: PageProps = $props();
  let busy = $state(false);
  let message = $state('');
  const language = $derived(data.language.code);
  const title = $derived(data.language.displayName + ' dictionary review');
  const book = $derived(data.books.find(b => b.id === data.result?.book.id));
  let reprocessing = $state(false);

  async function reprocess() {
    if (!book?.canReprocess || reprocessing || busy) return;
    reprocessing = true;
    try {
      if (await reprocessWithToast(book, toastStore)) await invalidateAll();
    } finally {
      reprocessing = false;
    }
  }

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
    window.addEventListener('hindi-context-choice-changed', refresh);
    return () => window.removeEventListener('hindi-context-choice-changed', refresh);
  });

  function link(status: ReviewFilter = data.status, textId = data.result?.book.id ?? '', offset = 0) {
    const params = new URLSearchParams({ textId, returnTo: data.destination.href });
    if (status !== 'attention' || language === 'ru') params.set('status', status);
    if (word) params.set('q', word);
    if (offset) params.set('offset', String(offset));
    return `?${params}`;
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
      let batch = nextChecks;
      if (all) {
        message = 'Finding eligible occurrences…';
        const params = new URLSearchParams({ status: data.status, q: data.query });
        const res = await fetch(`/api/v1/texts/${data.result.book.id}/hindi-review/ai-queue?${params}`);
        if (!res.ok) throw new Error((await res.json()).message ?? 'Could not load eligible occurrences');
        batch = await res.json();
      }
      if (!batch.length) {
        message = 'No eligible occurrences for these filters.';
        return;
      }
      for (const check of batch) {
        if (stopping) break;
        message = `Checking ${saved + skipped + 1} of ${batch.length}…`;
        const res = await fetch(`/api/v1/tokens/${check.id}/hindi-context/ai?version=${check.version}`, { method: 'POST' });
        // A word can disappear or acquire a saved choice while a longer batch runs.
        if (res.status === 204 || (all && (res.status === 404 || res.status === 409))) {
          skipped++;
          continue;
        }
        if (!res.ok) throw new Error((await res.json()).message ?? 'AI verification failed');
        saved++;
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
    <div class="filters">
      <div class="field book-field"><span>Book</span>
        <FilterDropdown label="Book" value={data.result.book.id} options={data.books.map(book => ({
          value: book.id, label: book.title + (book.visibility === 'official' ? ' (Official)' : ''),
          href: link(data.status, book.id),
        }))} />
      </div>
      <label class="field">Word
        <TextField type="search" lang={language} name="q" maxlength={200} value={word}
          oninput={event => queueSearch(event.currentTarget.value)}
          oncompositionstart={() => { composing = true; clearTimeout(timer); }}
          oncompositionend={event => { composing = false; queueSearch(event.currentTarget.value); }} />
      </label>
      <div class="field"><span>Review status</span>
        <FilterDropdown label="Review status" value={data.status} options={reviewFilters.map(status => ({
          value: status, label: reviewStatusLabels[status],
          detail: (data.result?.attentionCounts?.[status] ?? 0).toLocaleString(), href: link(status),
        }))} />
      </div>
    </div>

    <div class="summary">
      {#if book?.canReprocess}
        <Button disabled={reprocessing || busy} onclick={reprocess}>
          {reprocessing ? 'Reprocessing…' : 'Reprocess book'}
        </Button>
      {/if}
      {#if data.result.stale && !reprocessing}
        <span role="status">This book needs reprocessing.</span>
      {/if}
      {#if rows.length}
        <Button disabled={busy || reprocessing || !data.aiConfigured || nextChecks.length === 0} onclick={() => void runAi(false)}>
          AI check next {nextChecks.length}
        </Button>
        <Button disabled={busy || reprocessing || !data.aiConfigured || !data.result.hasAiAlternatives} onclick={() => void runAi(true)}>
          AI check all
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
    {#each rows as { token, chapterIdx, context, surface, status, key, sourceEnd, spanEntries, reason } (key)}
      {@const candidates = [token, ...token.candidates].filter(c => c.lemmaId && spanEntries.includes(c.lemmaId))}
      <article>
        <header>
          <h2 lang={language}>{surface}</h2>
          <span class="status">{status === 'none_fit' ? 'Uncertain (no fitting entry)'
            : status === 'unconfirmed' ? 'Uncertain (unconfirmed)' : reviewStatusLabels[status]}</span>
          <a href={readerChapterHref(data.result.book.id, chapterIdx, { token: String(token.idx), sp: '0' })}>Read context</a>
        </header>
        <p class="sentence" lang={language}>{context.before}<mark>{context.match}</mark>{context.after}</p>
        {#if reason}<p class="review-note"><strong>Saved review note</strong> {reason}</p>{/if}
        {#if status === 'unparsed' || candidates.length === 0}
          <Button href={`/dictionary/${language}?view=review&textId=${data.result.book.id}&word=${encodeURIComponent(surface)}`}>Find dictionary entry</Button>
        {:else}
        {#each candidates as candidate}
          {#if candidate.lemmaId}<div class="candidate">
            <div><strong lang={language}>{candidate.headword}</strong> <small>{candidate.pos} {grammarLabel(candidate)}</small>
              {#if candidate.glossDefault}<p>{candidate.glossDefault}</p>{/if}
            </div>
            <ContextChoiceButton {token} {sourceEnd} {spanEntries} lemmaId={candidate.lemmaId} label={`${candidate.headword} ${candidate.pos}`} selectedBy={candidate.selectedBy} />
          </div>{/if}
        {/each}
        {/if}
      </article>
    {/each}
    <Pagination offset={data.result.offset} limit={20} total={data.result.total} hrefFor={(offset) => link(data.status, data.result!.book.id, offset)} />
  {:else}<p>No {data.language.displayName} books are available for review.</p>{/if}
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
    display: grid; grid-template-columns: minmax(0, 12rem) repeat(2, minmax(0, 18rem));
    align-items: end; gap: .65rem 1rem; padding-block: 1rem; border-block: 1px solid var(--rule);
  }
  .field { display: grid; gap: .25rem; min-width: 0; color: var(--ink-2); font-size: .85rem; }
  .book-field { max-inline-size: 12rem; --filter-menu-width: max-content; }
  @media (max-width: 44rem) {
    .filters { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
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
