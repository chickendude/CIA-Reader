<script lang="ts">
  import { goto } from '$app/navigation';
  import { onDestroy, untrack } from 'svelte';
  import FileDropZone from '$lib/components/input/FileDropZone.svelte';
  import Button from '$lib/components/input/Button.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import AuthorPicker from '$lib/components/library/AuthorPicker.svelte';
  import { isPrint, type Author, mediaGroups, mediaLabels, type MediaType } from '$lib/library/media';
  import { loadPdf, type LoadedPdf } from '$lib/pdf/render-client';
  import { createDestination, prepareFile, submitUpload, uploadFile, type UploadFile } from './upload-client';
  import CollectionPicker from './CollectionPicker.svelte';
  import type { PageProps } from './$types';

  let { data, form }: Pick<PageProps, 'data' | 'form'> = $props();
  const { pushToast } = getToastStore();
  type CollectionChoice = PageProps['data']['collections'][number];
  let selection = $state(untrack(() => data.collections.find((c) => c.id === data.parentCollectionId)));
  let created = $state<CollectionChoice>();
  // A collection suggests a type until the user makes an explicit choice.
  let chosenType = $state<MediaType>();
  const mediaType = $derived(chosenType ?? selection?.mediaType ?? 'book');
  let author = $state<Author | null>(null);
  const showAuthor = $derived(isPrint(mediaType) && !selection?.chapterBook);
  const credit = $derived(showAuthor ? author ?? undefined : undefined);
  let title = $state(untrack(() => form?.values?.title ?? ''));
  let body = $state(untrack(() => form?.values?.body ?? ''));
  let error = $state(untrack(() => form?.message ?? ''));
  let rejected = $state<string[]>([]);
  let files = $state<UploadFile[]>([]);
  let busy = $state(false);
  let active = $state<UploadFile>();
  let disposed = false;
  onDestroy(() => { disposed = true; });

  const single = $derived(files.length === 1 ? files[0] : undefined);
  const batch = $derived(files.length > 1);
  const completed = $derived(files.filter((f) => f.uploaded).length);
  // A PDF already has a saved type as soon as its first page starts.
  const uploadStarted = $derived(completed > 0 || files.some((file) => file.pdf));
  const pending = $derived(files.length - completed);
  const text = $derived(single?.kind === 'txt' ? single.body ?? '' : body);
  const bytes = $derived(new TextEncoder().encode(text).byteLength);
  const limit = $derived(single ? data.limits.maxTxtBytes : data.limits.maxPasteBytes);
  const editingText = $derived(!files.length || single?.kind === 'txt');
  const retry = $derived(files.some((f) => f.error));

  let preview = $state.raw<LoadedPdf | null>(null);
  let reading = $state(false);
  let readError = $state('');

  // A single TXT stays editable. In a batch, read each file only when its
  // turn comes so large selections do not fill memory with text and PDFs.
  $effect(() => {
    const entry = single;
    preview = null;
    readError = '';
    reading = false;
    if (!entry || entry.uploaded || (entry.kind !== 'txt' && entry.kind !== 'pdf')) return;
    let cancelled = false;
    let loaded: LoadedPdf | undefined;
    reading = true;
    async function read(item: UploadFile) {
      try {
        if (item.kind === 'txt') {
          item.body ??= await item.file.text();
        } else {
          loaded = await loadPdf(item.file);
          if (cancelled) {
            await loaded.doc.loadingTask.destroy();
            return;
          }
          preview = loaded;
          item.useTextLayer ??= loaded.hasTextLayer && !loaded.isScanned;
        }
      } catch {
        if (!cancelled) readError = `Could not read ${item.file.name}.`;
      } finally {
        if (!cancelled) reading = false;
      }
    }
    untrack(() => void read(entry));
    return () => {
      cancelled = true;
      void loaded?.doc.loadingTask.destroy();
    };
  });

  function fileSize(bytes: number) {
    if (bytes < 1000) return `${bytes} B`;
    const size = bytes >= 1_000_000 ? bytes / 1_000_000 : bytes / 1000;
    return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${bytes >= 1_000_000 ? 'MB' : 'KB'}`;
  }

  function addFiles(selection: File[]) {
    if (busy) return;
    const useTitle = !files.length && selection.length === 1 && title.trim();
    rejected = [];
    error = '';
    for (const file of selection) {
      try {
        const entry = prepareFile(file, data.limits);
        if (useTitle) entry.title = title;
        files.push(entry);
      } catch (e) {
        rejected.push((e as Error).message);
      }
    }
  }

  function remove(entry: UploadFile) {
    files = files.filter((item) => item !== entry);
    error = '';
  }

  function treatAsPaste(entry: UploadFile) {
    title = entry.title;
    body = entry.body ?? '';
    remove(entry);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || reading || readError) return;
    if (!data.user?.emailVerified) {
      error = 'Please verify your email before uploading. Check your inbox for the verification link.';
      return;
    }
    if (batch && !selection) return;
    busy = true;
    error = '';
    try {
      const language = data.selectedLanguage;
      if (selection && !selection.id) {
        const id = await createDestination({ ...selection, mediaType }, language);
        if (disposed) return;
        created = { ...selection, mediaType, id };
        selection = created;
      }
      const destination = selection?.id ?? '';
      let location = '';
      if (!files.length) {
        const payload = new FormData();
        payload.set('title', title);
        payload.set('language', language);
        payload.set('mediaType', mediaType);
        payload.set('body', body);
        if (destination) payload.set('collectionId', destination);
        location = await submitUpload('paste', payload, credit);
      } else {
        // Stop on failure so retrying or skipping keeps the displayed order.
        for (const entry of files) {
          if (disposed) return;
          if (entry.uploaded) continue;
          active = entry;
          entry.error = undefined;
          location = await uploadFile(entry, language, mediaType, destination, preview, credit);
          entry.uploaded = true;
          active = undefined;
        }
      }
      if (disposed) return;
      pushToast({
        kind: 'success',
        message: batch ? `Uploaded ${files.length} files.` : 'Upload complete.',
      });
      await goto(location, { invalidateAll: true });
    } catch (e) {
      const message = (e as Error).message || 'Upload failed. Please try again.';
      if (active) active.error = message;
      else error = message;
    } finally {
      active = undefined;
      busy = false;
    }
  }
</script>

<form
  method="post" action="?/paste" enctype="multipart/form-data"
  onsubmit={submit}
>
  <input type="hidden" name="language" value={data.selectedLanguage} />
  <fieldset disabled={busy}>
    <FileDropZone onFiles={addFiles} hasFiles={files.length > 0} disabled={busy} />
    {#each rejected as message}
      <p role="alert">{message}</p>
    {/each}

    <div class="destination">
      <CollectionPicker language={data.selectedLanguage}
        collections={created ? [created, ...data.collections] : data.collections}
        bind:selection required={batch} disabled={busy || uploadStarted}
      />
      <label>
        Media type
        <select
          name="mediaType"
          bind:value={() => mediaType, (value) => { chosenType = value; }}
          disabled={uploadStarted}
        >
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

    {#if showAuthor}
      <AuthorPicker language={data.selectedLanguage} bind:value={author} disabled={uploadStarted} />
    {/if}

    {#if !files.length}
      <label>
        Title
        <TextField name="title" dir="auto" bind:value={title} maxlength={data.limits.maxTitleLength} pattern=".*\S.*" required />
      </label>
    {:else}
      <div class="queue">
        {#each files as entry, index (entry)}
          <div class="file">
            <div class="row">
              <span class="filename" dir="auto">{entry.file.name}</span>
              <span class="muted">{fileSize(entry.file.size)}</span>
              {#if entry.uploaded}
                <span class="done">Uploaded</span>
              {:else}
                <Button variant="text" aria-label={`Remove ${entry.file.name}`} onclick={() => remove(entry)}>Remove</Button>
              {/if}
            </div>
            {#if !entry.uploaded}
              <TextField dir="auto" aria-label={batch ? `Title for ${entry.file.name}` : 'Title'}
                bind:value={entry.title} maxlength={data.limits.maxTitleLength} pattern=".*\S.*" required
                placeholder="Title" disabled={!!entry.pdf} />
              {#if entry === active}
                <div role="status" class="muted">
                  {#if entry.pdf}
                    Page {entry.pdf.done} of {entry.pdf.total}
                    <progress max={entry.pdf.total} value={entry.pdf.done}></progress>
                  {:else}
                    Uploading file {index + 1} of {files.length}…
                  {/if}
                </div>
              {/if}
              {#if entry.error}<p role="alert">{entry.error}</p>{/if}
            {/if}
          </div>
        {/each}
      </div>
    {/if}

    {#if reading}
      <span class="muted" role="status">Reading file…</span>
    {:else if readError}
      <p role="alert">{readError}</p>
    {:else if editingText && !single?.uploaded}
      <label>
        {single ? 'Text' : 'Paste text'}
        {#if single}
          <textarea dir="auto" rows="9" bind:value={single.body} required></textarea>
        {:else}
          <textarea name="body" dir="auto" rows="9" bind:value={body} required></textarea>
        {/if}
      </label>
      <div class="counter">
        {#if single}
          <Button variant="text" onclick={() => single && treatAsPaste(single)}>Treat as paste</Button>
        {/if}
        <span class="muted" class:over={bytes > limit}>
          {bytes.toLocaleString()} / {limit.toLocaleString()} bytes
        </span>
      </div>
    {:else if single && preview && !single.uploaded}
      <div class="pdf">
        <span>{preview.numPages} {preview.numPages === 1 ? 'page' : 'pages'}{preview.isScanned ? ' (scanned)' : ''}</span>
        {#if preview.hasTextLayer && !single.pdf}
          <SegmentedControl label="Text source" options={[
            { label: 'Built-in text', value: true }, { label: 'OCR', value: false },
          ]} value={!!single.useTextLayer} onChange={(value) => { if (single) single.useTextLayer = value; }} />
        {:else}
          <span>{single.useTextLayer ? 'Built-in text' : 'OCR'}</span>
        {/if}
      </div>
    {/if}
  </fieldset>

  {#if error}<p role="alert">{error}</p>{/if}
  <footer>
    {#if completed && selection?.id && !busy}
      <Button href={`/collections/${selection.id}`}>View collection</Button>
    {/if}
    {#if !files.length || pending || busy}
      <Button type="submit" variant="primary" aria-busy={busy}
        disabled={busy || reading || !!readError || (editingText && bytes > limit)}>
        {#if busy}
          {batch ? `Uploading ${Math.min(completed + 1, files.length)} of ${files.length}…` : 'Uploading…'}
        {:else if retry}
          Retry upload
        {:else if batch}
          Upload {pending} {pending === 1 ? 'file' : 'files'}
        {:else if single}
          Upload {single.kind.toUpperCase()}
        {:else}
          Upload text
        {/if}
      </Button>
    {/if}
  </footer>
</form>

<style>
  form, fieldset, label, .file {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    font-size: var(--font-size-sm);
  }
  form { padding-top: var(--space-3); }
  fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
  label, .file { gap: var(--space-2); }
  label { font-weight: 500; }
  label :global(input) { font-weight: 400; }
  .destination {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 10rem;
    gap: var(--space-4);
    align-items: start;
  }
  .row, .pdf, footer {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .muted { color: var(--ink-2); font-size: 0.8rem; font-weight: 400; }
  select, textarea {
    width: 100%;
    min-width: 0;
    min-height: 2.25rem;
    padding: 0.4rem 0.65rem;
    background: var(--card);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: 7px;
    font: inherit;
    font-weight: 400;
  }
  select:focus, textarea:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  textarea { font: var(--font-size-md)/1.6 var(--font-serif); resize: vertical; }
  .counter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    margin-top: calc(-1 * var(--space-2));
    font-variant-numeric: tabular-nums;
  }
  .counter span { margin-left: auto; }
  .queue { border-block: 1px solid var(--rule); }
  .file { padding-block: var(--space-3); }
  .file + .file { border-top: 1px solid var(--rule); }
  .filename { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: 500; }
  .done { color: var(--green); font-size: 0.8rem; }
  .pdf, footer { flex-wrap: wrap; }
  .pdf { justify-content: space-between; }
  footer { justify-content: flex-end; }
  progress { accent-color: var(--accent); width: 100%; }
  [role='alert'], .over {
    margin: 0;
    color: var(--rose);
    overflow-wrap: anywhere;
  }
  @media (max-width: 539px) {
    form { padding-top: 0; }
    .row { gap: var(--space-2); }
    .row .muted { display: none; }
    .destination { grid-template-columns: minmax(0, 1fr); }
    select, form :global(input[type='text']), form :global(button) { min-height: var(--touch-target); }
  }
</style>
