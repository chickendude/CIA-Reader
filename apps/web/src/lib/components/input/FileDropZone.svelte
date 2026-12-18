<script lang="ts">
  import { onMount } from 'svelte';
  import { on } from 'svelte/events';
  import Button from './Button.svelte';

  let { onFiles, hasFiles, disabled = false, subtitles = false }: {
    onFiles: (files: File[]) => void;
    hasFiles: boolean;
    disabled?: boolean;
    subtitles?: boolean;
  } = $props();

  let picker: HTMLInputElement;
  let dragDepth = $state(0);

  function receive(files: FileList | null) {
    if (!disabled && files?.length) onFiles(Array.from(files));
  }

  // Keep the whole form droppable, including the queue after adding a file.
  onMount(() => {
    const form = picker.form!;
    const listeners = [
      on(form, 'dragenter', (event) => {
        if (event.dataTransfer?.types.includes('Files')) dragDepth++;
      }),
      on(form, 'dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); }),
      on(form, 'dragover', (event) => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
      }),
      on(form, 'drop', (event) => {
        dragDepth = 0;
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        receive(event.dataTransfer.files);
      }),
    ];
    return () => listeners.forEach((remove) => remove());
  });
</script>

<input
  hidden type="file" multiple {disabled} bind:this={picker}
  accept={subtitles ? '.txt,.epub,.zip,.pdf,.srt,.vtt' : '.txt,.epub,.zip,.pdf'}
  onchange={() => {
    receive(picker.files);
    picker.value = '';
  }}
/>
<div class="dropzone" class:dragging={dragDepth > 0} role="region" aria-label="File drop zone">
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 4v12M7 9l5-5 5 5M4 17v3h16v-3" />
  </svg>
  <div>
    <strong>Drop files here</strong>
    <span class="muted">TXT, EPUB, ZIP or PDF</span>
  </div>
  <Button {disabled} onclick={() => picker.click()}>{hasFiles ? 'Add files' : 'Choose files'}</Button>
</div>

<style>
  .dropzone {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-6);
    background: var(--card);
    border: 1px dashed var(--ink-4);
    border-radius: var(--radius-xl);
  }
  .dropzone.dragging {
    background: var(--accent-soft);
    border-color: var(--accent);
    border-style: solid;
  }
  .dropzone svg { color: var(--accent); }
  .dropzone div { margin-right: auto; }
  strong { display: block; font: 600 var(--font-size-lg)/1.5 var(--font-serif); }
  .muted { color: var(--ink-2); font-size: 0.8rem; font-weight: 400; }
  @media (width < 540px) {
    .dropzone { flex-direction: column; text-align: center; gap: var(--space-2); padding: var(--space-4); }
    .dropzone div { margin: 0; }
    .dropzone :global(button) { min-height: var(--touch-target); }
  }
</style>
