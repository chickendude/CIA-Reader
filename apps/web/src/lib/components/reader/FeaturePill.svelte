<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';

  interface Props {
    short: string;
    long: string;
    featKey: string;
    class?: string;
  }

  let { short, long, featKey, class: extraClass = '' }: Props = $props();
</script>

<Tooltip
  class="feat-pill {extraClass}"
  data-feat-key={featKey}
  data-testid="feat-pill"
  label={long}
>
  <span class="feat-abbr">{short}</span>
</Tooltip>

<style>
  .feat-abbr {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.4rem;
    height: 1.1rem;
    padding: 0 0.4rem;
    background: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 4%,
      transparent
    );
    color: var(--ink-2, var(--color-fg));
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 999px;
    font-family: var(--font-mono-display, var(--font-mono, monospace));
    font-size: 0.65rem;
    line-height: 1;
    text-transform: lowercase;
    letter-spacing: 0.02em;
    font-weight: 500;
  }
</style>
