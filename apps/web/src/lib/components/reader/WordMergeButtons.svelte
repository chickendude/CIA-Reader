<script lang="ts">
  import Button from '$lib/components/input/Button.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import type { WordMerge, WordMergeStep } from '$lib/dictionary/word-merge';

  let {
    chapterId,
    language,
    options = [],
    first,
    last,
    disabled = false,
    confirmed,
    onSaved,
  }: {
    chapterId: string;
    language: string;
    options?: WordMerge[];
    first?: number;
    last?: number;
    disabled?: boolean;
    confirmed?: WordMerge;
    onSaved: () => void | Promise<void>;
  } = $props();
  let saving = $state(false);
  let message = $state('');
  const { pushToast } = getToastStore();
  let steps = $state<WordMergeStep[]>([]);
  const current = $derived(steps.at(-1));

  const showJoined = $derived(current && !current.matches.some(m => m.joined?.includes(' ')) &&
    (last === undefined || current.matches.length > 0));

  async function preview() {
    if (saving || disabled || first === undefined || current?.canExtend === false) return;
    message = '';
    const end = last === undefined ? `after=${current?.last ?? first}` : `last=${last}`;
    saving = true;
    try {
      const res = await fetch(`/api/v1/chapters/${chapterId}/word-merge?first=${first}&${end}`);
      if (!res.ok) throw new Error((await res.json()).message ?? 'Could not look up this word.');
      steps.push(await res.json());
    } catch (e) {
      message = (e as Error).message;
    } finally {
      saving = false;
    }
  }

  function rewind(count: number) {
    message = '';
    steps.length = count;
  }

  async function save(option: WordMerge, method: 'POST' | 'DELETE') {
    if (saving || disabled) return;
    saving = true;
    message = '';
    try {
      const res = await fetch(`/api/v1/chapters/${chapterId}/word-merge`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(option),
      });
      if (!res.ok) throw new Error((await res.json()).message ?? 'Could not save this change.');
      pushToast({ kind: 'success', message: method === 'DELETE' ? 'Merge undone.' : 'Words merged.' });
      await onSaved();
    } catch (e) {
      message = (e as Error).message;
    } finally {
      saving = false;
    }
  }
</script>

{#if first !== undefined && !confirmed}
  <div class="merge">
    <div class="actions">
      {#if last !== undefined}
        {#if !current}
          <Button disabled={saving || disabled} onclick={preview}>Fix</Button>
        {/if}
      {:else}
        <Button
          disabled={saving || disabled || current?.canExtend === false}
          title={current && !current.canExtend ? 'No more adjacent words to merge' : undefined}
          onclick={preview}
        >Merge with next word</Button>
      {/if}
      {#if steps.length > 1}
        <Button disabled={saving || disabled} onclick={() => rewind(steps.length - 1)}>Back</Button>
      {/if}
      {#if current}
        <Button disabled={saving || disabled} onclick={() => rewind(0)}>Cancel merge</Button>
      {/if}
    </div>
    {#if current}
      <strong lang={language} aria-live="polite">{showJoined ? `${current.surface} → ${current.joined}` : current.surface}</strong>
      {#each current.matches as match}
        {#if match.definition}<span>{match.definition}</span>{/if}
        <Button disabled={saving || disabled} onclick={() => save(match, 'POST')}>
          Merge as <span lang={language}>{match.headword}</span> ({match.pos})
        </Button>
      {:else}
        <span role="status">No dictionary match for these words.</span>
      {/each}
    {/if}
  </div>
{:else if confirmed}
  <Button disabled={saving || disabled} onclick={() => confirmed && save(confirmed, 'DELETE')}
    >Undo merge</Button
  >
{/if}
{#each options as option}
  <Button disabled={saving || disabled} onclick={() => save(option, 'POST')}>
    Merge as <span lang={language}>{option.joined ? option.joined + ' (' + option.headword + ')' : option.headword}</span>
    {#if options.some((other) => other.lemmaId !== option.lemmaId && other.headword === option.headword)}
      ({option.pos})
    {/if}
  </Button>
{/each}
{#if message}<p role="alert">{message}</p>{/if}

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: .5rem;
  }

  .merge {
    display: grid;
    gap: .5rem;
    justify-items: start;
    margin-block: .5rem;
    overflow-wrap: anywhere;
  }
</style>
