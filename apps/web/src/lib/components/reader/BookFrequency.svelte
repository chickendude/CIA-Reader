<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';

  let { count, preview = false }: { count: number; preview?: boolean } = $props();
  const label = $derived(`this word appears ${count} ${count === 1 ? 'time' : 'times'} in the book`);
</script>

<Tooltip
  {label}
  class={preview ? 'tip-count' : 'sp-freq-badge'}
  data-testid="book-frequency"
>
  <span class="sp-freq-count" class:preview aria-hidden="true">x{count}</span>
</Tooltip>

<style>
  .sp-freq-count {
    display: block;
    padding: 0.125rem 0.25rem;
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 0.625rem;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: color-mix(in srgb, var(--ink-3) 85%, var(--ink-2));
  }
  .preview {
    color: color-mix(in oklch, var(--paper) 70%, var(--ink));
    padding: 0;
  }
</style>
