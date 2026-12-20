<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Button from '$lib/components/input/Button.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';

  let { action, title, personalHref, series = false }: {
    action: string;
    title: string;
    personalHref?: string | null;
    series?: boolean;
  } = $props();

  const { pushToast, dismissToast } = getToastStore();
  let adding = $state(false);
  let shortcut: HTMLDivElement | undefined;

  type Added = { textId: string } | { added: number };

  function confirmation(result?: Added) {
    if (!result || 'textId' in result) return 'Added to your library.';
    const { added } = result;
    return added ? `Added ${added} ${added === 1 ? 'title' : 'titles'} to your library.`
      : 'No new titles to add.';
  }

  const add: SubmitFunction<Added, { message: string }> = ({ formData, cancel }) => {
    if (adding) return cancel();
    adding = true;
    const pending = series && pushToast({
      message: `Adding ${title} to your library…`,
      duration: null,
      progress: { max: 1, label: 'Adding series' },
    });
    formData.set('stayInCatalog', 'true');
    return async ({ result, update }) => {
      if (pending) dismissToast(pending);
      try {
        if (result.type === 'redirect') {
          await update();
        } else if (result.type === 'success') {
          pushToast({ kind: 'success', message: confirmation(result.data) });
          const focused = shortcut?.contains(document.activeElement);
          await invalidateAll();
          if (focused && document.activeElement === document.body) {
            shortcut?.querySelector('a')?.focus({ preventScroll: true });
          }
        } else {
          const message = result.type === 'failure' ? result.data?.message : undefined;
          pushToast({ kind: 'error', message: message ?? 'Could not add to your library.' });
        }
      } finally {
        adding = false;
      }
    };
  };
</script>

{#snippet icon()}
  <svg class:added={!!personalHref} width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 19V5a2 2 0 0 1 2-2h13v14H6a2 2 0 0 0 0 4h13v-4" />
    <path d={personalHref ? 'm8 10 2.5 2.5 5-5' : 'M8.5 10h6m-3-3v6'} />
  </svg>
  <Tooltip label={personalHref ? 'Open in my library' : 'Add to my library'} />
{/snippet}

<div class="shortcut" bind:this={shortcut}>
  {#if personalHref}
    <Button variant="text" href={personalHref}
      aria-label={`Open ${title} in my library`}>{@render icon()}</Button>
  {:else}
    <form method="POST" {action} use:enhance={add}>
      <Button variant="text" type="submit" aria-disabled={adding} aria-busy={adding}
        aria-label={`Add ${title} to my library`}>{@render icon()}</Button>
    </form>
  {/if}
</div>

<style>
  .added { color: var(--accent); }
  .shortcut :global(:is(a, button)) {
    width: 2.25rem;
    height: 2.5rem;
    padding: 0;
  }
  .shortcut :global(:is(a, button):is(:hover, :focus-visible)) {
    color: var(--ink);
    background: var(--accent-soft);
  }
  @media (pointer: coarse) {
    .shortcut :global(:is(a, button)) { width: var(--touch-target); height: var(--touch-target); }
  }
</style>
