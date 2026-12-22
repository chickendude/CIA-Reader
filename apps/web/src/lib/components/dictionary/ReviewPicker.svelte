<script lang="ts">
  import SearchableSelect from '$lib/components/input/SearchableSelect.svelte';
  import MediaMark from '$lib/components/library/MediaMark.svelte';
  import { mediaLabels, type MediaType } from '$lib/library/media';

  type Choice = { id: string; label: string; mediaType: MediaType };
  let { label, value, choices, placeholder, clearLabel, onChange }: {
    label: string;
    value: string;
    choices: Choice[];
    placeholder?: string;
    clearLabel?: string;
    onChange: (value: string) => void;
  } = $props();
  const options = $derived(choices.map(({ id, label, mediaType }) => ({ value: id, label, mediaType })));
</script>

<SearchableSelect {label} {value} {options} {placeholder} {clearLabel} {onChange}>
  {#snippet icon(option)}
    {@const name = mediaLabels[option.mediaType][0]}
    <div role="img" aria-label={name} title={name}><MediaMark compact type={option.mediaType} /></div>
  {/snippet}
</SearchableSelect>
