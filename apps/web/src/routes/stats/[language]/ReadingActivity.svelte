<script lang="ts">
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import '$lib/styles/entry-table.css';
  import ActivityChart from './ActivityChart.svelte';
  import { chartSeries, formatAmount, metrics, periodSummary, ranges, type ChartView } from './activity';
  import type { PageData } from './$types';

  let { days, today, known, viewKey, view }: {
    days: PageData['activity'];
    today: string;
    known: number;
    viewKey: string;
    view: ChartView;
  } = $props();

  let metric = $derived(view.metric);
  let range = $derived(view.range);
  const label = $derived(metrics.find(m => m.value === metric)!.label);
  const series = $derived(chartSeries(days, today, known, { metric, range }));
  const summary = $derived(periodSummary(days, today));

  function select(next: ChartView) {
    ({ metric, range } = next);
    try {
      // The server reads this preference so a reload opens on the same chart.
      document.cookie = `${viewKey}=${metric}.${range}; Path=/stats; Max-Age=31536000; SameSite=Lax`;
    } catch {
      // The controls still work for this visit when cookies are blocked.
    }
  }
</script>

{#snippet amount(unit: 'pages' | 'words' | 'time', value: { total: number; average: number })}
  <td>
    {formatAmount(unit, value.total)}
    <span class="average">({formatAmount(unit, value.average)}/day)</span>
  </td>
{/snippet}

<section aria-label="Reading activity">
  <div class="controls">
    <SegmentedControl label="Metric" options={metrics} value={metric} onChange={m => select({ metric: m, range })} />
    <SegmentedControl label="Date range" options={ranges} value={range} onChange={r => select({ metric, range: r })} />
  </div>

  {#key range}
    <ActivityChart {series} {metric} {label} />
  {/key}

  <div class="entry-table-wrap">
    <table class="entry-table" aria-label="Activity by period">
      <thead>
        <tr>
          <th scope="col">Time period</th>
          <th scope="col">Pages</th>
          <th scope="col">New words</th>
          <th scope="col">Time</th>
        </tr>
      </thead>
      <tbody>
        {#each summary as row (row.label)}
          <tr>
            <th scope="row">{row.label}{#if row.detail}<span>{row.detail}</span>{/if}</th>
            {@render amount('pages', row.pages)}
            {@render amount('words', row.newWords)}
            {@render amount('time', row.time)}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<style>
  section {
    margin: 1.25rem 0 2rem;
    font-variant-numeric: tabular-nums;
    container-type: inline-size;
  }
  .controls {
    display: flex;
    justify-content: space-between;
    gap: 0.65rem;
    margin-bottom: 0.85rem;
  }
  .controls :global(.segments span) {
    white-space: nowrap;
    padding: 0.5rem 0.7rem;
  }
  .entry-table thead th {
    background: var(--paper-3);
    color: var(--ink-2);
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: normal;
    text-transform: none;
  }
  .entry-table th:not(:first-child), td { text-align: right; }
  .entry-table tbody { overflow-wrap: normal; }
  .entry-table tbody :is(th, td) {
    padding: 0.62rem 0.85rem;
    vertical-align: middle;
    border-bottom: 1px solid var(--rule-2);
  }
  tbody th { text-align: left; font-weight: 500; }
  tbody span { color: var(--ink-2); font-size: 0.8rem; font-weight: 400; }
  tbody th span { margin-left: 0.6rem; }
  .average { white-space: nowrap; font-size: 0.78rem; margin-left: 0.18rem; }
  tbody tr:nth-child(even) { background: var(--paper); }
  tbody tr:last-child > * { font-weight: 650; border-bottom: none; }
  @container (max-width: 51rem) {
    .controls { flex-direction: column; }
  }
  @container (max-width: 44rem) {
    tbody span { display: block; }
    tbody th span, .average { margin-left: 0; }
  }
  @container (max-width: 30rem) {
    .controls :global(.segments span) {
      white-space: normal;
      padding: 0.45rem 0.12rem;
      font-size: 0.75rem;
      align-content: center;
    }
    .controls :global(.segments:first-child span) { word-spacing: 5rem; }
    .entry-table { font-size: 0.8rem; }
    .entry-table thead th { font-size: 0.72rem; }
    .entry-table thead th, .entry-table tbody :is(th, td) { padding: 0.6rem clamp(0.18rem, 5cqw - 0.75rem, 0.4rem); }
    tbody th { width: 28%; }
    tbody span { font-size: 0.72rem; }
    .average { font-size: 0.68rem; }
  }
  @media (width < 960px) {
    section { margin-top: 0; }
  }
</style>
