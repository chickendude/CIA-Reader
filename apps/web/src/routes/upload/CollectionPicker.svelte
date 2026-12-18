<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Button from '$lib/components/input/Button.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import CollectionTitles from '$lib/components/library/CollectionTitles.svelte';
  import type { PageData } from './$types';

  type Choice = PageData['collections'][number];

  let { collections, selection = $bindable(), required, disabled }: {
    collections: Choice[];
    selection: Choice | undefined;
    required: boolean;
    disabled: boolean;
  } = $props();

  const id = $props.id();
  let field = $state<HTMLInputElement>();
  let query = $state(untrack(() => selection?.title ?? ''));
  let open = $state(false);
  let active = $state(-1);

  // Fold accents on Latin letters only. Other scripts use combining marks
  // for vowels that distinguish one title from another.
  function normalize(value: string) {
    return value.trim().toLowerCase().normalize('NFD')
      .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/\s+/g, ' ');
  }

  const indexed = $derived(collections.map((item) => ({
    item,
    names: [item.title, item.englishTitle, item.romanizedTitle].map((name) => normalize(name ?? '')),
  })));
  const options = $derived.by(() => {
    const search = normalize(query);
    const matches = indexed.filter(({ names }) => names.some((name) => name.includes(search)));
    // Enter should choose an exact title before a longer title containing it.
    if (search) matches.sort((a, b) => Number(b.names.includes(search)) - Number(a.names.includes(search)));
    const results = matches.map(({ item }) => item);
    if (search && !matches[0]?.names.includes(search)) {
      results.push({ id: '', title: query.trim(), mediaType: 'book', englishTitle: '', romanizedTitle: '' });
    }
    return results;
  });
  const visible = $derived(open && options.length > 0);

  function edit() {
    selection = undefined;
    open = true;
    active = field?.value.trim() ? 0 : -1;
    field?.setCustomValidity(field.value.trim() ? 'Choose a collection or create one from this title.' : '');
  }

  function choose(item: Choice | undefined) {
    selection = item && { ...item };
    query = item?.title ?? '';
    field?.setCustomValidity('');
    field?.focus();
    active = -1;
    open = !item;
  }

  async function navigate(event: KeyboardEvent) {
    if (event.isComposing) return;
    const highlighted = options[active];
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      open = false;
    } else if (event.key === 'Enter' && visible && highlighted) {
      event.preventDefault();
      choose(highlighted);
    } else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (!visible || active < 0) active = step === 1 ? 0 : options.length - 1;
      else active = (active + step + options.length) % options.length;
      open = true;
      await tick();
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
    }
  }
</script>

<div class="picker">
  <label for={id}>Collection{required ? '' : ' (optional)'}</label>
  <input type="hidden" name="collectionId" value={selection?.id ?? ''} />
  <div class="search">
    <TextField
      {id} bind:element={field} role="combobox" autocomplete="off" dir="auto" maxlength={200}
      placeholder="Search or create a collection"
      aria-autocomplete="list" aria-expanded={visible} aria-controls={visible ? `${id}-list` : undefined}
      aria-activedescendant={visible && options[active] ? `${id}-${active}` : undefined}
      {disabled} {required} pattern=".*\S.*" bind:value={query}
      oninput={edit}
      onfocus={() => {
        if (selection) field?.select();
        else open = true;
      }}
      onblur={() => { open = false; active = -1; }}
      onkeydown={navigate}
    />
    {#if query && !disabled}
      <Button variant="text" aria-label="Clear collection" onclick={() => choose(undefined)}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </Button>
    {/if}
    {#if visible}
      <ul id={`${id}-list`} role="listbox" aria-label="Collections">
        {#each options as option, index (option.id)}
          <!-- Keyboard focus stays on the combobox, which handles arrow keys and Enter. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li role="option" id={`${id}-${index}`} aria-selected={active === index}
            onmousedown={(event) => event.preventDefault()} onclick={() => choose(option)}>
            {#if option.id}
              <bdi>{option.title}</bdi>
              {@render aliases(option)}
            {:else}
              <strong>Create “<bdi>{option.title}</bdi>”</strong>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  {#if selection?.id}
    {@render aliases(selection)}
  {:else if selection}
    <CollectionTitles {disabled} bind:englishTitle={selection.englishTitle} bind:romanizedTitle={selection.romanizedTitle} />
  {/if}
</div>

{#snippet aliases(item: Choice)}
  {#if item.englishTitle || item.romanizedTitle}
    <span class="aliases">
      {#if item.englishTitle}<bdi>{item.englishTitle}</bdi>{/if}
      {#if item.romanizedTitle}<bdi>{item.romanizedTitle}</bdi>{/if}
    </span>
  {/if}
{/snippet}

<style>
  .picker { display: grid; gap: var(--space-2); min-width: 0; }
  label { font-weight: 500; }
  .search { position: relative; min-width: 0; }
  .search :global(input) { padding-right: 2.5rem; }
  .search :global(button) {
    position: absolute;
    top: 0;
    right: 0;
    height: 100%;
    min-height: 0;
    width: 2.25rem;
  }
  ul {
    position: absolute;
    inset-inline: 0;
    top: calc(100% + var(--space-1));
    z-index: 5;
    max-height: min(18rem, 40vh);
    overflow-y: auto;
    background: var(--card);
    border: 1px solid var(--card-edge);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-2);
    margin: 0;
    padding: var(--space-1);
    list-style: none;
  }
  li {
    display: grid;
    align-content: center;
    gap: var(--space-1);
    min-height: var(--touch-target);
    border-radius: var(--radius-md);
    padding: var(--space-2) var(--space-3);
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  li[aria-selected='true'], li:hover { background: var(--accent-soft); }
  .aliases {
    display: flex;
    gap: var(--space-1) var(--space-4);
    flex-wrap: wrap;
    font-size: 0.8rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  @media (width < 540px) {
    .search :global(input) { min-height: var(--touch-target); }
  }
</style>
