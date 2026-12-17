<script lang="ts">
  import type { LanguageCode } from '@ciareader/shared-types';
  import { dictionaryProfile } from '$lib/dictionary/profiles';
  import PosPill from '$lib/components/reader/PosPill.svelte';
  import { splitMeanings } from '$lib/dictionary/meanings';
  import type { RelatedWord } from '$lib/dictionary/relations';
  import type { Match } from '$lib/dictionary/workshop';
  import Button from '$lib/components/input/Button.svelte';

  let {
    language,
    links,
    href,
    onopen,
    disabled,
  }: {
    language: LanguageCode;
    links: RelatedWord[];
    href?: (id: string) => string;
    onopen?: (target: Match) => void;
    disabled?: boolean;
  } = $props();

  const groups = $derived.by(() => {
    const groups = new Map<string, Map<string, RelatedWord>>();
    for (const rule of dictionaryProfile(language).relations) {
      for (const link of links) {
        if (link.type !== rule.type) continue;
        const name = rule.heading(link.target);
        const group = groups.get(name) ?? new Map<string, RelatedWord>();
        // One entry can be linked by both aspect and motion. Keep both usage notes.
        const previous = group.get(link.targetId);
        const note = previous?.note && link.note && previous.note !== link.note
          ? previous.note + ' / ' + link.note
          : previous?.note || link.note;
        group.set(link.targetId, { ...link, note });
        groups.set(name, group);
      }
    }
    return Array.from(groups, ([heading, group]) => ({ heading, items: [...group.values()] }));
  });
</script>

{#snippet rows(items: RelatedWord[])}
  {#each items as { target, note } (target.id)}
    {@const meaning = splitMeanings(target.meaning)[0] ?? ''}
    <div class="word-row">
      {#if href}
        <a href={href(target.id)} lang={language} dir="auto" title={target.lemma}>{target.lemma}</a>
      {:else}
        <Button variant="text" {disabled} title={target.lemma} onclick={() => onopen?.(target)}>
          <bdi lang={language}>{target.lemma}</bdi>
        </Button>
      {/if}
      <PosPill pos={target.pos} grammar={target} />
      <span class="meaning" title={[meaning, note].filter(Boolean).join(' / ')}>
        {meaning}{#if note} <em>{note}</em>{/if}
      </span>
    </div>
  {/each}
{/snippet}

{#each groups as { heading, items } (heading)}
  <section aria-label={heading}>
    {#if items[0]?.type === 'related'}
      <details>
        <summary>{heading}</summary>
        {@render rows(items)}
      </details>
    {:else}
      <h3>{heading}</h3>
      {@render rows(items)}
    {/if}
  </section>
{/each}

<style>
  section {
    margin-block: 0.75rem;
    font-size: 0.9rem;
    min-width: 0;
  }
  h3,
  summary {
    font: 600 0.85rem/1.5 var(--font-sans, var(--font-ui));
    margin: 0;
  }
  summary {
    cursor: pointer;
  }
  .word-row {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    margin-block: 0.25rem;
    white-space: nowrap;
  }
  .word-row > :global(button[data-variant='text']),
  a {
    flex: none;
    max-width: 55%;
  }
  .word-row > :global(button[data-variant='text']) {
    padding-inline: 0;
  }
  a,
  bdi,
  .meaning {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  a,
  bdi {
    color: var(--accent);
    font-size: 1rem;
    font-weight: 600;
  }
  em {
    color: var(--ink-2, var(--color-fg-muted));
  }
</style>
