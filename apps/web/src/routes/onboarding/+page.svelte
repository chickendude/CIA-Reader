<script lang="ts">
  import Button from '$lib/components/input/Button.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import { enhance } from '$app/forms';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  // Initial selection copied from the loader once; the user's bind:group
  // picks then own the truth. Wrapping the initializer in a function avoids
  // Svelte's "state references another $state only at init" warning.
  let selectedLanguage = $state<string>(((): string => data.languages[0]?.code ?? 'hi')());
</script>

<svelte:head>
  <title>Welcome | Parhiba</title>
</svelte:head>

{#snippet heading()}
  <PageTitle>Welcome to CIA Reader</PageTitle>
{/snippet}

<PageLayout {heading}>
<div class="page page-form">
  {@render heading()}
  <form method="POST" use:enhance>
    <fieldset>
      <legend>Which language are you learning?</legend>
      <div class="choices">
        {#each data.languages as lang}
          <label class="choice" class:selected={selectedLanguage === lang.code}>
            <input
              type="radio"
              name="language"
              value={lang.code}
              bind:group={selectedLanguage}
            />
            <span class="native">{lang.nativeName}</span>
            <span class="meta">{lang.displayName}</span>
          </label>
        {/each}
      </div>
    </fieldset>

    <div><Button type="submit" variant="primary">Get started</Button></div>
    {#if form && !form.ok}
      <p class="err" role="alert">{form.message}</p>
    {/if}
  </form>
</div>
</PageLayout>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 0;
  }
  legend {
    font-size: var(--font-size-sm);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--color-fg-muted);
    margin-bottom: 0.5rem;
  }
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: 0.5rem;
  }
  .choice {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 1rem;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    cursor: pointer;
    min-height: var(--touch-target);
  }
  .choice input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .choice:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .choice.selected {
    border-color: var(--color-accent);
    background: var(--color-surface-2);
  }
  .choice .native {
    font-size: 1.2rem;
  }
  .meta {
    color: var(--color-fg-muted);
    font-size: var(--font-size-sm);
  }
  .err {
    color: var(--color-danger);
    margin: 0;
  }
</style>
