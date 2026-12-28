<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { LANGUAGES, type LanguageCode } from '@ciareader/shared-types';
  import Button from '$lib/components/input/Button.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import { searchKey } from '$lib/components/input/search-key';
  import { romanizeRussian } from '$lib/library/romanize-title';
  import type { Author } from '$lib/library/media';

  let { language, value = $bindable(null), disabled = false }: {
    language: LanguageCode;
    value: Author | null;
    disabled?: boolean;
  } = $props();

  const id = $props.id();
  let authors = $state<Author[]>([]);
  let failed = $state(false);
  let field = $state<keyof Author>();
  let active = $state(-1);
  let previous = $state<Author | null>(null);
  const russian = $derived(LANGUAGES[language].titleRomanization === 'russian');
  let manualEnglish = false;
  const complete = $derived(!!value?.name.trim() && !!value.englishName.trim() && value.englishName.length <= 200);
  let locked = $state(untrack(() => complete));
  const indexed = $derived(authors.map(author => ({
    author, keys: [searchKey(author.name), searchKey(author.englishName)],
  })));
  const options = $derived.by(() => {
    if (!field || locked) return [];
    const key = searchKey(value?.[field] ?? '');
    const rows = indexed.filter(item => item.keys.some(name => name.includes(key)));
    if (key) rows.sort((a, b) => Number(b.keys.includes(key)) - Number(a.keys.includes(key)));
    const results = rows.map(item => ({ author: item.author, action: '' }));
    // Offer one complete credit, even when the search started in English.
    if (value && key && complete && !previous && !rows[0]?.keys.includes(key)) {
      const english = searchKey(value.englishName);
      const known = indexed.some(item => item.keys[1] === english);
      results.push({ author: value, action: known ? 'Use author' : 'Create author' });
    }
    return results;
  });

  $effect(() => {
    const controller = new AbortController();
    authors = [];
    failed = false;
    fetch('/api/v1/library/authors?language=' + language, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (controller.signal.aborted) return;
        authors = rows;
        // Typing can start before the saved spellings arrive.
        if (value && !locked && !manualEnglish && russian) {
          value = { ...value, englishName: suggestedEnglish(value.name) };
        }
      })
      .catch(() => { if (!controller.signal.aborted) failed = true; });
    return () => controller.abort();
  });

  async function focus(key: keyof Author) {
    await tick();
    document.getElementById(id + key)?.focus();
  }

  function suggestedEnglish(text: string) {
    const native = searchKey(text);
    if (!native) return '';
    const saved = indexed.find(item => item.keys[0] === native);
    return saved?.author.englishName ?? romanizeRussian(text.trim());
  }

  function change(key: keyof Author, text: string) {
    const next = { name: '', englishName: '', ...value, [key]: text };
    if (key === 'englishName') manualEnglish = !!text.trim();
    else if (!manualEnglish && russian) next.englishName = suggestedEnglish(text);
    value = next.name || next.englishName ? next : null;
    field = text.trim() ? key : undefined;
    active = text.trim() ? 0 : -1;
  }

  // The book form saves both spellings together. Keep a copy for Cancel until
  // the reader confirms a replacement or clears the credit.
  function confirmAuthor() {
    field = undefined;
    if (!value || !complete) {
      void focus(value?.name.trim() ? 'englishName' : 'name');
      return;
    }
    value = { name: value.name.trim(), englishName: value.englishName.trim() };
    previous = null;
    locked = true;
  }

  function choose(author: Author) {
    manualEnglish = true;
    const typedName = field === 'englishName' ? value?.name : '';
    value = { ...author, name: author.name || typedName || '' };
    confirmAuthor();
  }

  function startEdit() {
    previous = value;
    manualEnglish = !!value && (!russian || value.englishName !== romanizeRussian(value.name));
    locked = false;
    void focus('name');
  }

  function reset(author: Author | null) {
    value = author;
    manualEnglish = false;
    locked = !!author;
    previous = null;
    field = undefined;
    if (!author) void focus('name');
  }

  async function navigate(event: KeyboardEvent, key: keyof Author) {
    if (event.isComposing || locked) return;
    const highlighted = options[active];
    if (event.key === 'Escape' && field) {
      event.preventDefault();
      event.stopPropagation();
      field = undefined;
    } else if (event.key === 'Enter' && (highlighted || value)) {
      event.preventDefault();
      if (highlighted) choose(highlighted.author);
      else confirmAuthor();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (field !== key) active = -1;
      field = key;
      if (!options.length) return;
      active = active < 0 ? (step === 1 ? 0 : options.length - 1) : (active + step + options.length) % options.length;
      await tick();
      document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' });
    }
  }
