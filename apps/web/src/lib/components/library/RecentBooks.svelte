<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import type { Snippet } from 'svelte';
  import Button from '$lib/components/input/Button.svelte';

  let { count, children }: { count: number; children: Snippet } = $props();
  let row = $state<HTMLDivElement>();
  let width = $state(0);
  let left = $state(0);
  const gap = 12;
  const columns = $derived(Math.max(1, Math.floor((width + gap) / (200 + gap))));
  const step = $derived((width + gap) / columns);

  function move(direction: number) {
    row?.scrollBy({ left: direction * step * columns });
  }
</script>

<section aria-label="Recent books">
  <header>
    <h2>Recent books</h2>
    {#if count}
      {#if width && count > columns}
        <Button aria-label="Previous recent books" disabled={left < 1} onclick={() => move(-1)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.6" />
          </svg>
          <Tooltip label="Previous recent books" />
        </Button>
        <Button aria-label="Next recent books" disabled={left >= step * (count - columns) - 1} onclick={() => move(1)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" />
          </svg>
          <Tooltip label="Next recent books" />
        </Button>
      {/if}
      <Button href="/library/all" aria-label="View all books">View all<span>books</span></Button>
    {:else}
      <Button href="/upload">Upload files or text</Button>
    {/if}
  </header>
  {#if count}
    <div class="row" bind:this={row} bind:clientWidth={width}
      style:--columns={columns} style:--gap={gap + 'px'}
      onscroll={(event) => { left = event.currentTarget.scrollLeft; }}>
      {@render children()}
    </div>
  {/if}
</section>

<style>
  section { margin-bottom: var(--space-4); }
  header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  h2 { margin: 0 auto 0 0; font-size: 1.05rem; }
  header :global(button) { padding: 0; width: 2.25rem; }
  .row {
    display: grid;
    grid-auto-flow: column;
    gap: var(--gap);
    grid-auto-columns: calc((100% + var(--gap)) / var(--columns) - var(--gap));
    padding-block: var(--space-3);
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scrollbar-width: thin;
  }
  .row > :global(*) { scroll-snap-align: start; }
  @media (prefers-reduced-motion: no-preference) {
    .row { scroll-behavior: smooth; }
  }
  @media (width < 415px) {
    header :global(a) { padding-inline: .4rem; font-size: .78rem; }
    header { gap: .3rem; }
    header span { display: none; }
    h2 { font-size: .95rem; }
  }
</style>
