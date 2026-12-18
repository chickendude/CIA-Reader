<script lang="ts">
  import { enhance } from '$app/forms';
  import { untrack } from 'svelte';
  import Button from '$lib/components/input/Button.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import ActionConfirmation from '$lib/components/toast/ActionConfirmation.svelte';
  import '$lib/styles/auth.css';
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
      <div class="auth-panel">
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
  .page-auth > [role='alert'] { margin-bottom: var(--space-4); }
  .inactive { display: none; }
  /* Without scripting, both forms work independently of the method switch. */
  @media (scripting: none) {
    .methods { display: none; }
    .inactive { display: grid; }
  }
  @media (width < 960px) {
    .methods :global(span) { padding-block: var(--space-3); }
  }
</style>
