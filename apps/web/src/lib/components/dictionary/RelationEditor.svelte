<script lang="ts">
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import { untrack } from 'svelte';
  import type { LanguageCode } from '@ciareader/shared-types';
  import TextField from '$lib/components/input/TextField.svelte';
  import Button from '$lib/components/input/Button.svelte';
  import { grammarLabel } from '$lib/dictionary/grammar';
  import { splitMeanings } from '$lib/dictionary/meanings';
  import { dictionaryProfile } from '$lib/dictionary/profiles';
  import { allows, type RelationType, type RelationReview } from '$lib/dictionary/relations';
  import type { Draft, Match, WorkshopWord } from '$lib/dictionary/workshop';
  import { workshop } from '$lib/dictionary/workshop-client';

  const { pushToast } = getToastStore();
  let {
    language,
    word,
    draft = $bindable(),
    onopen,
  }: {
    language: LanguageCode;
    word: WorkshopWord;
    draft: Draft;
    onopen: (id: string, lemma: string, pos: string) => void;
  } = $props();
  const rules = $derived(dictionaryProfile(language).relations);
  const available = $derived(rules.filter((rule) => allows(rule, draft.pos)));
  let type = $state<RelationType>('related');
  const selected = $derived(available.find((r) => r.type === type) ?? available[0]!);
  let query = $state('');
  let results = $state<Match[]>([]);
  let message = $state('');
  let reviewing = $state.raw<RelationReview | null>(null);
  const links = $derived(draft.relations ?? []);
  const reviews = $derived(
    (word.reviews ?? []).filter(
      (item) => !draft.reviewed?.some((r) => r.type === item.type && r.spelling === item.spelling),
    ),
  );
  let expanded = $state(untrack(() => reviews.length > 0));
  let list: HTMLDivElement;
  const targets = $derived(new Map(word.related?.map(({ target }) => [target.id, target])));

  $effect(() => {
    const q = query.trim();
    const lang = language;
    const rule = selected;
    results = [];
    message = '';
    if (!q) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const matches = await workshop<Match[]>(
          'search',
          { query: q, limit: 40 },
          controller.signal,
          lang,
        );
        if (controller.signal.aborted) return;
        results = matches.filter((m) => m.id !== draft.id && allows(rule, m.pos));
        if (!results.length) message = 'No matching entries.';
      } catch (e) {
        if (!controller.signal.aborted) pushToast({ kind: 'error', message: (e as Error).message });
      }
    }, 180);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  });

  function finish(review: RelationReview) {
    draft = { ...draft, reviewed: [...(draft.reviewed ?? []), review] };
    reviewing = null;
    query = '';
  }

  function attach(target: Match) {
    draft = {
      ...draft,
      relations: [{ type: selected.type, targetId: target.id, target, note: null }, ...links],
    };
    list.scrollTop = 0;
    if (reviewing) finish(reviewing);
    query = '';
  }
</script>

{#snippet label(target: Match)}
  <span class="match">
    <strong lang={language} dir="auto">{target.lemma}</strong>
    <small>{target.pos.toLowerCase()} {grammarLabel(target)}</small>
    {splitMeanings(target.meaning)[0] ?? ''}
  </span>
{/snippet}

<details bind:open={expanded}>
  <summary>Related words</summary>
  {#each reviews as review}
    <div class="row">
      <Button
        aria-pressed={reviewing === review}
        onclick={() => {
          reviewing = review;
          query = review.spelling;
          type = review.type;
        }}>Review {review.spelling}</Button
      >
      <Button variant="text" onclick={() => finish(review)}>Dismiss</Button>
    </div>
  {/each}
  <div class="row">
    {#if available.length > 1}
      <select aria-label="Relationship" bind:value={type}>
        {#each available as rule}<option value={rule.type}>{rule.label}</option>{/each}
      </select>
    {/if}
    <TextField
      type="search"
      lang={language}
      dir="auto"
      aria-label="Find related word"
      placeholder="Find related word"
      bind:value={query}
      oninput={() => (reviewing = null)}
    />
  </div>
  {#if message}<p role="status">{message}</p>{/if}
  {#if results.length}
    <div class="candidates">
      {#each results as target (target.id)}
        <Button
          variant="text"
          disabled={links.some((l) => l.targetId === target.id && l.type === selected.type)}
          onclick={() => attach(target)}>{@render label(target)}</Button
        >
      {/each}
    </div>
  {/if}
  <div class="links" bind:this={list}>
    {#each links as link, index (link.targetId + link.type)}
      {@const target = link.target ?? targets.get(link.targetId)}
      {#if target}
        <div class="link">
          <small>{rules.find((r) => r.type === link.type)?.label}</small>
          <div class="row">
            <Button variant="text" onclick={() => onopen(target.id, target.lemma, target.pos)}
              >{@render label(target)}</Button
            >
            <Button
              variant="text"
              aria-label={'Remove ' + target.lemma}
              onclick={() => (draft = { ...draft, relations: links.filter((_, i) => i !== index) })}
              >Remove</Button
            >
          </div>
          <TextField
            aria-label={'Usage note for ' + target.lemma}
            placeholder="Usage note"
            maxlength={240}
            value={link.note ?? ''}
            oninput={(event) => (link.note = event.currentTarget.value || null)}
          />
        </div>
      {/if}
    {/each}
  </div>
</details>

<style>
  details {
    min-width: 0;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-wrap: wrap;
    margin-block: 0.4rem;
  }
  .row :global(input),
  .row :global(button:first-child) {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .match {
    width: 100%;
    overflow-wrap: anywhere;
    text-align: start;
  }
  strong {
    color: var(--accent);
    font-size: 1rem;
  }
  .links {
    max-height: 42vh;
    overflow: auto;
  }
  .link {
    border-top: 1px solid var(--rule);
    padding-block: 0.5rem;
  }
  select {
    min-width: 0;
    padding: 0.45rem 0.6rem;
    font: inherit;
    color: inherit;
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 0.4rem;
  }
  .candidates {
    display: grid;
    max-height: 15rem;
    overflow: auto;
  }
</style>
