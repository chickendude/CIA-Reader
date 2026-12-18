<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  let { href, title }: { href: string; title: string } = $props();
</script>

<a class="details-link" {href} aria-label={`Details for ${title}`}>
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 3v18h18M8 16v-5m5 5V5m5 11V8" />
  </svg>
  <Tooltip label="Details" />
</a>

<style>
  a {
    display: grid;
    place-items: center;
    flex: none;
    width: 2.25rem;
    height: 2.5rem;
    border-radius: var(--radius-md, 7px);
    color: var(--ink-2);
    position: relative;
    z-index: 1;
  }
  a:hover, a:focus-visible { color: var(--ink); background: var(--accent-soft); }
  a:focus-visible { outline: 2px solid var(--accent); }
  @media (pointer: coarse) {
    a { width: var(--touch-target); height: var(--touch-target); }
  }
</style>
