<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { LANGUAGES, type LanguageCode } from '@ciareader/shared-types';
  import {
    mediaGroups,
    mediaLabels,
    maxBatch,
    maxBatchBytes,
    type MediaType,
    type CatalogChoice,
  } from '$lib/library/media';
  import Modal from '$lib/components/overlay/Modal.svelte';
  import Button from '$lib/components/input/Button.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store';

  let {
    initial,
    onClose,
    onSave,
  }: {
    initial: {
      language: LanguageCode;
      mediaType: MediaType;
      seriesTitle?: string;
      grouped: boolean;
      edit?: CatalogChoice;
    };
    onClose: () => void;
    onSave: (language: LanguageCode, type: MediaType, series: string | null) => Promise<void>;
  } = $props();

  const { pushToast } = getToastStore();
  const seed = untrack(() => initial);
  const modes = [
    { value: 'files', label: 'Files' },
    { value: 'paste', label: 'Paste text' },
    { value: 'catalog', label: 'Existing titles' },
  ] as const;
  let language = $state(seed.language);
  let mediaType = $state(seed.mediaType);
  let grouped = $state(seed.grouped);
  let series = $state(seed.seriesTitle ?? '');
  let manualStart = $state<number | undefined>(seed.edit?.seriesPosition ?? undefined);
  let mode = $state<(typeof modes)[number]['value']>(seed.edit ? 'catalog' : 'files');
  let available = $state<CatalogChoice[]>([]);
  let selected = $state<CatalogChoice[]>(seed.edit ? [seed.edit] : []);
  let fileInput = $state<HTMLInputElement>();
  let files = $state<{ file: File; title: string }[]>([]);
  let title = $state('');
  let body = $state('');
  let search = $state('');
  let saving = $state(false);
  let loading = $state(false);
  let message = $state('');
  const listId = $props.id();
  const names = $derived(
    [
      ...new Set(
        available
          .filter((t) => t.mediaType === mediaType)
          .flatMap((t) => (t.seriesTitle ? [t.seriesTitle] : [])),
      ),
    ].sort(),
  );
  const next = $derived(
    available.reduce(
      (n, t) =>
        t.mediaType === mediaType && t.seriesTitle?.toLowerCase() === series.trim().toLowerCase()
          ? Math.max(n, (t.seriesPosition ?? 0) + 1)
          : n,
      1,
    ),
  );
  const count = $derived(mode === 'files' ? files.length : mode === 'paste' ? 1 : selected.length);
  const start = $derived(manualStart ?? next);
  const choices = $derived(
    available.filter(
      (t) =>
        !selected.some((s) => s.id === t.id) &&
        [t.title, t.seriesTitle].some((v) => v?.toLowerCase().includes(search.toLowerCase())),
    ),
  );

  $effect(() => {
    const controller = new AbortController();
    loading = true;
    available = [];
    fetch('/api/v1/library/media?language=' + language, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (!controller.signal.aborted) available = rows;
      })
      .catch(() => {
        if (!controller.signal.aborted)
          message = 'Could not load the catalog. Reopen this window to retry.';
      })
      .finally(() => {
        if (!controller.signal.aborted) loading = false;
      });
    return () => controller.abort();
  });

  function pickFiles(input: HTMLInputElement) {
    message = '';
    const incoming = Array.from(input.files ?? []);
    input.value = '';
    const all = [...files.map((row) => row.file), ...incoming];
    if (new Set(all.map((f) => [f.name, f.size, f.lastModified].join('/'))).size < all.length) {
      message = 'A file is already in this batch.';
      return;
    }
    if (all.length > maxBatch || all.reduce((total, f) => total + f.size, 0) > maxBatchBytes) {
      message = 'Select up to 100 files totaling 50 MB or less.';
      return;
    }
    const invalid = all.find(
      (f) => !/\.(txt|srt|vtt)$/i.test(f.name) || !f.size || f.size > 10_000_000,
    );
    if (invalid) {
      message = `Check ${invalid.name}. Choose nonempty TXT, SRT or VTT files up to 10 MB each.`;
      return;
    }
    incoming.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    files.push(...incoming.map((file) => ({ file, title: file.name.replace(/\.[^.]+$/, '') })));
  }

  let formElement: HTMLFormElement;

  async function selectTitle(choice: CatalogChoice) {
    selected.push(choice);
    await tick();
    formElement.querySelector<HTMLInputElement>('input[type=search]')?.focus();
  }

  async function move(index: number, change: number) {
    const rows = mode === 'files' ? files : selected;
    if (change === 0) rows.splice(index, 1);
    else if (mode === 'files') files.splice(index + change, 0, ...files.splice(index, 1));
    else selected.splice(index + change, 0, ...selected.splice(index, 1));
    // A moved button can become disabled at the edge of the list.
    // Keep keyboard focus in the dialog after reordering or removing a title.
    await tick();
    const row = formElement.querySelectorAll('.item')[Math.min(index + change, count - 1)];
    const buttons = row?.querySelectorAll('button');
    const preferred = buttons?.[change === 0 ? 2 : change < 0 ? 0 : 1];
    const fallback =
      row?.querySelector<HTMLElement>('button:enabled') ??
      formElement.querySelector<HTMLElement>('.file button, input[type=search]');
    (preferred && !preferred.disabled ? preferred : fallback)?.focus();
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving || !count || loading) return;
    saving = true;
    message = '';
    const data = new FormData();
    const items =
      mode === 'files'
        ? files.map((row, i) => {
            data.set('file' + i, row.file);
            return { kind: 'file', title: row.title };
          })
        : mode === 'catalog'
          ? selected.map((t) => ({ kind: 'catalog', id: t.id, collection: t.collection }))
          : [{ kind: 'paste', title }];
    if (mode === 'paste') data.set('body', body);
    data.set(
      'batch',
      JSON.stringify({
        language,
        mediaType,
        seriesTitle: grouped ? series : null,
        start: grouped ? start : 1,
        items,
      }),
    );
    try {
      const response = await fetch('/api/v1/library/media', { method: 'POST', body: data });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message ?? 'Could not save these titles.');
      pushToast({
        kind: 'success',
        message: `Saved ${count} ${count === 1 ? 'title' : 'titles'} to the official catalog.`,
      });
      await onSave(language, mediaType, result.seriesTitle);
    } catch (e) {
      message = e instanceof Error ? e.message : 'Could not save these titles.';
    } finally {
      saving = false;
    }
  }
