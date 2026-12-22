<script lang="ts" generics="Option extends { value: string; label: string }">
  import { tick, type Snippet } from 'svelte';
  import { searchKey } from './search-key';
  import Button from './Button.svelte';
  import TextField from './TextField.svelte';

  let { label, value, options, onChange, placeholder, clearLabel, icon }: {
    label: string;
    value: string;
    options: Option[];
    placeholder?: string;
    clearLabel?: string;
    icon?: Snippet<[Option]>;
    onChange: (value: string) => void;
  } = $props();

  const id = $props.id();
  const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

  // Count visible characters so a vowel mark or emoji stays with its base.
  function suffixStart(text: string) {
    const segments = characters.segment(text);
    let index = text.length;
    for (let i = 0; i < 3 && index > 0; i++) index = segments.containing(index - 1)!.index;
    return index;
  }

  const selected = $derived(options.find(option => option.value === value));
  const indexed = $derived(options.map(option => ({ ...option, key: searchKey(option.label) })));
  // A blank search shows every option. Closing discards the search, even
  // when nothing matched, so only choosing an option changes the filter.
  let query = $state<string | null>(null);
  const open = $derived(query !== null);
  const needle = $derived(searchKey(query ?? ''));
  const matches = $derived(needle ? indexed.filter(option => option.key.includes(needle)) : indexed);
  let active = $state(-1);
  let list = $state<globalThis.HTMLUListElement>();

  function show() {
    if (open) return;
    query = '';
    active = -1;
  }

  function choose(option: Option) {
    query = null;
    if (option.value !== value) onChange(option.value);
  }

  async function navigate(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      query = null;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const highlighted = matches[active];
      if (!open) show();
      else if (highlighted) choose(highlighted);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' ||
      (!query && (event.key === 'Home' || event.key === 'End'))) {
      event.preventDefault();
      show();
      const count = matches.length;
      if (!count) return;
      const down = event.key === 'ArrowDown';
      if (event.key === 'Home') active = 0;
      else if (event.key === 'End') active = count - 1;
      else active = active < 0 ? (down ? 0 : count - 1) : (active + (down ? 1 : -1) + count) % count;
      await tick();
      list?.children[active]?.scrollIntoView({ block: 'nearest' });
    }
  }
</script>

{#snippet itemLabel(fullLabel: string)}
  {@const text = fullLabel.replace(/\s+/gu, ' ')}
  {@const split = suffixStart(text)}
  <bdi class="item-label" title={fullLabel}><span>{text.slice(0, split)}</span><span>{text.slice(split)}</span></bdi>
{/snippet}

<div class="picker" class:clearable={clearLabel && value}>
  {#if icon && selected && value}<div class="icon">{@render icon(selected)}</div>{/if}
  <TextField role="combobox" autocomplete="off" spellcheck={false} dir="auto"
    aria-label={label} aria-expanded={open} aria-autocomplete="list"
    aria-controls={open ? id : undefined}
    aria-activedescendant={open && matches[active] ? id + '-' + active : undefined}
    value={query ?? selected?.label ?? ''} placeholder={selected?.label ?? placeholder}
    title={open ? undefined : selected?.label}
    onfocus={show} onclick={show} onblur={() => query = null}
    onbeforeinput={event => { if (!open) event.currentTarget.select(); }}
    oninput={event => {
      query = event.currentTarget.value;
      active = query ? 0 : -1;
      if (list) list.scrollTop = 0;
    }}
    onkeydown={navigate}
  />
  {#if !open && selected}
    <div class="display" aria-hidden="true">{@render itemLabel(selected.label)}</div>
  {/if}
  {#if clearLabel && value}
    <Button variant="text" aria-label={clearLabel} title={clearLabel} onclick={() => { query = null; onChange(''); }}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
        <path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="1.6" />
      </svg>
    </Button>
  {/if}
  <svg class="arrow" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
    <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" />
  </svg>
  {#if open}
    <ul bind:this={list} {id} role="listbox" aria-label={label}>
      {#each matches as option, index (option.value)}
        <!-- The input keeps focus and handles keyboard selection. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li role="option" id={id + '-' + index} aria-selected={option.value === value}
          class:active={active === index} onmousedown={event => event.preventDefault()}
          onclick={() => choose(option)}>
          {#if option.value}{@render icon?.(option)}{/if}
          {@render itemLabel(option.label)}
        </li>
      {:else}
        <li role="option" aria-disabled="true" aria-selected="false">No matches</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .picker { position: relative; min-width: 0; --left: .65rem; --right: 2rem; }
  .picker:has(.icon) { --left: 2.35rem; }
  .picker.clearable { --right: 3.8rem; }
  .picker :global(input) {
    padding-left: var(--left); padding-right: var(--right);
    background: var(--paper); color: var(--ink); text-overflow: ellipsis;
  }
  .picker:has(.display) :global(input) { color: transparent; }
  .display {
    position: absolute; inset: 0 var(--right) 0 var(--left); pointer-events: none;
    display: flex; align-items: center; color: var(--ink);
  }
  .item-label { display: flex; min-width: 0; white-space: pre; }
  .item-label span:first-child { overflow: hidden; text-overflow: ellipsis; }
  .item-label span:last-child { flex: none; }
  .icon { position: absolute; left: .5rem; top: 50%; transform: translateY(-50%); pointer-events: none; }
  .picker :global(button) { position: absolute; right: 1.55rem; top: 0; height: 100%; min-height: 0; width: 2rem; }
  .arrow { position: absolute; right: .6rem; top: calc(50% - 7px); pointer-events: none; }
  ul {
    position: absolute; inset-inline: 0; top: calc(100% + .25rem); z-index: 5;
    max-height: min(18rem, 40vh); overflow-y: auto; overscroll-behavior: contain;
    list-style: none; margin: 0; padding: .25rem;
    background: var(--card); border: 1px solid var(--card-edge);
    border-radius: var(--radius-lg); box-shadow: var(--shadow-2);
  }
  li {
    display: flex; align-items: center; gap: .5rem; box-sizing: border-box; min-height: var(--touch-target);
    padding: .4rem .55rem; border-radius: var(--radius-md); cursor: pointer;
  }
  li[aria-selected='true'] { font-weight: 600; color: var(--accent); }
  li.active, li:hover { background: var(--accent-soft); }
  li[aria-disabled='true'] { color: var(--ink-3); cursor: default; background: none; }
</style>
