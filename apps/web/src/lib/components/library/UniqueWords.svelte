<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { studyDeckPlan, type StudyBand } from '$lib/library/study-deck';

  let { resolved, bands }: { resolved: number; bands?: StudyBand[] } = $props();
  const number = new Intl.NumberFormat('en');
  // The range describes the whole selection, regardless of the current deck filters.
  const possible = $derived(bands?.length ? studyDeckPlan(bands, {
    scope: 'all', target: 100, ignoreProper: false, ignoreLoans: false,
  }).count : resolved);
  const lower = $derived(number.format(resolved));
  const upper = $derived(number.format(possible));
</script>

{#if possible > resolved}
  <Tooltip label="There are some ambiguous forms">
    <span>{lower}–{upper}</span>
  </Tooltip>
{:else}
  {lower}
{/if}

<style>
  span {
    white-space: nowrap;
    text-decoration: underline dotted var(--ink-3);
    text-underline-offset: .2em;
  }
</style>