</script>

{#snippet input(key: keyof Author, label: string, lang: string)}
  {@const open = field === key && options.length > 0}
  <div class="input">
    <label for={id + key}>{label}</label>
    <TextField id={id + key} role="combobox" autocomplete="off" spellcheck={false} dir="auto" {lang}
      placeholder="Search or create" maxlength={200} required={!locked && !!value} readonly={locked} pattern=".*\S.*"
      aria-autocomplete={locked ? 'none' : 'list'} aria-expanded={open} aria-controls={open ? id : undefined}
      aria-activedescendant={open && active >= 0 ? id + '-' + active : undefined}
      value={value?.[key] ?? ''}
      oninput={event => change(key, event.currentTarget.value)}
      onfocus={() => { if (!locked && !previous) field = key; active = -1; }}
      onclick={() => { if (!locked) field = key; }}
      onblur={() => field = undefined}
      onkeydown={event => navigate(event, key)}
    />
  </div>
{/snippet}

<fieldset {disabled} aria-label="Author">
  <div class="names">
    {@render input('name', 'Author in ' + LANGUAGES[language].displayName, language)}
    {@render input('englishName', 'Author in English', 'en')}
  </div>
  {#if value || previous}
    <div class="actions">
      {#if locked}
        <Button variant="text" onclick={startEdit}>Edit author</Button>
      {:else}
        {#if previous}<Button variant="text" onclick={() => reset(previous)}>Cancel</Button>{/if}
        <Button variant="text" onclick={() => reset(null)}>Clear author</Button>
        {#if previous}<Button disabled={!complete} onclick={confirmAuthor}>Apply changes</Button>{/if}
      {/if}
    </div>
  {/if}
  {#if options.length}
    <ul {id} role="listbox" aria-label="Authors">
      {#each options as { author, action }, index}
        <!-- The active input handles keyboard selection for both spellings. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li role="option" id={id + '-' + index} aria-selected={active === index}
          onmousedown={event => event.preventDefault()} onclick={() => choose(author)}>
          {#if action}<strong>{action}</strong>{/if}
          {#if author.name}<bdi lang={language}>{author.name}</bdi>{/if}
          <bdi lang="en">{author.englishName}</bdi>
        </li>
      {/each}
    </ul>
  {/if}
  {#if failed}<span role="alert">Could not load authors.</span>{/if}
</fieldset>

<style>
  fieldset, .input { display: grid; min-width: 0; gap: var(--space-2); }
  fieldset { position: relative; border: 0; padding: 0; margin: 0; font-size: var(--font-size-sm); }
  .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--space-2); }
  .names { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--space-3); }
  .input :global(input:read-only) { background: var(--paper); color: var(--ink-2); }
  label { font-weight: 500; }
  ul {
    position: absolute; inset-inline: 0; top: calc(100% + var(--space-1)); z-index: 5;
    max-height: min(16rem, 35vh); overflow-y: auto; overscroll-behavior: contain;
    list-style: none; margin: 0; padding: var(--space-1);
    background: var(--card); border: 1px solid var(--card-edge);
    border-radius: var(--radius-lg); box-shadow: var(--shadow-2);
  }
  li {
    display: grid; align-content: center; min-height: var(--touch-target); overflow-wrap: anywhere;
    padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); cursor: pointer;
  }
  li[aria-selected='true'], li:hover { background: var(--accent-soft); }
  li > bdi + bdi { color: var(--ink-2); }
  [role='alert'] { color: var(--rose); }
</style>
