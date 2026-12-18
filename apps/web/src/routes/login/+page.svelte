<script lang="ts">
  import { enhance } from '$app/forms';
  import { untrack } from 'svelte';
  import Button from '$lib/components/input/Button.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import ActionConfirmation from '$lib/components/toast/ActionConfirmation.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  const methods = [
    { value: 'signin', label: 'Password' },
    { value: 'magic', label: 'Email link' },
  ] as const;
  const next = $derived(encodeURIComponent(data.next));
  let method = $state(untrack(() => form?.section ?? (data.authError ? 'magic' : 'signin')));
  let email = $state(untrack(() => form?.values?.email ?? ''));
</script>

<svelte:head>
  <title>Sign in | Parhiba</title>
</svelte:head>

{#snippet heading()}
  <PageTitle>{data.alreadySignedIn && data.authError ? 'Link expired' : 'Sign in'}</PageTitle>
{/snippet}

<PageLayout {heading}>
  <div class="page-auth">
    <header>{@render heading()}</header>

    {#if data.authError}
      <p role="alert">{data.authError}</p>
    {/if}
    {#if data.alreadySignedIn}
      <Button href="/library">Go to library</Button>
    {:else}
      <div class="panel">
        <div class="methods">
          <SegmentedControl
            label="Sign-in method"
            options={methods}
            value={method}
            onChange={(value) => (method = value)}
          />
        </div>

        {#each methods as option (option.value)}
          <form
            method="post"
            action={`?/${option.value}&next=${next}`}
            class:inactive={method !== option.value}
            use:enhance
          >
            <label>
              Email
              <TextField type="email" name="email" autocomplete="email" required bind:value={email} />
            </label>
            {#if option.value === 'signin'}
              <label>
                Password
                <TextField type="password" name="password" autocomplete="current-password" required />
              </label>
            {/if}
            {#if form?.section === option.value && !form.ok}
              <p role="alert">{form.message}</p>
            {/if}
            <Button type="submit" variant="primary">
              {option.value === 'signin' ? 'Sign in' : 'Email me a link'}
            </Button>
          </form>
        {/each}

        <footer>
          <span>New to Parhiba?</span>
          <Button href={`/register?next=${next}`}>Create an account</Button>
        </footer>
      </div>

      {#if form?.ok}
        <ActionConfirmation result={form} message={form.message} />
      {/if}
    {/if}
  </div>
</PageLayout>

<style>
  .page-auth {
    font-size: var(--font-size-sm);
  }
  .panel, form, label {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
  }
  .panel {
    padding: clamp(var(--space-4), 3vw, var(--space-6));
    background: var(--card);
    border: 1px solid var(--card-edge);
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-1);
  }
  @media (min-width: 960px) {
    header { margin-bottom: var(--space-5); }
  }
  label {
    gap: var(--space-2);
    font-weight: 500;
  }
  label :global(input) { font-weight: 400; }
  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding-top: var(--space-4);
    border-top: 1px solid var(--rule);
    color: var(--ink-2);
  }
  [role='alert'] {
    margin: 0;
    color: var(--rose);
    overflow-wrap: anywhere;
  }
  .page-auth > [role='alert'] { margin-bottom: var(--space-4); }
  .inactive { display: none; }
  /* Without scripting, both forms work independently of the method switch. */
  @media (scripting: none) {
    .methods { display: none; }
    .inactive { display: grid; }
  }
  @media (width < 960px) {
    label :global(input) { font-size: var(--font-size-md); }
    .panel :global(:is(input, button, a)) { min-height: var(--touch-target); }
    .methods :global(span) { padding-block: var(--space-3); }
  }
  @media (width < 380px) {
    footer { flex-direction: column; align-items: stretch; text-align: center; }
  }
</style>
