<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { invalidateAll } from '$app/navigation';
  import { isSupportedLanguage } from '@ciareader/shared-types';
  import type { Media } from '$lib/library/media.js';
  import MediaEditor from './MediaEditor.svelte';
  import BookRemoval, { type RemovalTarget } from './BookRemoval.svelte';
  import { portal } from '$lib/components/overlay/portal.js';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import { reprocessWithToast } from '$lib/text/reprocess.js';

  const toastStore = getToastStore();
  const { pushToast } = toastStore;

  let { id, title, titleLanguage, englishTitle, romanizedTitle, collection = false, canEdit = false, reparseSource, catalogAction, saved, deleteTarget, media }: {
    id: string;
    title: string;
    titleLanguage?: string;
    englishTitle?: string | null;
    romanizedTitle?: string | null;
    collection?: boolean;
    canEdit?: boolean;
    reparseSource?: string;
    catalogAction?: 'publish' | 'remove';
    saved?: boolean;
    deleteTarget?: RemovalTarget;
    media?: Partial<Media> & { language: string; visibility: string };
  } = $props();

  let pendingRemoval = $state<RemovalTarget>();
  let open = $state(false);
  let busy = $state(false);
  let container = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  let editing = $state(false);

  function close() {
    open = false;
    trigger?.focus();
  }

  $effect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !container?.contains(event.target)) open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  });

  async function reparse() {
    if (busy || !reparseSource) return;
    close();
    busy = true;
    try {
      if (collection) {
        const response = await fetch(`/api/v1/collections/${id}/reprocess`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ all: true }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => null);
          throw new Error(error?.message || 'Could not queue the chapters.');
        }
        const { dispatched } = await response.json();
        pushToast({ kind: 'success', message: `Queued ${dispatched} ${dispatched === 1 ? 'chapter' : 'chapters'} of “${title}” for parsing.` });
      } else if (!(await reprocessWithToast({ id, title, sourceType: reparseSource }, toastStore))) {
        return;
      }
      await invalidateAll();
    } catch (error) {
      pushToast({ kind: 'error', message: error instanceof Error ? error.message : 'Could not reparse the book.' });
    } finally {
      busy = false;
    }
  }

  async function updateCatalog() {
    if (busy || !catalogAction) return;
    const publishing = catalogAction === 'publish';
    close();
    busy = true;
    try {
      const path = collection ? `/api/v1/collections/${id}` : `/api/v1/texts/${id}/visibility`;
      const response = await fetch(path, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visibility: publishing ? 'official' : 'private' }),
      });
      if (!response.ok) throw new Error((await response.json()).message || 'Could not update the Official library.');
      await invalidateAll();
      pushToast({ kind: 'success', message: publishing ? `Published “${title}” to Official.` : `Removed “${title}” from Official.` });
    } catch (error) {
      pushToast({ kind: 'error', message: error instanceof Error ? error.message : 'Could not update the Official library.' });
    } finally {
      busy = false;
    }
  }
</script>

{#if canEdit || reparseSource || catalogAction || saved || deleteTarget}
  <div class="book-actions" class:open bind:this={container}>
    <button type="button" class="trigger" bind:this={trigger} aria-label={`Actions for ${title}`}
      aria-expanded={open} disabled={busy} onclick={() => open = !open}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
        <circle cx="10" cy="4" r="1.7" />
        <circle cx="10" cy="10" r="1.7" />
        <circle cx="10" cy="16" r="1.7" />
      </svg>
      {#if !open}<Tooltip label="Actions" />{/if}
    </button>
    {#if open}
      <div class="choices">
        {#if canEdit}
          <button type="button" onclick={() => { close(); editing = true; }}>Edit</button>
        {/if}
        {#if reparseSource}
          <button type="button" onclick={reparse}>Reparse book</button>
        {/if}
        {#if catalogAction}
          <button type="button" onclick={updateCatalog}>{catalogAction === 'publish' ? 'Publish to Official library' : 'Unpublish from Official'}</button>
        {/if}
        {#if saved}
          <button type="button" onclick={() => {
            close();
            pendingRemoval = { kind: 'save', id, title };
          }}>Remove from library</button>
        {/if}
        {#if deleteTarget}
          <button type="button" class="danger" onclick={() => { close(); pendingRemoval = deleteTarget; }}>Delete</button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if pendingRemoval}
  <BookRemoval target={pendingRemoval} onClose={() => pendingRemoval = undefined} />
{/if}

{#if editing}
  <div use:portal>
    <MediaEditor
      personal={media?.visibility !== 'official'}
      initial={{
        language: media && isSupportedLanguage(media.language) ? media.language : null,
        mediaType: media?.mediaType ?? 'book',
        seriesTitle: media?.seriesTitle ?? undefined,
        season: media?.season,
        edit: {
          id, title, author: media?.author, englishTitle, romanizedTitle, collection, seriesPosition: media?.seriesPosition,
          titleLanguage: titleLanguage && isSupportedLanguage(titleLanguage) ? titleLanguage : undefined,
        },
      }}
      onClose={() => editing = false}
    />
  </div>
{/if}

<style>
  .book-actions {
    position: absolute;
    top: .4rem;
    right: .4rem;
    z-index: 1;
    --menu-bg: var(--paper, var(--color-bg));
  }
  .book-actions.open { z-index: 3; }
  button { font: inherit; color: var(--ink, var(--color-fg)); cursor: pointer; }
  .trigger {
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    padding: 0;
    border: 1px solid var(--card-edge, var(--color-border));
    border-radius: 50%;
    background: var(--menu-bg);
  }
  .choices {
    position: absolute;
    top: calc(100% + .2rem);
    right: 0;
    width: max-content;
    padding: .25rem;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: .5rem;
    background: var(--menu-bg);
    box-shadow: var(--shadow-2, 0 4px 14px #0003);
  }
  .choices button {
    display: block;
    width: 100%;
    padding: .6rem .8rem;
    text-align: start;
    background: var(--menu-bg);
    border: 0;
    border-radius: .3rem;
    font-size: .85rem;
  }
  .choices button:hover, .choices button:focus-visible {
    background: color-mix(in srgb, var(--ink) 14%, var(--menu-bg));
  }
  .danger { color: var(--err, #b94545); }
</style>
