<script lang="ts">
  import { enhance } from '$app/forms';
  import Button from '$lib/components/input/Button.svelte';
  import TextField from '$lib/components/input/TextField.svelte';
  import PageLayout from '$lib/components/shell/PageLayout.svelte';
  import PageTitle from '$lib/components/shell/PageTitle.svelte';
  import '$lib/styles/auth.css';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const emailError = $derived(form?.message ?? form?.errors?.email);
  const title = $derived(data.received ? 'Signup request received' : 'Create account');
</script>

<svelte:head>
  <title>{title} | Parhiba</title>
</svelte:head>

{#snippet heading()}
  <PageTitle>{title}</PageTitle>
{/snippet}

<PageLayout {heading}>
  <div class="page-auth">
    <header>{@render heading()}</header>

    <div class="auth-panel">
      {#if data.received}
        <Button href={data.next} variant="primary">Continue</Button>
      {:else}
        <form method="post" use:enhance>
          <div class="field">
            <label for="email">Email</label>
            <TextField
              id="email"
              type="email"
              name="email"
              autocomplete="email"
              required
              maxlength={254}
              value={form?.values?.email ?? ''}
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? 'email-error' : undefined}
            />
            {#if emailError}
              <p id="email-error" role="alert">{emailError}</p>
            {/if}
          </div>
          <div class="field">
            <div class="field-heading">
              <label for="password">Password</label>
              <span class="hint" id="password-hint">At least 10 characters</span>
            </div>
            <TextField
              id="password"
              type="password"
              name="password"
              autocomplete="new-password"
              required
              minlength={10}
              aria-invalid={form?.errors?.password ? true : undefined}
              aria-describedby={form?.errors?.password ? 'password-error' : 'password-hint'}
            />
            {#if form?.errors?.password}
              <p id="password-error" role="alert">{form.errors.password}</p>
            {/if}
          </div>
          <div class="field">
            <label for="displayName">Display name <span class="hint">(optional)</span></label>
            <TextField
              id="displayName"
              name="displayName"
              autocomplete="nickname"
              maxlength={80}
              value={form?.values?.displayName ?? ''}
              aria-invalid={form?.errors?.displayName ? true : undefined}
              aria-describedby={form?.errors?.displayName ? 'display-name-error' : undefined}
            />
            {#if form?.errors?.displayName}
              <p id="display-name-error" role="alert">{form.errors.displayName}</p>
            {/if}
          </div>
          <div hidden inert>
            <label>
              Reading interests
              <input
                type="text"
                name="interests"
                tabindex="-1"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                data-form-type="other"
              />
            </label>
          </div>
          <Button type="submit" variant="primary">Create account</Button>
        </form>

        <footer>
          <span>Already have an account?</span>
          <Button href={`/login?next=${encodeURIComponent(data.next)}`}>Sign in</Button>
        </footer>
      {/if}
    </div>
  </div>
</PageLayout>

<style>
  .field-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
  }
  .hint {
    font-size: var(--font-size-xs);
    font-weight: 400;
    color: var(--ink-2);
  }
  p { margin: 0; font-weight: 400; }
</style>
