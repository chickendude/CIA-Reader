<script lang="ts">
  import { untrack } from 'svelte';
  import type { LanguageCode } from '@ciareader/shared-types';
  import { localTitle, maxRomanizedTitle } from '$lib/library/romanize-title';
  import TextField from '$lib/components/input/TextField.svelte';

  let {
    title, language,
    englishTitle = $bindable(''),
    romanizedTitle = $bindable(''),
    disabled = false,
  }: {
    title: string;
    language: LanguageCode | null;
    englishTitle: string;
    romanizedTitle: string;
    disabled?: boolean;
  } = $props();
  // Preserve a saved spelling on open. Recompute only when the source changes.
  let initial = true;
  let pending: AbortController | undefined;
  $effect(() => {
    const source = title.trim();
    const code = language;
    const keep = initial && untrack(() => !!romanizedTitle);
    initial = false;
    if (keep || !code) return;
    const reading = localTitle(code, source);
    romanizedTitle = reading ?? '';
    if (!source || reading !== undefined) return;
    const controller = new AbortController();
    pending = controller;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/v1/collections/romanize', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: source, language: code }), signal: controller.signal,
        });
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted) romanizedTitle = result.romanizedTitle ?? '';
      } catch {
        // Saving retries generation when a preview was unavailable.
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });
</script>

<div class="titles">
  <label>
    English title
    <TextField bind:value={englishTitle} {disabled} maxlength={200} placeholder="Optional" />
  </label>
  <label>
    Romanized title
    <TextField bind:value={romanizedTitle} {disabled} maxlength={maxRomanizedTitle}
      oninput={() => pending?.abort()} placeholder="Automatic" />
  </label>
</div>

<style>
  .titles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: var(--space-3);
  }
  label {
    display: grid;
    min-width: 0;
    gap: var(--space-2);
    font-size: var(--font-size-sm);
    font-weight: 500;
  }
  label :global(input) { font-weight: 400; }
  @media (width < 540px) {
    label :global(input) { min-height: var(--touch-target); }
  }
</style>
