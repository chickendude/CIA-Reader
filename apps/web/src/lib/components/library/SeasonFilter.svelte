<script lang="ts">
  import { seasonLabel, seasonParam } from '$lib/library/media';

  let { seasons, value, onChange }: {
    seasons: (number | null)[];
    value?: number | null;
    onChange: (value: string) => void;
  } = $props();
</script>

{#if value !== undefined || seasons.some(season => season !== null)}
  <select aria-label="Season" value={seasonParam(value)} onchange={event => onChange(event.currentTarget.value)}>
    <option value="">All seasons</option>
    {#each seasons as season}
      <option value={seasonParam(season)}>{seasonLabel(season)}</option>
    {/each}
    {#if value !== undefined && !seasons.includes(value)}
      <option value={seasonParam(value)}>{seasonLabel(value)}</option>
    {/if}
  </select>
{/if}

<style>
  select {
    max-width: 100%;
    font-size: .86rem;
    padding: .5rem;
    border: 1px solid var(--card-edge);
    border-radius: 7px;
    color: var(--ink);
    background: var(--card);
  }
  @media (pointer: coarse) {
    select { min-height: var(--touch-target); }
  }
</style>
