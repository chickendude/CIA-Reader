<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { deckPreferenceKey, readDeckPreferences, validMinimum, validPercent, type DeckPreferences } from '$lib/library/deck-preferences';
  import DeckWords from './DeckWords.svelte';
  import Button from '$lib/components/input/Button.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import { studyDeckPlan, type StudyBand } from '$lib/library/study-deck.js';

  let { book, books, bands, userId, preferences, query, series = false, disabled = false }: {
    preferences?: DeckPreferences | null; query?: Record<string, string>; series?: boolean; disabled?: boolean;
    book: { id: string | null; language: string }; books: { id: string; title: string }[]; bands: StudyBand[]; userId?: string;
  } = $props();
  let showWords = $state(false);
  const scopes = [
    { value: 'target', label: 'Coverage' },
    { value: 'unknown', label: 'Occurrence' },
  ] as const;
  // Each title mounts a fresh form. Range changes should leave the current edits alone.
  const initial = untrack(() => preferences);
  let scope = $state<DeckPreferences['scope']>(initial?.scope ?? 'target');
  let minOccurrences = $state<number | undefined>(initial?.minOccurrences ?? 1);
  let target = $state<number | undefined>(initial?.target ?? 98);
  let includeStudied = $state(initial?.includeStudied ?? false);
  let ignoreProper = $state(initial?.ignoreProper ?? false);
  let ignoreLoans = $state(initial?.ignoreLoans ?? false);
  let preferredSourceId = $state(initial?.sourceId ?? '');
  // A book cannot be its own comparison source. Retain the preference for other exports.
  const sourceId = $derived(books.some(source => source.id === preferredSourceId) ? preferredSourceId : '');
  let knownCoverage = $state<number | undefined>(initial?.knownCoverage ?? 98);
  let mounted = $state(false);
  const preferenceKey = $derived(deckPreferenceKey(userId, book.language));
  let lastTarget = initial?.target ?? 98;
  let lastMinimum = initial?.minOccurrences ?? 1;
  let lastKnownCoverage = initial?.knownCoverage ?? 98;

  onMount(() => {
    mounted = true;
    if (initial) return;
    // Restore older browser-only preferences before showing the form.
    try {
      const saved = readDeckPreferences(localStorage.getItem(preferenceKey), book.language);
      if (!saved) return;
      ({ scope, target, minOccurrences, includeStudied, ignoreProper, ignoreLoans, sourceId: preferredSourceId, knownCoverage } = saved);
    } catch {
      // Browser storage can be disabled.
    }
  });

  $effect(() => {
    if (!mounted) return;
    // Clearing a field while typing should keep the last valid value for the next export.
    if (validPercent(target, 0.1)) lastTarget = target;
    if (validMinimum(minOccurrences)) lastMinimum = minOccurrences;
    if (validPercent(knownCoverage, 0)) lastKnownCoverage = knownCoverage;
    const saved = JSON.stringify({
      scope, target: lastTarget, minOccurrences: lastMinimum, includeStudied, ignoreProper,
      ignoreLoans, sourceId: preferredSourceId, knownCoverage: lastKnownCoverage,
    } satisfies DeckPreferences);
    try {
      // The Library can render the saved mode in the initial HTML on refresh.
      document.cookie = `${preferenceKey}=${encodeURIComponent(saved)}; Path=/library; Max-Age=31536000; SameSite=Lax`;
    } catch {
      // Keep local storage available as a fallback when cookies are blocked.
    }
    try {
      localStorage.setItem(preferenceKey, saved);
    } catch {
      // The current deck still works without browser storage.
    }
  });

  const useSource = $derived(!includeStudied && Boolean(sourceId));
  const sourceValid = $derived(validPercent(knownCoverage, 0));
  const endpoint = $derived(query ? '/api/v1/library' : '/api/v1/texts/' + book.id);
  const returnUrl = $derived(query ? '/library/details?' + new URLSearchParams(query) : '/library/' + book.id);
  const previewUrl = $derived(useSource && sourceValid
    ? endpoint + '/study-preview?' + new URLSearchParams({ ...query, knownBook: sourceId, knownCoverage: String(knownCoverage) }) : '');
  let preview = $state<{ url: string; bands?: StudyBand[]; error?: string } | null>(null);
  $effect(() => {
    const url = previewUrl;
    if (!url) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
        const result = await response.json();
        if (!controller.signal.aborted) preview = response.ok ? { url, bands: result } : { url, error: result.message || 'Could not load vocabulary.' };
      } catch {
        if (!controller.signal.aborted) preview = { url, error: 'Could not load vocabulary.' };
      }
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  });
  const sourcePreview = $derived(preview?.url === previewUrl ? preview : null);
  const ready = $derived(!useSource || (sourceValid && Boolean(sourcePreview?.bands)));
  const byCoverage = $derived(scope === 'target');
  const validOccurrences = $derived(byCoverage || validMinimum(minOccurrences));
  const validTarget = $derived(!byCoverage || validPercent(target, 0.1));
  const plan = $derived(studyDeckPlan(sourcePreview?.bands ?? bands, {
    scope, target: target ?? 98, minOccurrences: byCoverage ? undefined : minOccurrences,
    ignoreProper, ignoreLoans, includeStudied,
  }));
  const canExport = $derived(!disabled && ready && validTarget && validOccurrences && plan.count > 0);
  const filters = $derived.by(() => {
    const params: Record<string, string> = {};
    if (includeStudied) params.includeStudied = '1';
    if (ignoreProper) params.ignoreProper = '1';
    if (ignoreLoans) params.ignoreLoans = '1';
    return params;
  });
  const wordsUrl = $derived.by(() => {
    if (!showWords || !canExport || !series) return '';
    const params = new URLSearchParams({ ...query, ...filters, view: 'words', scope });
    if (byCoverage) params.set('target', String(target));
    else params.set('minOccurrences', String(minOccurrences));
    if (useSource) {
      params.set('knownBook', sourceId);
      params.set('knownCoverage', String(knownCoverage));
    }
    return endpoint + '/study-preview?' + params;
  });
