<script lang="ts">
  import UniqueWords from './UniqueWords.svelte';
  import type { StudyBand } from '$lib/library/study-deck';
  import type { BookWordStats } from '$lib/server/texts/book-stats';
  import CoverageBar from './CoverageBar.svelte';
  let { stats, bands, signedIn, detailed = false }: {
    stats: BookWordStats | null; signedIn: boolean; detailed?: boolean;
    bands?: StudyBand[];
  } = $props();
  const number = new Intl.NumberFormat('en');
</script>

<div class="vocabulary" class:detailed>
  {#if stats}
    {#if signedIn}
      <div class="coverage">
        <div>Coverage <strong>{stats.learningPct ?? 0}%</strong></div>
        <CoverageBar {stats} />
        <div>Unique words known <b>{stats.uniquePct == null ? 'N/A' : stats.uniquePct + '%'}</b></div>
      </div>
    {/if}
    <dl>
      <div><dt>Word count</dt><dd>{number.format(stats.words)}</dd></div>
      <div><dt>Unique words</dt><dd><UniqueWords resolved={stats.uniqueWords} {bands} /></dd></div>
      <div><dt>Unparsed words</dt><dd>{number.format(stats.unparsedWords)}</dd></div>
    </dl>
    {#if detailed && signedIn}
      <dl>
        <div><dt>Known words</dt><dd>{number.format(stats.knownHeadwords)}</dd></div>
        <div><dt>Learning words</dt><dd>{number.format(stats.learningHeadwords)}</dd></div>
        {#if stats.seenOnce != null}<div><dt>Seen once</dt><dd>{number.format(stats.seenOnce)}</dd></div>{/if}
      </dl>
    {/if}
  {:else}
    <span>Vocabulary unavailable</span>
  {/if}
</div>

<style>
  .vocabulary {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
    gap: 1rem 2.25rem;
    align-items: center;
    font-size: .84rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-2);
    min-width: 0;
  }
  dl { display: grid; gap: .4rem; margin: 0; }
  dl div, .coverage > div { display: flex; align-items: baseline; gap: .6rem; justify-content: space-between; }
  dd, b, strong { font-weight: 600; color: var(--ink); margin: 0; }
  strong { font-size: 1.05rem; }
  .detailed { font-size: .9rem; }
  .detailed strong { font-size: 1.4rem; }
  .coverage { min-width: 0; }
  .coverage > div:last-child { font-size: .8rem; color: var(--ink-3); }
</style>
