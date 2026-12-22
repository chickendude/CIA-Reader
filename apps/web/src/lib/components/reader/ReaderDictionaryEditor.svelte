<script lang="ts">
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import { getLanguage, type LanguageCode } from '@ciareader/shared-types';
  import { onMount } from 'svelte';
  import WorkshopEditor from '$lib/components/dictionary/WorkshopEditor.svelte';
  import Sheet from '$lib/components/overlay/Sheet.svelte';
  import { blankWorkshopWord, type Draft, type WorkshopWord } from '$lib/dictionary/workshop';
  import { workshop } from '$lib/dictionary/workshop-client';
  import { wordContext } from '$lib/dictionary/word-context';
  import type { ServerToken } from './types';

  const { pushToast } = getToastStore();
  let {
    language,
    token,
    chapterTokens,
    lemmaId,
    headword,
    sheet = false,
    onClose,
    onSaved,
  }: {
    language: LanguageCode;
    token: ServerToken;
    chapterTokens?: ServerToken[] | null;
    lemmaId: string | null;
    headword: string;
    sheet?: boolean;
    onClose: () => void;
    onSaved: (word: WorkshopWord) => void;
  } = $props();

  let word = $state<WorkshopWord>();
  let draft = $state<Draft>();
  let working = $state(false);
  let loading = $state(false);
  let request: AbortController | undefined;
  const context = $derived(wordContext(chapterTokens ?? [], token.idx));

  async function open(id: string | null, lemma: string, pos: string, attach = '') {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    loading = true;
    try {
      const next = id
        ? await workshop<WorkshopWord>('word', { id }, controller.signal, language)
        : blankWorkshopWord(lemma, pos);
      if (controller.signal.aborted) return;
      const edit = structuredClone(next.draft);
      if (attach) {
        edit.other = [...new Set([...edit.other, attach])];
        edit.excluded = edit.excluded.filter((form) => form !== attach);
      }
      word = next;
      draft = edit;
    } catch (e) {
      if (controller.signal.aborted) return;
      pushToast({ kind: 'error', message: (e as Error).message });
      if (!word) onClose();
    } finally {
      if (!controller.signal.aborted) loading = false;
    }
  }

  onMount(() => {
    void open(lemmaId, headword, 'NOUN', lemmaId ? '' : token.surface);
    return () => request?.abort();
  });
</script>

<Sheet
  open
  onClose={() => {
    if (!working) onClose();
  }}
  title={getLanguage(language).displayName + ' dictionary entry'}
  width={660}
  maxHeight="94dvh"
>
  {#if loading}
    <p role="status">Loading entry…</p>
  {:else if word && draft}
    {#key word}
      <WorkshopEditor
        {language}
        {sheet}
        {word}
        bind:draft
        bind:working
        observed={token.surface}
        {context}
        onopen={open}
        onsaved={onSaved}
      />
    {/key}
  {/if}
</Sheet>
