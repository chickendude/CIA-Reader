<script lang="ts">
  import Pagination from '$lib/components/input/Pagination.svelte';
  import '$lib/styles/entry-table.css';

  let { url, language }: { url: string; language: string } = $props();
  type Word = { word: string; pos: string; definition: string; frequency: number };
  type WordPage = { words: Word[]; offset: number; limit: number; total: number };
  let offset = $state(0);
  let result = $state<WordPage>();
  let problem = $state('');

  $effect(() => {
    const endpoint = url + '&offset=' + offset;
    const controller = new AbortController();
    const { signal } = controller;
    result = undefined;
    problem = '';
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(endpoint, { signal });
        if (!response.ok) throw new Error();
        const page = await response.json();
        if (!signal.aborted) result = page;
      } catch {
        if (!signal.aborted) problem = 'Could not load the deck preview.';
      }
    }, 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });
</script>

{#if problem}
  <p role="alert">{problem}</p>
{:else if result}
  <div class="entry-table-wrap">
    <table class="entry-table" aria-label="Anki deck words">
      <thead><tr><th>Word</th><th>Definition</th><th>Occurrences</th></tr></thead>
      <tbody>
        {#each result.words as entry}
          <tr>
            <td><strong lang={language}>{entry.word}</strong> <small>{entry.pos}</small></td>
            <td>{entry.definition}</td>
            <td>{entry.frequency.toLocaleString('en')}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if result.total > result.limit}
    <Pagination label="Deck words" offset={result.offset} limit={result.limit} total={result.total}
      onPage={(next) => (offset = next)} />
  {/if}
{:else}
  <p role="status">Loading words…</p>
{/if}

<style>
  p { font-size: .85rem; color: var(--ink-2); }
  .entry-table-wrap { margin-top: 1rem; max-height: 24rem; overflow: auto; }
  .entry-table th { position: sticky; top: 0; background: var(--paper-2); }
  .entry-table td:first-child { width: 30%; }
  .entry-table :is(th, td):last-child { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
  small { color: var(--ink-3); }
  @media (width < 600px) {
    .entry-table tbody td, .entry-table thead th { padding: .5rem .35rem; }
  }
</style>
