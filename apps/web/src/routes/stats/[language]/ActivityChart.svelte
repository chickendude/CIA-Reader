<script lang="ts">
  import Button from '$lib/components/input/Button.svelte';
  import { chartScale, formatAmount, type chartSeries, type Metric } from './activity';

  let { series, metric, label }: {
    series: ReturnType<typeof chartSeries>;
    metric: Metric;
    label: string;
  } = $props();

  const fillId = $props.id();
  const tooltipId = fillId + '-tooltip';
  const date = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  const shortDate = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const month = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short' });
  const monthYear = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', year: 'numeric' });
  const fullMonth = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const points = $derived(series.points);
  const monthly = $derived(series.monthly);
  const last = $derived(points.length - 1);
  const scale = $derived(chartScale(metric, points));
  const bars = $derived(metric !== 'known');
  // Monthly bars have the same width and spacing as the 90-day view.
  const monthsPerView = 90;
  const barWidth = $derived(monthly
    ? 76 / Math.max(monthsPerView, points.length)
    : Math.min(8, 76 / points.length));

  function x(i: number) {
    if (bars || monthly) return 100 * (i + 0.5) / points.length;
    return last ? 100 * i / last : 50;
  }
  const line = $derived(points.flatMap((point, i) =>
    point.amount === null ? [] : [`${x(i)},${scale.y(point.amount)}`]));
  const intervals = $derived(Math.min(6, last));
  const dates = $derived(Array.from({ length: intervals + 1 }, (_, i) =>
    intervals ? Math.round(i * last / intervals) : 0));

  let scroller: HTMLDivElement;
  let width = $state(0);
  const visible = $derived(monthly ? Math.min(points.length, monthsPerView) : points.length);
  const slot = $derived(width / visible || 1);
  const maxStart = $derived(points.length - visible);
  // The scroll origin is the right edge. Older months have negative scrollLeft.
  let scrollLeft = $state(0);
  const left = $derived(maxStart * slot + scrollLeft);
  const start = $derived(Math.max(0, Math.min(maxStart, Math.round(left / slot))));
  const end = $derived(start + visible - 1);
  // Keep labels aligned to the calendar and leave room for a four-digit year.
  const labelEvery = $derived([1, 2, 3, 6, 12].find(step => step * slot >= 36) ?? 24);
  let selected = $state<number | null>(null);
  const index = $derived(Math.min(last, selected ?? end));
  const inspecting = $derived(selected !== null);
  const current = $derived(points[index]!);
  const currentX = $derived(monthly ? (index + 0.5) * slot - left + 'px' : x(index) + '%');
  const currentY = $derived(current.amount === null ? 50 : scale.y(current.amount));
  const marker = $derived(current.amount === null && line.length === 1 ? last : index);
  const markerAmount = $derived(points[marker]!.amount);
  const currentDate = $derived((monthly ? fullMonth : date).format(new Date(current.to)));
  const currentValue = $derived(formatAmount(metric, current.amount));
  const knownChange = $derived(metric === 'known' && current.change
    ? formatAmount(metric, current.change, true) : '');

  function dismiss() {
    selected = null;
  }

  function scrollMonths(direction: number) {
    dismiss();
    scroller.scrollTo({
      left: (start + direction * 12 - maxStart) * slot,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  function select(index: number) {
    selected = index;
    if (index < start) scroller.scrollLeft = (index - maxStart) * slot;
    if (index > end) scroller.scrollLeft = (index - last) * slot;
    scrollLeft = scroller.scrollLeft;
  }

  // Inspect the chart content only, leaving the scrollbar to the browser.
  let slider: HTMLInputElement;
  function inspect(event: PointerEvent & { currentTarget: HTMLDivElement }) {
    if (monthly && event.pointerType === 'touch' && event.type === 'pointermove') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    selected = bars || monthly ? Math.min(last, Math.floor(position * points.length)) : Math.round(position * last);
  }
</script>

<svelte:window onkeydown={event => { if (event.key === 'Escape') dismiss(); }} />

<div class="chart" class:monthly>
  <div class="summary">
    <div aria-live="polite">
      <h2>{label}</h2>
      <strong>{formatAmount(metric, series.total)}</strong>
      {#if metric === 'known' && series.change !== 0}
        <span class="change" class:loss={series.change < 0}>{formatAmount(metric, series.change, true)}</span>
      {/if}
    </div>
    {#if maxStart > 0}
      <div class="navigation">
        <Button aria-label="Earlier months" disabled={start === 0} onclick={() => scrollMonths(-1)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.6" />
          </svg>
        </Button>
        <span>{monthYear.format(new Date(points[start]!.to))} – {monthYear.format(new Date(points[end]!.to))}</span>
        <Button aria-label="Later months" disabled={end === last} onclick={() => scrollMonths(1)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" />
          </svg>
        </Button>
      </div>
    {:else}
      <div class="reading">
        <span class="period">{currentDate}</span>
        <b>{currentValue}</b>
        {#if knownChange}<span>{knownChange}</span>{/if}
      </div>
    {/if}
  </div>
  <div class="graph">
    <div class="scale" aria-hidden="true">
      {#each scale.ticks as tick (tick)}
        <span>{formatAmount(metric, tick)}</span>
      {/each}
    </div>
    <div class="plot">
      <div class="scroll" bind:this={scroller} bind:clientWidth={width}
        onscroll={() => {
          scrollLeft = scroller.scrollLeft;
          if (index < start || index > end) dismiss();
        }}
      >
        <div class="track" style:width={100 * points.length / visible + '%'}
          role="presentation"
          onpointermove={inspect}
          onpointerdown={event => {
            if (event.pointerType !== 'touch' || !monthly) {
              event.preventDefault();
              slider.focus({ preventScroll: true });
            }
            inspect(event);
          }}
          onpointerleave={event => { if (event.pointerType !== 'touch') dismiss(); }}
          onpointercancel={dismiss}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {#each scale.ticks as tick (tick)}
              <line x1="0" x2="100" y1={scale.y(tick)} y2={scale.y(tick)} />
            {/each}
            {#if bars}
              {#each points as point, i (point.to)}
                {@const y = scale.y(point.amount ?? 0)}
                <rect x={x(i) - barWidth / 2} {y} width={barWidth} height={100 - y} class:selected={i === index && (!monthly || inspecting)} />
              {/each}
            {:else if line.length > 1}
              <defs>
                <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="var(--accent)" stop-opacity=".22" />
                  <stop offset="100%" stop-color="var(--accent)" stop-opacity=".02" />
                </linearGradient>
              </defs>
              <polygon points={`${x(points.length - line.length)},100 ${line.join(' ')} ${x(last)},100`} fill={`url(#${fillId})`} />
              <polyline points={line.join(' ')} />
            {/if}
            {#if !monthly}
              <line class="guide" x1={x(index)} x2={x(index)} y1="0" y2={bars ? currentY : 100} />
            {/if}
          </svg>
          {#if monthly}
            {#each points as point, i (point.to)}
              {@const year = Number(point.to.slice(0, 4))}
              {@const monthIndex = Number(point.to.slice(5, 7)) - 1}
              {@const center = (i + 0.5) * slot - left}
              <div class="month" class:january={monthIndex === 0} class:active={i === selected} aria-hidden="true">
                {#if !bars && point.amount !== null && slot >= 10 && i !== selected}
                  <i style:top={scale.y(point.amount) + '%'}></i>
                {/if}
                {#if (year * 12 + monthIndex) % labelEvery === 0 && center >= 16 && center <= width - 16}
                  <span>
                    {#if labelEvery < 12}{month.format(new Date(point.to))}{/if}
                    {#if monthIndex === 0 || i === 0}<b>{year}</b>{/if}
                  </span>
                {/if}
              </div>
            {/each}
          {:else}
            {#if !bars && markerAmount !== null}
              <i style:left={x(marker) + '%'} style:top={scale.y(markerAmount) + '%'}></i>
            {/if}
            {#each dates as i, tick (i)}
              <span class="date" class:middle={tick === Math.round(intervals / 2)}
                class:first={i === 0} class:last={i === last}
                style:--position={x(i) + '%'} aria-hidden="true">
                {shortDate.format(new Date(points[i]!.to))}
              </span>
            {/each}
          {/if}
        </div>
      </div>
      {#if inspecting}
        {#if monthly && !bars && current.amount !== null}
          <i style:left={currentX} style:top={currentY + '%'}></i>
        {/if}
        <div class="tip" class:below={currentY < 40} style:top={currentY + '%'} style:--x={currentX}>
          <div id={tooltipId} role="tooltip">
            <span class="period">{currentDate}</span>
            {#if current.amount === null}
              No data
            {:else}
              <b>{currentValue}</b>
              {#if metric === 'pages'}{current.amount === 1 ? 'page' : 'pages'}
              {:else if metric === 'words'}{current.amount === 1 ? 'word' : 'words'}
              {:else if knownChange}({knownChange}){/if}
            {/if}
          </div>
        </div>
      {/if}
      <input
        class="inspect" bind:this={slider}
        type="range" min="0" max={last} value={index}
        aria-label={label + (monthly ? ' by month' : ' by day')}
        aria-valuetext={`${currentDate}, ${current.amount === null ? 'No data' : currentValue} ${knownChange}`.trim()}
        aria-describedby={inspecting ? tooltipId : undefined}
        onfocus={() => selected = index}
        oninput={event => select(event.currentTarget.valueAsNumber)}
        onblur={dismiss}
      />
    </div>
  </div>
</div>

<style>
  .chart {
    border-radius: 14px;
    border: 1px solid var(--card-edge);
    background: var(--card);
    padding: clamp(0.9rem, 2.2vw, 1.5rem);
    margin-bottom: 1rem;
    box-shadow: var(--shadow-1);
  }
  .summary {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    align-items: flex-start;
  }
  h2, .reading .period {
    display: block;
    margin: 0 0 0.24rem;
    font: 500 0.88rem var(--font-sans);
    color: var(--ink-2);
  }
  strong { font-size: clamp(1.5rem, 3vw, 2rem); font-weight: 600; line-height: 1.15; }
  .change {
    border-radius: 5px;
    background: var(--green-soft);
    padding: 0.15rem 0.38rem;
    font-size: 0.82rem;
    vertical-align: 0.2rem;
  }
  .loss { background: var(--rose-soft); }
  .reading { text-align: right; font-size: 0.85rem; }
  .reading b { font-size: 1.12rem; font-weight: 600; }
  .monthly .summary { flex-wrap: wrap; align-items: center; }
  .navigation {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    color: var(--ink-2);
    font: 500 0.83rem var(--font-sans);
  }
  .navigation :global(button) { width: 2.25rem; padding: 0; }
  .navigation span { min-width: 10.5rem; text-align: center; }
  .graph {
    display: flex;
    gap: 0.75rem;
    --plot-height: clamp(10rem, 24cqw, 16rem);
    height: var(--plot-height);
    margin: 1.65rem 0.35rem 2rem 0;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .scale {
    display: flex;
    flex-direction: column-reverse;
    justify-content: space-between;
    align-items: flex-end;
    line-height: 0;
  }
  .plot { flex: 1; min-width: 0; position: relative; }
  .chart:not(.monthly) .plot { touch-action: pan-y; }
  .track { height: var(--plot-height); position: relative; cursor: crosshair; }
  .monthly .graph { margin-bottom: 4rem; }
  .monthly .scroll {
    /* Anchor the single track to the newest month, including before hydration. */
    display: flex;
    flex-direction: row-reverse;
    position: absolute;
    inset: -0.4rem 0 auto;
    padding: 0.4rem 0 3.2rem;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
  }
  :global([data-theme='dark']) .monthly .scroll { color-scheme: dark; }
  .monthly .track { flex: none; display: flex; }
  .month { flex: 1; position: relative; }
  .month.january { box-shadow: inset 1px 0 var(--rule); }
  .month.active { background: color-mix(in oklch, var(--accent) 10%, transparent); }
  .month span {
    position: absolute;
    top: calc(100% + 0.6rem);
    left: 50%;
    translate: -50%;
    text-align: center;
  }
  .month b { display: block; font-size: 0.7rem; color: var(--ink); font-weight: 600; }
  .month.active span { color: var(--ink); font-weight: 700; }
  .month i { left: 50%; width: 0.4rem; height: 0.4rem; border-width: 1px; }
  .track svg, .inspect {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  line, polyline { vector-effect: non-scaling-stroke; }
  line { stroke: var(--rule); }
  rect { fill: color-mix(in oklch, var(--accent) 72%, var(--card)); }
  rect.selected { fill: var(--accent); }
  polyline {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .guide { stroke: var(--ink-3); stroke-dasharray: 4 4; }
  i {
    position: absolute;
    pointer-events: none;
    transform: translate(-50%, -50%);
    width: 0.55rem;
    height: 0.55rem;
    border: 2px solid var(--card);
    background: var(--accent);
    border-radius: 50%;
  }
  .date {
    position: absolute;
    top: calc(100% + 0.8rem);
    left: clamp(1.6rem, var(--position), 100% - 1.6rem);
    translate: -50%;
    white-space: nowrap;
  }
  .tip {
    position: absolute;
    width: 100%;
    pointer-events: none;
    translate: 0 calc(-100% - 0.75rem);
  }
  .tip.below { translate: 0 0.75rem; }
  .tip [role='tooltip'] {
    --width: min(8rem, 100%);
    position: relative;
    width: var(--width);
    left: clamp(0%, var(--x) - var(--width) / 2, 100% - var(--width));
    box-sizing: border-box;
    padding: 0.42rem 0.5rem;
    border-radius: 7px;
    background: var(--ink);
    color: var(--paper);
    box-shadow: var(--shadow-2);
    text-align: center;
    line-height: 1.4;
    font-size: 0.82rem;
  }
  .monthly .tip [role='tooltip'] { --width: min(9rem, 100%); }
  .tip .period { display: block; font-size: 0.73rem; }
  .tip b { font-size: 0.95rem; }
  .tip::after {
    content: '';
    position: absolute;
    top: 100%;
    left: clamp(0.6rem, var(--x), 100% - 0.6rem);
    width: 0.5rem;
    height: 0.5rem;
    translate: -50% -50%;
    rotate: 45deg;
    background: var(--ink);
  }
  .tip.below::after { top: 0; }
  .inspect { margin: 0; opacity: 0; pointer-events: none; }
  .chart:has(.inspect:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
  @container (max-width: 46rem) {
    .date:not(.first, .middle, .last) { display: none; }
    .graph { gap: 0.45rem; font-size: 0.7rem; }
    h2, .reading .period { font-size: 0.8rem; }
  }
  @container (max-width: 30rem) {
    .navigation { width: 100%; justify-content: space-between; gap: 0.25rem; }
    .navigation span { min-width: 0; }
    .monthly .summary { gap: 0.85rem; }
  }
</style>
