<script lang="ts">
  import type { Author } from '$lib/library/media';

  let { author, language }: { author?: Author | null; language: string } = $props();
</script>

{#if author}
  <div class="byline">
    <bdi lang={language}>{author.name}</bdi>
    {#if author.englishName !== author.name}<bdi lang="en">({author.englishName})</bdi>{/if}
  </div>
{/if}

<style>
  .byline { font-size: 0.9rem; color: var(--ink-2); overflow-wrap: anywhere; }
</style>
