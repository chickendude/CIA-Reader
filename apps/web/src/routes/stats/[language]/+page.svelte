<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { onMount } from 'svelte';
  import ReadingActivity from './ReadingActivity.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  onMount(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone !== data.timeZone) {
      void invalidateAll();
    }
    const refresh = () => { if (!document.hidden) void invalidateAll(); };
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(refresh, midnight.getTime() - Date.now() + 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  });
</script>

<svelte:head>
  <title>Stats | Parhiba</title>
</svelte:head>

{#snippet heading()}
  <PageTitle>Stats</PageTitle>
{/snippet}

<PageLayout {heading}>
  {@render heading()}

  <ReadingActivity
    days={data.activity}
    today={data.today}
    known={data.stats.knownCount}
    viewKey={data.viewKey}
    view={data.view}
  />

  <!-- Hide phrase statistics until the reader has encountered a phrase in this language. -->
  {#if data.stats.encounteredPhrasesCount > 0 || data.stats.knownPhrasesCount > 0 || data.stats.learningPhrasesCount > 0}
    <section class="ls-totals" data-testid="phrase-stats">
      <h2 class="ls-totals-h">Phrases</h2>
      <div class="ls-tile">
        <div class="ls-tile-n">{data.stats.knownPhrasesCount.toLocaleString()}</div>
        <div class="ls-tile-l">Known phrases</div>
      </div>
      <div class="ls-tile">
        <div class="ls-tile-n">{data.stats.learningPhrasesCount.toLocaleString()}</div>
        <div class="ls-tile-l">Learning</div>
      </div>
      <div class="ls-tile">
        <div class="ls-tile-n">{data.stats.encounteredPhrasesCount.toLocaleString()}</div>
        <div class="ls-tile-l">Phrases seen in your texts</div>
      </div>
      <div class="ls-tile">
        <div class="ls-tile-n">{data.stats.ignoredPhrasesCount.toLocaleString()}</div>
        <div class="ls-tile-l">Ignored phrases</div>
      </div>
    </section>
  {/if}
</PageLayout>

<style>
  .ls-totals {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    gap: 0.75rem;
    margin-bottom: 1.75rem;
  }
  .ls-totals-h {
    grid-column: 1 / -1;
    margin: 0;
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-3, var(--color-fg-muted));
  }
  @media (max-width: 640px) {
    .ls-totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  .ls-tile {
    background: var(--card, var(--color-bg));
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 10px;
    padding: 0.85rem 1rem;
  }
  .ls-tile-n {
    font-family: var(--font-mono-display, var(--font-mono));
    font-feature-settings: 'tnum';
    font-size: 1.5rem;
    color: var(--ink, var(--color-fg));
  }
  .ls-tile-l {
    color: var(--ink-3, var(--color-fg-muted));
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-top: 0.2rem;
  }
</style>
