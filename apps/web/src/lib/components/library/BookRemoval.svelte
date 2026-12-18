<script module lang="ts">
  export type RemovalTarget = {
    kind: 'copy' | 'text' | 'collection' | 'official';
    id: string;
    title: string;
  };

  const options = {
    copy: { path: 'texts', heading: 'Remove from library', confirm: 'Remove', success: 'Removed from your library.' },
    text: { path: 'texts', heading: 'Delete text', confirm: 'Delete', success: 'Text deleted.' },
    collection: { path: 'collections', heading: 'Delete chapter book', confirm: 'Delete', success: 'Chapter book deleted.' },
    official: { path: 'library/official', heading: 'Delete for everyone', confirm: 'Delete all copies', success: 'Deleted the Official original and all copies.' },
  };
</script>

<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import Button from '$lib/components/input/Button.svelte';
  import Modal from '$lib/components/overlay/Modal.svelte';
  import { portal } from '$lib/components/overlay/portal.js';
  import { getToastStore } from '$lib/components/toast/toast-store.js';

  let { target, onClose }: { target: RemovalTarget; onClose: () => void } = $props();
  const { pushToast } = getToastStore();
  const action = $derived(options[target.kind]);
  let busy = $state(false);
  let message = $state('');

  async function confirm() {
    if (busy) return;
    busy = true;
    message = '';
    try {
      const response = await fetch(`/api/v1/${action.path}/${target.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        message = error?.message || 'Could not remove this book.';
        return;
      }
      pushToast({ kind: 'success', message: action.success });
      onClose();
      await invalidateAll();
    } catch {
      message = 'Could not remove this book. Try again.';
    } finally {
      busy = false;
    }
  }
</script>

<div use:portal>
  <Modal open title={action.heading} width={420} onClose={() => { if (!busy) onClose(); }}>
    <p>
      {#if target.kind === 'copy'}
        Remove <strong>“{target.title}”</strong> from your library?
        This deletes only your personal copy and its reading progress. The Official original and other readers’ copies stay available.
      {:else if target.kind === 'official'}
        Delete <strong>“{target.title}”</strong> from the Official library and every reader’s library?
        This permanently deletes the original, all personal copies, and everyone’s reading progress.
      {:else}
        Delete <strong>“{target.title}”</strong>?
        This permanently deletes {target.kind === 'collection' ? 'every chapter' : 'the text'}, its audio, and reading progress.
      {/if}
    </p>
    {#if message}<p role="alert">{message}</p>{/if}
    {#snippet footer()}
      <Button disabled={busy} onclick={onClose}>Cancel</Button>
      <Button disabled={busy} onclick={confirm} variant="primary"
        style="background: var(--err, #b94545); border-color: transparent; color: white">
        {busy ? (target.kind === 'copy' ? 'Removing…' : 'Deleting…') : action.confirm}
      </Button>
    {/snippet}
  </Modal>
</div>

<style>
  p { margin: 0; line-height: 1.4; overflow-wrap: anywhere; }
  [role='alert'] { margin-top: .6rem; color: var(--err, #b94545); font-size: .85rem; }
</style>
