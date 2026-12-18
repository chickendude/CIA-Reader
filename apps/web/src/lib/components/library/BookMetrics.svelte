<script lang="ts">
  import UniqueWords from './UniqueWords.svelte';
  import type { StudyBand } from '$lib/library/study-deck';
  import CoverageBar from './CoverageBar.svelte';
  import type { BookWordStats } from '$lib/server/texts/book-stats.js';

  let { stats, bands, signedIn, compact = false, showUniqueCoverage = false }: {
    stats?: BookWordStats | null;
    signedIn: boolean;
    compact?: boolean;
    showUniqueCoverage?: boolean;
    bands?: StudyBand[];
  } = $props();
  const number = new Intl.NumberFormat('en');
</script>

<dl class="metrics" class:compact>
  {#if signedIn}
    <div class="coverage">
      <dt>Coverage</dt>
      {#if stats?.learningPct != null}
        <dd><strong>{stats.learningPct}%</strong></dd>
        <dd class="scale"><CoverageBar {stats} /></dd>
      {:else}
        <dd>Unavailable</dd>
      {/if}
    </div>
  {/if}
  <div><dt>Word count</dt><dd>{stats ? number.format(stats.words) : 'Unavailable'}</dd></div>
  <div><dt>Unique words</dt><dd>{#if stats}<UniqueWords resolved={stats.uniqueWords} {bands} />{:else}Unavailable{/if}
    {#if signedIn && showUniqueCoverage && stats?.uniquePct != null}<small>{stats.uniquePct}% known</small>{/if}
  </dd></div>
  <div><dt>Unparsed words</dt><dd>{stats ? number.format(stats.unparsedWords) : 'Unavailable'}</dd></div>
</dl>

<style>
  .metrics { display: grid; gap: .4rem; margin: .75rem 0 0; font-size: .85rem; font-variant-numeric: tabular-nums; }
  .metrics > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; column-gap: .75rem; }
  dt, small { color: var(--ink-3); }
  dd { margin: 0; text-align: end; font-weight: 600; }
  small { display: block; font-weight: 400; font-size: .75rem; }
  .coverage { border-bottom: 1px solid var(--rule); padding-bottom: .55rem; margin-bottom: .15rem; }
  .scale { grid-column: 1 / -1; text-align: start; }
  .compact { margin: 0; gap: .25rem; font-size: .8125rem; }
  .compact > div { column-gap: .4rem; }
  .compact .coverage { padding-bottom: .25rem; }
</style>
