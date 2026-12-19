<script lang="ts">
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { LANGUAGES } from '@ciareader/shared-types';
  import Button from '$lib/components/input/Button.svelte';
  import type { PageProps } from './$types';

  let { account, action }: {
    account: NonNullable<PageProps['data']['accounts']>[number];
    action: string;
  } = $props();

  const choices = Object.values(LANGUAGES).sort((a, b) => a.displayName.localeCompare(b.displayName));
  let role = $state(untrack(() => account.role));
  let languages = $state(untrack(() => [...account.languages]));
  let saving = $state(false);
  let expanded = $state(false);
  let message = $state('');
  const changed = $derived(role !== account.role || (role === 'curator' &&
    (languages.length !== account.languages.length || languages.some(code => !account.languages.includes(code)))));

  function cancel() {
    role = account.role;
    languages = [...account.languages];
    message = '';
  }
</script>

<form method="post" {action} aria-label={'Permissions for ' + account.email} use:enhance={() => {
  saving = true;
  message = '';
  return async ({ result, update }) => {
    if (result.type === 'failure' || result.type === 'error') {
      saving = false;
      message = result.type === 'failure' ? String(result.data?.message) : 'Could not save permissions.';
      return;
    }
    await update({ reset: false });
    saving = false;
  };
}}>
  <input type="hidden" name="user" value={account.id} />
  <input type="hidden" name="previousRole" value={account.role} />
  {#each account.languages as code (code)}
    <input type="hidden" name="previousLanguage" value={code} />
  {/each}
  <select name="role" aria-label={'Role for ' + account.email} bind:value={role} disabled={saving}
    onchange={event => { expanded = event.currentTarget.value === 'curator'; message = ''; }}>
    <option value="user">User</option>
    <option value="curator">Curator</option>
    <option value="staff">Staff</option>
    <option value="admin">Admin</option>
  </select>
  {#if role === 'curator'}
    <details bind:open={expanded}>
      <summary>Languages ({languages.length})</summary>
      <fieldset disabled={saving}>
        <legend>Dictionary editing</legend>
        {#each choices as language (language.code)}
          <label>
            <input type="checkbox" name="language" value={language.code} bind:group={languages} />
            {language.displayName}
          </label>
        {/each}
      </fieldset>
    </details>
  {/if}
  {#if message}<span role="alert">{message}</span>{/if}
  {#if changed}
    <div class="actions">
      <Button variant="primary" type="submit" disabled={saving}>
        {saving ? 'Saving…' : role === 'admin' ? 'Grant admin access' : 'Save'}
      </Button>
      <Button disabled={saving} onclick={cancel}>Cancel</Button>
    </div>
  {/if}
</form>

<style>
  form { display: grid; justify-items: start; gap: 0.4rem; min-width: 7rem; }
  select { width: 7rem; min-height: 2.25rem; padding: 0.35rem; border: 1px solid var(--rule); border-radius: 7px; background: var(--card); color: var(--ink); font: inherit; }
  summary { cursor: pointer; white-space: nowrap; color: var(--ink-2); }
  fieldset { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0 0.6rem; margin: 0.5rem 0 0; padding: 0; border: 0; }
  legend { color: var(--ink-2); padding: 0; }
  label { display: flex; gap: 0.35rem; align-items: center; min-height: 2rem; cursor: pointer; white-space: nowrap; }
  input { margin: 0; width: 1rem; height: 1rem; accent-color: var(--accent); }
  .actions { display: flex; gap: 0.4rem; flex-wrap: wrap; min-width: 9rem; }
  [role='alert'] { color: var(--danger, var(--ink)); max-width: 14rem; }
  @media (max-width: 959.98px) {
    label, select, summary { min-height: var(--touch-target); }
    summary { line-height: var(--touch-target); }
  }
</style>
