<script lang="ts">
  import Button from '$lib/components/input/Button.svelte';
  import MediaMark from '$lib/components/library/MediaMark.svelte';
  import { mediaLabels, mediaTypes, type MediaType } from '$lib/library/media';

  let { items, value, onChange }: {
    items: { mediaType: MediaType }[];
    value?: MediaType;
    onChange: (type: MediaType | undefined) => void;
  } = $props();
  const available = $derived(mediaTypes.filter(type => items.some(item => item.mediaType === type)));
</script>

{#if available.length > 1 || value}
  <div role="group" aria-label="Media type">
    {#each available as type}
      {@const name = mediaLabels[type][1]}
      <Button variant="text" aria-label={name} title={name} aria-pressed={value === type}
        onclick={() => onChange(value === type ? undefined : type)}>
        <MediaMark compact {type} />
      </Button>
    {/each}
  </div>
{/if}

<style>
  div { display: flex; gap: .25rem; flex-wrap: wrap; }
  div :global(button) {
    position: relative;
    padding: .15rem;
    min-height: 2.1rem;
    width: 2.1rem;
    background: transparent;
    border: none;
  }
  div :global(button[aria-pressed='true'])::after {
    content: '';
    position: absolute;
    inset: auto .35rem 0;
    height: 2px;
    background: var(--accent);
  }
</style>
