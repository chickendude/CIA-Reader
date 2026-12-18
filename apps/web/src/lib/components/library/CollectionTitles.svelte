<script lang="ts">
  import TextField from '$lib/components/input/TextField.svelte';

  let {
    englishTitle = $bindable(''),
    romanizedTitle = $bindable(''),
    disabled = false,
  }: {
    englishTitle: string;
    romanizedTitle: string;
    disabled?: boolean;
  } = $props();
</script>

<div class="titles">
  <label>
    English title
    <TextField bind:value={englishTitle} {disabled} maxlength={200} placeholder="Optional" />
  </label>
  <label>
    Romanized title
    <TextField bind:value={romanizedTitle} {disabled} maxlength={200} placeholder="Optional" />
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