</script>

<section aria-label="Anki deck">
  {#if !series}<h2>{query ? 'Study vocabulary' : 'Study this book’s vocabulary'}</h2>{/if}
  <form class:restoring={!initial && !mounted} method="GET" action={endpoint + '/anki'} data-sveltekit-reload>
    {#each Object.entries({ ...query, ...filters }) as [name, value]}
      <input type="hidden" {name} {value} />
    {/each}
    <div class="options">
      <div class="settings">
        <div class="scope">
          <span>Based on</span>
          <SegmentedControl label="Based on" name="scope" options={scopes} value={scope} onChange={(value) => scope = value} />
        </div>
        {#if byCoverage}
          <label>
            <span class="number">
              <input type="number" name="target" aria-label="Target coverage (%)" min="0.1" max="100" step="0.1"
                required bind:value={target} aria-invalid={!validTarget} />%
            </span>
          </label>
        {:else}
          <label>
            <span class="number">
              At least
              <input type="number" name="minOccurrences" aria-label="Minimum word occurrences" min="1" step="1"
                required bind:value={minOccurrences} aria-invalid={!validOccurrences} />
            </span>
          </label>
        {/if}
      </div>
      {#if !includeStudied && books.length}
        <div class="settings">
          <label class="source">Count another book as known
            <select name="knownBook" value={sourceId} onchange={(event) => preferredSourceId = event.currentTarget.value}>
              <option value="">None</option>
              {#each books as source (source.id)}
                <option value={source.id}>{source.title}</option>
              {/each}
            </select>
          </label>
          {#if sourceId}
            <label>Known coverage
              <span class="number">
                <input name="knownCoverage" type="number" aria-label="Known coverage of that book (%)" min="0" max="100"
                  step="0.1" required bind:value={knownCoverage} aria-invalid={!sourceValid} />%
              </span>
            </label>
          {/if}
        </div>
      {/if}
      <div class="filters">
        <Button aria-pressed={includeStudied} onclick={() => includeStudied = !includeStudied}>Include known and learning words</Button>
        <Button aria-pressed={ignoreProper} onclick={() => ignoreProper = !ignoreProper}>Ignore proper nouns</Button>
        {#if book.language === 'hi'}
          <Button aria-pressed={ignoreLoans} onclick={() => ignoreLoans = !ignoreLoans}>Ignore English loans</Button>
        {/if}
      </div>
    </div>
    {#if byCoverage}
      <p>{includeStudied ? 'The deck adds the most frequent words first.' : 'The deck adds the most frequent unseen words first.'}</p>
    {/if}
    <div class="result">
      <div class="summary" aria-live="polite" aria-busy={!ready && !sourcePreview?.error && sourceValid}>
        {#if !validOccurrences}
          Enter a whole number of 1 or more.
        {:else if !validTarget}
          Enter a target from 0.1% to 100% in steps of 0.1%.
        {:else if useSource && !sourceValid}
          Enter a known coverage from 0% to 100% in steps of 0.1%.
        {:else if sourcePreview?.error}
          {sourcePreview.error}
        {:else if ready}
          <strong>{plan.count.toLocaleString('en')} {plan.count === 1 ? 'card' : 'cards'}</strong>
        {/if}
      </div>
      {#if userId}
        <div class="buttons">
          {#if series}
            <Button disabled={!canExport} aria-expanded={!!wordsUrl}
              onclick={() => showWords = !showWords}>{wordsUrl ? 'Hide words' : 'View words'}</Button>
          {/if}
          <Button variant="primary" type="submit" disabled={!canExport}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
            </svg>
            Download Anki deck
          </Button>
        </div>
      {:else}
        <p><a href={`/login?next=${encodeURIComponent(returnUrl)}`}>Sign in</a> to use your saved vocabulary and download the deck.</p>
      {/if}
    </div>
  </form>
  {#if wordsUrl}
    {#key wordsUrl}<DeckWords url={wordsUrl} language={book.language} />{/key}
  {/if}
</section>

<style>
  section { container-type: inline-size; border-top: 1px solid var(--rule); padding: 1.5rem 0; }
  h2 { font-size: 1.1rem; margin: 0 0 1rem; }
  p { color: var(--ink-3); font-size: .82rem; line-height: 1.5; margin: 0; }
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: .8rem 1.25rem; }
  @media (scripting: enabled) { .restoring { visibility: hidden; } }
  form > p { grid-row: 2; grid-column: 1 / -1; }
  .options, .result { display: grid; min-width: 0; gap: .8rem; }
  .settings, .filters, .buttons { display: flex; flex-wrap: wrap; align-items: stretch; gap: .55rem; }
  .settings { align-items: end; gap: .75rem 1rem; }
  .scope, label { display: grid; gap: .4rem; min-width: 0; color: var(--ink-2); font-size: .81rem; }
  .scope :global(.segments span) { display: grid; place-items: center; padding: .52rem .65rem; white-space: nowrap; }
  .source { flex: 1 1 15rem; max-width: 22rem; }
  select, .number {
    box-sizing: border-box; min-width: 0; width: 100%; min-height: 2.25rem;
    color: var(--ink); background: var(--paper); border: 1px solid var(--rule); border-radius: 6px;
    padding: .4rem .65rem; font: inherit;
  }
  .number { display: flex; align-items: center; gap: .3rem; color: var(--ink-2); cursor: text; }
  input { width: 4.5rem; flex: 1; min-width: 0; padding: 0; border: none; outline: none;
    font: 600 .9rem var(--font-sans); background: transparent; color: var(--ink); font-variant-numeric: tabular-nums; }
  input[name="minOccurrences"] { text-align: end; }
  .number:focus-within, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .number:has([aria-invalid="true"]) { border-color: var(--err); }
  .filters :global(button), .buttons :global(button) { box-sizing: border-box; min-height: 2.25rem; }
  .filters :global(button) { font-size: .78rem; padding-inline: .65rem; color: var(--ink-2); }
  .filters :global(button[aria-pressed="true"]) { color: var(--ink); border-color: var(--accent); }
  .result { justify-items: end; max-width: 21rem; text-align: end; }
  .summary { color: var(--ink-2); font-size: .87rem; font-variant-numeric: tabular-nums; }
  .summary strong { color: var(--ink); font-size: 1.3rem; font-weight: 600; }
  @container (width < 54rem) {
    form { grid-template-columns: minmax(0, 1fr); gap: 1rem; }
    .result { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; max-width: none; text-align: start; }
  }
  @container (width < 35rem) {
    .settings { gap: .75rem .5rem; }
    .settings > * { flex-grow: 1; max-width: 100%; }
    .filters :global(button), .buttons :global(button) { min-height: var(--touch-target, 2.75rem); }
    label { font-size: .77rem; }
    .number { gap: .15rem; padding-inline: .4rem; }
    .buttons, .buttons :global(button) { flex-grow: 1; }
    .buttons :global(button) { padding-inline: .5rem; }
  }
</style>