</script>

<Modal
  open
  title={seed.edit
    ? 'Media and series'
    : seed.seriesTitle
      ? 'Add to series'
      : seed.grouped
        ? 'New series'
        : 'Add media'}
  width={600}
  onClose={() => {
    if (!saving) onClose();
  }}
>
  <form bind:this={formElement} id="catalog-editor" onsubmit={save}>
    <fieldset disabled={saving}>
      {#if seed.edit}<strong dir="auto">{seed.edit.title}</strong>{/if}
      <div class="pair">
        <label
          >Language
          <select
            bind:value={language}
            disabled={!!seed.edit}
            onchange={() => {
              selected = [];
              series = '';
              manualStart = undefined;
            }}
          >
            {#each Object.values(LANGUAGES) as lang}<option value={lang.code}
                >{lang.displayName}</option
              >{/each}
          </select>
        </label>
        <label
          >Media type
          <select bind:value={mediaType} onchange={() => (manualStart = undefined)}>
            {#each mediaGroups as group}
              <optgroup label={group.label}>
                {#each group.types as key}
                  <option value={key}>{mediaLabels[key][0]}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
        </label>
      </div>
      <SegmentedControl
        label="Grouping"
        options={[
          { label: 'Standalone', value: false },
          { label: 'Series', value: true },
        ]}
        value={grouped}
        onChange={(v) => (grouped = v)}
      />
      {#if grouped}
        <div class="pair numbered">
          <label
            >Series name
            <TextField
              list={listId}
              bind:value={series}
              maxlength={200}
              required
              placeholder="New or existing series"
              oninput={() => (manualStart = undefined)}
            />
          </label>
          <datalist id={listId}
            >{#each names as name}<option value={name}></option>{/each}</datalist
          >
          <label
            >{count > 1 ? 'Start at' : 'Position'}
            <input
              type="number"
              min="1"
              max="2147483547"
              step="1"
              required
              value={start}
              oninput={(e) => (manualStart = e.currentTarget.valueAsNumber)}
            />
          </label>
        </div>
      {/if}
      {#if !seed.edit}
        <SegmentedControl
          label="Source"
          options={modes}
          value={mode}
          onChange={(v) => {
            mode = v;
            message = '';
          }}
        />
        {#if mode === 'files'}
          <div class="file">
            <div>Transcripts or subtitles <small>TXT, SRT, VTT</small></div>
            <input
              hidden
              type="file"
              bind:this={fileInput}
              multiple
              accept=".txt,.srt,.vtt"
              onchange={(e) => pickFiles(e.currentTarget)}
            />
            <Button onclick={() => fileInput?.click()}
              >{files.length ? 'Add more files' : 'Choose files'}</Button
            >
          </div>
        {:else if mode === 'paste'}
          <label>Title <TextField bind:value={title} required maxlength={200} /></label>
          <label>Text <textarea rows="6" dir="auto" bind:value={body} required></textarea></label>
        {:else}
          <TextField
            type="search"
            aria-label="Find a title"
            bind:value={search}
            placeholder="Search official titles"
          />
          <div class="chooser">
            {#each choices as choice (choice.id)}
              <button
                type="button"
                onclick={() => selectTitle(choice)}
                disabled={count >= maxBatch}
              >
                <span>+ {choice.title}</span>
                <small>{mediaLabels[choice.mediaType][0]} {choice.seriesTitle ?? ''}</small>
              </button>
            {:else}
              <small>{loading ? 'Loading…' : 'No matching titles.'}</small>
            {/each}
          </div>
        {/if}
        {#if mode !== 'paste' && count}
          <div class="order">
            {#each mode === 'files' ? files : selected as row, i (row)}
              <div class="item">
                <small>{grouped ? start + i : i + 1}</small>
                {#if 'file' in row}
                  <TextField
                    aria-label={`Title for ${row.file.name}`}
                    bind:value={row.title}
                    required
                    maxlength={200}
                  />
                {:else}
                  <span>{row.title}</span>
                {/if}
                <Button
                  aria-label={`Move ${row.title} up`}
                  disabled={!i}
                  onclick={() => move(i, -1)}>↑</Button
                >
                <Button
                  aria-label={`Move ${row.title} down`}
                  disabled={i === count - 1}
                  onclick={() => move(i, 1)}>↓</Button
                >
                <Button aria-label={`Remove ${row.title}`} onclick={() => move(i, 0)}>×</Button>
              </div>
            {/each}
          </div>
        {/if}
      {/if}
    </fieldset>
    {#if message}<p role="alert">{message}</p>{/if}
  </form>
  {#snippet footer()}
    <Button disabled={saving} onclick={onClose}>Cancel</Button>
    <Button
      type="submit"
      form="catalog-editor"
      variant="primary"
      disabled={saving || loading || !count || (grouped && !series.trim())}
    >
      {saving
        ? 'Saving…'
        : mode === 'catalog'
          ? 'Save'
          : `Publish ${count || ''} ${count === 1 ? 'title' : 'titles'}`}
    </Button>
  {/snippet}
</Modal>

<style>
  fieldset,
  label,
  .order {
    display: grid;
    gap: 0.45rem;
    min-width: 0;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    gap: 1rem;
    font-size: 0.875rem;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }
  .numbered {
    grid-template-columns: minmax(0, 1fr) 6rem;
  }
  select,
  input,
  textarea,
  .chooser {
    border-radius: 7px;
    padding: 0.45rem 0.6rem;
    font: inherit;
    background: var(--card);
    color: var(--ink);
    border: 1px solid var(--card-edge);
    min-height: 2.25rem;
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
  }
  .file small {
    display: block;
    margin-top: 0.25rem;
  }
  .file {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    justify-content: space-between;
    padding: 0.9rem;
    border-radius: 9px;
    background: var(--paper-2);
  }
  small {
    color: var(--ink-3);
  }
  .chooser {
    max-height: 10rem;
    overflow: auto;
  }
  .chooser button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    padding: 0.45rem;
    text-align: start;
    background: transparent;
    cursor: pointer;
    color: inherit;
    font: inherit;
    border: 0;
  }
  .chooser button:hover {
    background: var(--paper-2);
  }
  .item {
    display: grid;
    align-items: center;
    grid-template-columns: auto minmax(0, 1fr) repeat(3, auto);
    gap: 0.35rem;
  }
  .item :global(button) {
    min-width: 2rem;
    padding-inline: 0.35rem;
  }
  .order {
    max-height: 32vh;
    overflow: auto;
    padding: 0.25rem;
  }
  span,
  strong {
    overflow-wrap: anywhere;
  }
  [role='alert'] {
    color: var(--err);
  }
</style>
