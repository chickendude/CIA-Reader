<script lang="ts">
  import { confirmContext } from './context-choice';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import type { ServerToken } from './types.js';
  const { pushToast } = getToastStore();
  let {
    token,
    lemmaId,
    label,
    selectedBy,
    sourceEnd,
    spanEntries,
  }: {
    token: ServerToken; lemmaId: string; label: string; selectedBy?: 'ai' | 'human';
    sourceEnd: number; spanEntries: string[];
  } = $props();
  let saving = $state(false),
    error = $state('');
  async function toggle() {
    if (saving || !token.contextVersion) return;
    const confirmed = [
      ...(token.selectedBy === 'human' && token.lemmaId ? [token.lemmaId] : []),
      ...token.candidates.filter((c) => c.selectedBy === 'human').map((c) => c.lemmaId),
    ].filter(id => spanEntries.includes(id));
    const selected = confirmed.length
      ? confirmed.includes(lemmaId)
        ? confirmed.filter((id) => id !== lemmaId)
        : [...confirmed, lemmaId]
      : [lemmaId];
    saving = true;
    error = '';
    try {
      await confirmContext(token, selected, sourceEnd);
      pushToast({ kind: 'success', message: confirmed.includes(lemmaId) ? 'Confirmation cleared.' : 'Entry confirmed.' });
    } catch (e) {
      error = (e as Error).message;
    } finally {
      saving = false;
    }
  }
</script>

{#if token.canVerifyContext}
  <button
    type="button"
    aria-pressed={selectedBy === 'human'}
    disabled={saving}
    aria-label={`${selectedBy === 'human' ? 'Clear confirmation of' : 'Confirm'} ${label} for this occurrence`}
    title={selectedBy === 'human'
      ? 'Correct in this context. Click to clear.'
      : 'Mark this entry correct in this context.'}
    onclick={() => void toggle()}
    >{selectedBy === 'ai' ? '✦' : '✓'}
    {saving ? 'Saving…' : selectedBy === 'human' ? 'Entry confirmed' : 'Confirm entry'}</button
  >
  {#if error}<span role="alert">{error}</span>{/if}
{/if}

<style>
  button {
    font: inherit;
    font-size: 0.75rem;
    white-space: nowrap;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--rule);
    border-radius: 5px;
    background: transparent;
    color: var(--ink);
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--accent);
  }
  span {
    font-size: 0.8rem;
    color: var(--color-danger, #c33);
  }
</style>
