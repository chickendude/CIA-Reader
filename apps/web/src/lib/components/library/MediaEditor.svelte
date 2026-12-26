<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import AuthorPicker from './AuthorPicker.svelte';
  import CollectionTitles from './CollectionTitles.svelte';
  import type { LanguageCode } from '@ciareader/shared-types';
  import {
    episodeLabel,
    isPrint,
    type Author,
    supportsSeasons,
    mediaGroups,
    mediaLabels,
    maxBatch,
    seriesUnit,
    type MediaType,
    type CatalogChoice,
  } from '$lib/library/media';
  import FileDropZone from '$lib/components/input/FileDropZone.svelte';
  import { filenameEpisodes, prepareMediaFiles, type MediaFile } from '$lib/library/media-files';
  import { uploadPdfFile } from '$lib/pdf/render-client';
  import Modal from '$lib/components/overlay/Modal.svelte';
  import Button from '$lib/components/input/Button.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store';

  let {
    initial,
    personal = false,
    onClose,
    onSave,
  }: {
    personal?: boolean;
    initial: {
      language: LanguageCode | null;
      mediaType: MediaType;
      seriesTitle?: string;
      season?: number | null;
      edit?: Pick<CatalogChoice, 'id' | 'title' | 'collection'> & {
        author?: Author | null;
        titleLanguage?: LanguageCode;
        englishTitle?: string | null;
        romanizedTitle?: string | null;
        seriesPosition?: number | null;
      };
    };
    onClose: () => void;
    onSave?: (language: LanguageCode, type: MediaType, series: string | null, season: number | null) => Promise<void>;
  } = $props();

  const { pushToast } = getToastStore();
  const seed = untrack(() => initial);
  const endpoint = $derived('/api/v1/library/media?scope=' + (personal ? 'personal' : 'official'));
  const modes = [
    { value: 'files', label: 'Files' },
    { value: 'paste', label: 'Paste text' },
    { value: 'catalog', label: 'Existing titles' },
  ] as const;
  const language = seed.language;
  let mediaType = $state(seed.mediaType);
  let grouped = $state(!!seed.seriesTitle);
  let series = $state(seed.seriesTitle ?? '');
  let seasonNumber = $state<number | null>();
  const seasonal = $derived(grouped && supportsSeasons(mediaType));
  let manualStart = $state<number>();
  let mode = $state<(typeof modes)[number]['value']>(seed.edit ? 'catalog' : 'files');
  let available = $state<CatalogChoice[]>([]);
  let selected = $state<CatalogChoice[]>([]);
  let files = $state<MediaFile[]>([]);
  let useFilenames = $state(true);
  const detected = $derived(seasonal && mode === 'files' ? filenameEpisodes(files.map(row => row.file.name)) : null);
  const episodes = $derived(useFilenames ? detected : null);
  // Clearing a suggested season explicitly keeps the episodes unassigned.
  const suggestedSeason = $derived(episodes?.season ?? seed.season ?? null);
  const season = $derived(seasonal ? (seasonNumber === undefined ? suggestedSeason : seasonNumber) : null);
  let numberedTitles = $state(false);
  const unit = $derived(seriesUnit(mediaType, 1));
  let prefix = $derived(unit.charAt(0).toUpperCase() + unit.slice(1));
  const numbering = $derived(grouped && mode === 'files' && numberedTitles);
  let reading = $state(false);
  let activePdf = $state<{ row: MediaFile; title: string }>();
  let author = $state<Author | null>(seed.edit?.author ?? null);
  const authorChanged = $derived(isPrint(mediaType) && (
    author?.name !== seed.edit?.author?.name || author?.englishName !== seed.edit?.author?.englishName
  ));
  let title = $state(seed.edit?.title ?? '');
  let englishTitle = $state(seed.edit?.englishTitle ?? '');
  let romanizedTitle = $state(seed.edit?.romanizedTitle ?? '');
  let titleInput = $state<HTMLInputElement>();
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
        t.mediaType === mediaType && t.season === season && t.seriesTitle?.toLowerCase() === series.trim().toLowerCase()
          ? Math.max(n, (t.seriesPosition ?? 0) + 1)
          : n,
      1,
    ),
  );
  const count = $derived(seed.edit || mode === 'paste' ? 1 : mode === 'files' ? files.length : selected.length);
  const sameSeries = $derived(mediaType === seed.mediaType && series.trim() === seed.seriesTitle &&
    season === (seed.season ?? null));
  const start = $derived(manualStart ?? (sameSeries ? seed.edit?.seriesPosition : null) ?? next);
  const mediaChanged = $derived(
    authorChanged || mediaType !== seed.mediaType || grouped !== !!seed.seriesTitle ||
    (grouped && (!sameSeries || start !== seed.edit?.seriesPosition)),
  );
  const disabled = $derived(
    saving || reading || !!episodes?.error || !count || (grouped && !series.trim()) ||
    (numbering && !prefix.trim()) ||
    (loading && (!seed.edit || mediaChanged)) || (!!seed.edit && !title.trim()),
  );
  const choices = $derived(
    available.filter(
      (t) =>
        !selected.some((s) => s.id === t.id) &&
        [t.title, t.seriesTitle].some((v) => v?.toLowerCase().includes(search.toLowerCase())),
    ),
  );

  onMount(() => {
    if (seed.edit) void tick().then(() => titleInput?.select());
  });

  $effect(() => {
    if (!language) return;
    const controller = new AbortController();
    loading = true;
    available = [];
    fetch(endpoint + '&language=' + language, { signal: controller.signal })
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

  async function pickFiles(incoming: File[]) {
    if (saving || reading) return;
    message = '';
    reading = true;
    try {
      files.push(...await prepareMediaFiles(files, incoming));
    } catch (e) {
      message = e instanceof Error ? e.message : 'Could not open these files.';
    } finally {
      reading = false;
    }
  }

  function position(index: number) {
    return episodes ? episodes.positions[index] ?? '?' : start + index;
  }

  function fileTitle(row: MediaFile, index: number) {
    if (!numbering) return row.title;
    return episodes || Number.isFinite(start) ? `${prefix.trim()} ${position(index)}` : prefix.trim();
  }

  async function fileItems(data: FormData, language: LanguageCode) {
    const items = [];
    for (const [i, row] of files.entries()) {
      const title = fileTitle(row, i);
      if (row.kind === 'pdf') {
        activePdf = { row, title };
        const id = await uploadPdfFile(row, language, mediaType, { title });
        items.push({ kind: 'pdf', id, title });
        activePdf = undefined;
      } else {
        data.set('file' + i, row.file);
        items.push({ kind: 'file', title });
      }
    }
    return items;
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
    const preferred = buttons?.[change === 0 ? buttons.length - 1 : change < 0 ? 0 : 1];
    const fallback =
      row?.querySelector<HTMLElement>('button:enabled') ??
      formElement.querySelector<HTMLElement>('.dropzone button, input[type=search]');
    (preferred && !preferred.disabled ? preferred : fallback)?.focus();
  }

  async function submit() {
    const edit = seed.edit;
    const reading = romanizedTitle === title.trim() ? '' : romanizedTitle;
    const titles = {
      ...(title.trim() !== edit?.title && { title: title.trim() }),
      ...(edit?.collection && englishTitle !== (edit.englishTitle ?? '') && { englishTitle }),
      ...(edit?.collection && reading !== (edit.romanizedTitle ?? '') && { romanizedTitle: reading }),
    };

    // Title-only edits use the existing permissions and leave the current series untouched.
    if (edit && (!language || !mediaChanged)) {
      if (!Object.keys(titles).length) return;
      return fetch(`/api/v1/${edit.collection ? 'collections' : 'texts'}/${edit.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(titles),
      });
    }
    if (!language) throw new Error('Choose a language.');
    const data = new FormData();
    const items = edit
      ? [{ kind: 'catalog', id: edit.id, collection: edit.collection, ...titles }]
      : mode === 'files'
        ? await fileItems(data, language)
        : mode === 'catalog'
          ? selected.map((t) => ({ kind: 'catalog', id: t.id, collection: t.collection }))
          : [{ kind: 'paste', title }];
    if (mode === 'paste') data.set('body', body);
    data.set('batch', JSON.stringify({
      language,
      mediaType,
      author: authorChanged ? author : undefined,
      seriesTitle: grouped ? series : null,
      season,
      start: grouped && !episodes ? start : 1,
      positions: episodes?.positions,
      items,
    }));
    return fetch(endpoint, { method: 'POST', body: data });
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (disabled) return;
    saving = true;
    message = '';
    try {
      const response = await submit();
      if (!response) return onClose();
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message ?? 'Could not save these titles.');
      if (seed.edit) {
        pushToast({ kind: 'success', message: 'Changes saved.' });
        onClose();
        await invalidateAll();
      } else if (language) {
        pushToast({
          kind: 'success',
          message: `Saved ${count} ${count === 1 ? 'title' : 'titles'} to ${personal ? 'your library' : 'the official catalog'}.`,
        });
        await onSave?.(language, mediaType, result.seriesTitle, result.season);
      }
    } catch (e) {
      message = e instanceof Error ? e.message : 'Could not save these titles.';
      if (mode === 'files' && files.some((row) => row.pdf)) {
        message += ' Uploaded PDFs stay in your library. Retry here to reuse them.';
      }
    } finally {
      activePdf = undefined;
      saving = false;
    }
  }
</script>

<Modal
  open
  blurBackdrop={!!seed.edit}
  title={seed.edit ? 'Edit' : seed.seriesTitle ? 'Add to series' : 'Add media'}
  width={600}
  onClose={() => {
    if (!saving) onClose();
  }}
>
  <form bind:this={formElement} id="catalog-editor" onsubmit={save}>
    <fieldset disabled={saving || reading}>
      <div class:pair={!!language && !!seed.edit}>
        {#if seed.edit}
          <label>Title <TextField bind:element={titleInput} bind:value={title} required maxlength={200} dir="auto" /></label>
        {/if}
        {#if language}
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
        {/if}
      </div>
      {#if language && isPrint(mediaType)}
        <AuthorPicker {language} bind:value={author} />
      {/if}
      {#if seed.edit?.collection}
        <CollectionTitles {title} language={language ?? seed.edit.titleLanguage ?? null} bind:englishTitle bind:romanizedTitle disabled={saving} />
      {/if}
      {#if language}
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
          <div class="pair numbered" class:seasonal={seasonal && !episodes}>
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
            {#if seasonal}
              <label>
                Season
                <input type="number" min="1" max="2147483647" step="1" placeholder="None"
                  value={season ?? ''} oninput={(event) => {
                    seasonNumber = event.currentTarget.value ? event.currentTarget.valueAsNumber : null;
                    manualStart = undefined;
                  }} />
              </label>
            {/if}
            {#if !episodes}
              <label>
                {count > 1 ? 'Start at' : 'Position'}
                <input
                  type="number"
                  min="1"
                  max={2147483647 - maxBatch}
                  step="1"
                  required
                  value={start}
                  oninput={(e) => (manualStart = e.currentTarget.valueAsNumber)}
                />
              </label>
            {/if}
          </div>
        {/if}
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
          <FileDropZone subtitles onFiles={pickFiles} hasFiles={files.length > 0} disabled={saving || reading} />
          {#if reading}
            <small role="status">Reading files…</small>
          {:else if activePdf}
            <small role="status">
              {activePdf.title}
              {#if activePdf.row.pdf} Page {activePdf.row.pdf.done} of {activePdf.row.pdf.total}{/if}
            </small>
          {/if}
          {#if grouped && files.length}
            {#if detected}
              <div class="naming">
                <span>Episode numbers</span>
                <SegmentedControl
                  label="Episode numbers"
                  options={[
                    { label: 'From filenames', value: true },
                    { label: 'Sequential', value: false },
                  ]}
                  value={useFilenames}
                  onChange={(v) => { useFilenames = v; message = ''; }}
                />
              </div>
              {#if episodes?.error}<small role="alert">{episodes.error}</small>{/if}
            {/if}
            <div class="naming">
              <SegmentedControl
                label="File titles"
                options={[
                  { label: 'Individual titles', value: false },
                  { label: 'Numbered titles', value: true },
                ]}
                value={numberedTitles}
                onChange={(v) => (numberedTitles = v)}
              />
              {#if numberedTitles}
                <label>
                  Prefix
                  <!-- Reserve a space and up to ten digits within the 200-character title limit. -->
                  <TextField bind:value={prefix} dir="auto" required maxlength={189} />
                </label>
              {/if}
            </div>
          {/if}
        {:else if mode === 'paste'}
          <label>Title <TextField bind:value={title} required maxlength={200} /></label>
          <label>Text <textarea rows="6" dir="auto" bind:value={body} required></textarea></label>
        {:else}
          <TextField
            type="search"
            aria-label="Find a title"
            bind:value={search}
            placeholder={personal ? 'Search your titles' : 'Search official titles'}
          />
          <div class="chooser">
            {#each choices as choice (choice.id)}
              <button
                type="button"
                onclick={() => selectTitle(choice)}
                disabled={count >= maxBatch}
              >
                <span>+ {choice.title}</span>
                <small>{mediaLabels[choice.mediaType][0]} {choice.seriesTitle ?? ''}
                  {#if choice.season && choice.seriesPosition}{episodeLabel(choice.season, choice.seriesPosition)}{/if}</small>
              </button>
            {:else}
              <small>{loading ? 'Loading…' : 'No matching titles.'}</small>
            {/each}
          </div>
        {/if}
        {#if mode !== 'paste' && count}
          <div class="order">
            {#each mode === 'files' ? files : selected as row, i (row)}
              {@const rowTitle = 'file' in row ? fileTitle(row, i) : row.title}
              <div class="item" class:fixed={!!episodes}>
                {#if numbering && 'file' in row}
                  <span class="preview" dir="auto">
                    {rowTitle}
                    <small dir="auto">{row.file.name}</small>
                  </span>
                {:else}
                  <small>{grouped ? position(i) : i + 1}</small>
                  {#if 'file' in row}
                    <TextField
                      aria-label={`Title for ${row.file.name}`}
                      bind:value={row.title}
                      required
                      maxlength={200}
                    />
                  {:else}
                    <span>{row.title}{#if row.season && row.seriesPosition} <small>{episodeLabel(row.season, row.seriesPosition)}</small>{/if}</span>
                  {/if}
                {/if}
                {#if !episodes}
                  <Button
                    aria-label={`Move ${rowTitle} up`}
                    disabled={!i}
                    onclick={() => move(i, -1)}>↑<Tooltip label="Move up" /></Button
                  >
                  <Button
                    aria-label={`Move ${rowTitle} down`}
                    disabled={i === count - 1}
                    onclick={() => move(i, 1)}>↓<Tooltip label="Move down" /></Button
                  >
                {/if}
                <Button aria-label={`Remove ${rowTitle}`} onclick={() => move(i, 0)}>×<Tooltip label="Remove" /></Button>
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
      {disabled}
    >
      {saving
        ? 'Saving…'
        : mode === 'catalog'
          ? 'Save'
          : `${personal ? 'Add' : 'Publish'} ${count || ''} ${count === 1 ? 'title' : 'titles'}`}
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
    grid-template-columns: minmax(0, 1fr) max(6.5rem, 32%);
    gap: 0.75rem;
  }
  .pair label {
    grid-template-rows: auto 1fr;
  }
  .numbered {
    grid-template-columns: minmax(0, 1fr) 6rem;
  }
  .seasonal {
    grid-template-columns: minmax(0, 1fr) 6rem 6rem;
  }
  .naming {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    align-items: center;
    gap: 0.75rem;
  }
  .naming label {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
  }
  .preview {
    grid-column: 1 / 3;
  }
  .preview small {
    display: block;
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
  .item.fixed {
    grid-template-columns: auto minmax(0, 1fr) auto;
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
  span {
    overflow-wrap: anywhere;
  }
  [role='alert'] {
    overflow-wrap: anywhere;
    color: var(--err);
  }
  @media (width < 540px) {
    .pair :global(input),
    select,
    .naming :global(input[type=text]) {
      min-height: var(--touch-target);
    }
  }
  @media (width < 460px) {
    .numbered {
      grid-template-columns: minmax(0, 1fr) 4.5rem;
    }
    .seasonal {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .seasonal label:first-child {
      grid-column: 1 / -1;
    }
    .item:not(.fixed) :global(input),
    .item:not(.fixed) > span {
      grid-column: 2 / -1;
    }
    .item:not(.fixed) > .preview {
      grid-column: 1 / -1;
    }
    .item:not(.fixed) :global(button:first-of-type) {
      grid-column: 3;
    }
    .item :global(button) {
      min-height: var(--touch-target);
      min-width: var(--touch-target);
    }
  }
</style>
