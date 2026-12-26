<script lang="ts">
  import type { MediaType } from '$lib/library/media';
  let { type, compact = false }: { type: MediaType; compact?: boolean } = $props();
</script>

<div class={type} class:compact aria-hidden="true">
  <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
    {#if type === 'book'}
      <path d="M16 9Q10 5 3 7v18q7-2 13 2 6-4 13-2V7q-7-2-13 2v18M7 12q2-.5 5 .8M7 16q2-.5 5 .8M20 13q2-1 5-1M20 17q2-1 5-1" />
    {:else if type === 'nonfiction'}
      <path d="M26 23H9a3 3 0 0 0 0 6h17V4H9a3 3 0 0 0-3 3v19M15 4v12l3.5-3 3.5 3V4M10 26h16" />
    {:else if type === 'podcast'}
      <rect x="11" y="3" width="10" height="17" rx="5" />
      <path d="M7 14a9 9 0 0 0 18 0M16 23v6m-5 0h10M11 10h3m-3 4h3m4-4h3m-3 4h3" />
    {:else}
      <rect x="3" y="6" width="26" height="18" rx="3" />
      <path d="m13 11 7 4-7 4zM11 28h10" />
    {/if}
  </svg>
</div>

<style>
  div {
    --tone: #bd7861;
    display: grid;
    place-items: center;
    width: 2rem;
    aspect-ratio: 1;
    color: color-mix(in srgb, var(--tone) 70%, var(--ink));
  }
  .book, .nonfiction { --tone: #589782; }
  .podcast { --tone: var(--accent); }
  .show { --tone: #9481d7; }
  svg { width: 100%; }
  .compact { width: 1.4rem; }
</style>
