<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import Button from '$lib/components/input/Button.svelte';
  import Modal from '$lib/components/overlay/Modal.svelte';
  import { portal } from '$lib/components/overlay/portal';
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import { seriesUnit, type MediaType } from '$lib/library/media';

  let { title, media, count, target, progress, icon = false, disabled = false }: {
    title: string;
    media: MediaType;
    count: number;
    target: Record<string, string>;
    progress: { total: number; remaining: number };
    icon?: boolean;
    disabled?: boolean;
  } = $props();

  const { pushToast } = getToastStore();
  let open = $state(false);
  let submitting = $state(false);
  const running = $derived(progress.remaining > 0);
  const scope = $derived(target.episode ? seriesUnit(media, 1) : 'series');
  const label = $derived(running
    ? `Reprocessing ${progress.total - progress.remaining} of ${progress.total}`
    : 'Reprocess');

  async function submit() {
    if (submitting || running || disabled) return;
    submitting = true;
    try {
      const response = await fetch('/api/v1/series/reprocess', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(target),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.message || `Could not reprocess the ${scope}.`);
      }
      const { dispatched } = await response.json();
      pushToast({
        kind: dispatched ? 'success' : 'info',
        message: dispatched ? `Queued “${title}” for reprocessing.` : `“${title}” is already processing.`,
      });
      open = false;
      await invalidateAll();
    } catch (error) {
      pushToast({ kind: 'error', message: error instanceof Error ? error.message : `Could not reprocess the ${scope}.` });
    } finally {
      submitting = false;
    }
  }
</script>

<span class:icon>
  <Button variant={icon ? 'text' : 'secondary'} aria-label={icon ? `Reprocess series ${title}` : undefined}
    disabled={disabled || submitting || running} onclick={() => open = true}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 11a9 9 0 0 1 15.4-5.4L21 8m0-5v5h-5M21 13a9 9 0 0 1-15.4 5.4L3 16m0 5v-5h5" />
    </svg>
    {#if icon}<Tooltip label="Reprocess series" />{:else}{label}{/if}
  </Button>
</span>

<!-- Move the host before opening the dialog so the focus trap keeps keyboard focus. -->
<div use:portal>
  <Modal {open} title={'Reprocess ' + scope} onClose={() => open = false} width={440}>
    {#if target.episode}
      Reprocess “{title}”?
    {:else}
      Reprocess {count === 1 ? 'the' : 'all ' + count} {seriesUnit(media, count)} in “{title}”?
    {/if}
    {#snippet footer()}
      <Button onclick={() => open = false}>Cancel</Button>
      <Button variant="primary" disabled={submitting || running || disabled} onclick={submit}>
        {submitting ? 'Queuing…' : 'Reprocess'}
      </Button>
    {/snippet}
  </Modal>
</div>

<style>
  .icon :global(button) { width: 2.25rem; height: 2.5rem; padding: 0; }
  .icon :global(button:is(:hover, :focus-visible):enabled) {
    background: var(--accent-soft);
    color: var(--ink);
  }
  @media (pointer: coarse) {
    .icon :global(button) { width: var(--touch-target); height: var(--touch-target); }
  }
</style>
