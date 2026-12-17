<script lang="ts">
  import '$lib/styles/settings.css';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import Button from '$lib/components/input/Button.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import type { LanguageOption } from '$lib/server/language-context.js';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import { formatWordCount } from './language-switch.js';

  type Failure = { language: string | null; message: string };
  let { managed, addable, currentLanguage, knownCounts, onSwitch, error }: {
    managed: LanguageOption[];
    addable: (LanguageOption & { hidden: boolean })[];
    currentLanguage: string | null;
    knownCounts?: ReadonlyMap<string, number>;
    onSwitch?: (code: string) => Promise<void>;
    error?: Failure;
  } = $props();

  const managerId = $props.id();
  const { pushToast } = getToastStore();
  let saving = $state(false);
  let failure = $derived(error);

  const save: SubmitFunction<{ ok: true; current?: string }, Failure> = ({ submitter, formData, cancel }) => {
    if (saving) return cancel();
    const visibility = formData.get('visibility');
    if (onSwitch) formData.set('popup', 'true');
    failure = undefined;
    saving = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'redirect') {
          await update();
        } else if (result.type === 'failure') {
          failure = result.data;
        } else if (result.type === 'error') {
          pushToast({ kind: 'error', message: 'Could not update languages.' });
        } else {
          // Refresh the switcher without applying this form to the page beneath the modal.
          const code = result.data?.current;
          if (onSwitch && code) await onSwitch(code);
          else await invalidateAll();
          if (!visibility) pushToast({ kind: 'success', message: 'Language switched.' });
        }
      } finally {
        saving = false;
        await tick();
        if (result.type === 'success' && visibility) {
          // The row moved to the other list. Keep keyboard focus on the same language.
          document.getElementById(managerId + '-' + formData.get('language'))?.focus();
        } else {
          submitter?.focus({ preventScroll: true });
        }
      }
    };
  };
</script>

{#snippet languageRow(lang: LanguageOption, action: 'Hide' | 'Restore' | 'Add')}
  {@const lastVisible = action === 'Hide' && managed.length === 1}
  {@const label = `${action} ${lang.displayName}`}
  {@const iconSize = action === 'Add' ? 18 : 16}
  <li>
    <form class="language" class:selected={lang.code === currentLanguage}
      method="POST" action="/languages/new" use:enhance={save}>
      <input type="hidden" name="language" value={lang.code} />
      <Button
        type="submit"
        variant="text"
        aria-current={lang.code === currentLanguage ? 'true' : undefined}
        aria-label="Switch to {lang.displayName}"
        disabled={saving}
      >
        <span class="names">
          <span class="native" lang={lang.code} dir="auto">{lang.nativeName}</span>
          <span class="muted small">{lang.displayName}</span>
          {#if lang.code === currentLanguage}
            <span class="small current">Current</span>
          {/if}
        </span>
        {#if knownCounts}
          <span class="small known-count" aria-describedby="{managerId}-counts">
            {formatWordCount(knownCounts, lang.code)}
          </span>
        {/if}
      </Button>
      <Button
        id="{managerId}-{lang.code}"
        type="submit"
        variant="text"
        name={action === 'Add' ? undefined : 'visibility'}
        value={action === 'Hide' ? 'hide' : 'show'}
        aria-label={label}
        title={lastVisible ? 'Keep at least one language visible.' : label}
        disabled={saving || lastVisible}
      >
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          {#if action === 'Add'}
            <path d="M12 4v16M4 12h16" />
          {:else if action === 'Hide'}
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          {:else}
            <path d="M2 2l20 20M6 6C3 8 1 12 1 12s4 8 11 8c2.3 0 4.3-.8 6-2M10 4.2C10.6 4 11.3 4 12 4c7 0 11 8 11 8s-.8 1.6-2.3 3.3M10 10a3 3 0 0 0 4 4" />
          {/if}
        </svg>
      </Button>
    </form>
    {#if failure?.language === lang.code}
      <span class="err" role="alert">{failure.message}</span>
    {/if}
  </li>
{/snippet}

<span id="{managerId}-counts" hidden>Words marked as known</span>
<div class="settings-card" class:compact={!!onSwitch}>
  {#if managed.length}
    <section class="settings-section">
      {#if !onSwitch}<h2 class="settings-h">Language menu</h2>{/if}
      <ul class="form-col language-list" aria-label="Language menu">
        {#each managed as lang (lang.code)}
          {@render languageRow(lang, 'Hide')}
        {/each}
      </ul>
    </section>
  {/if}

  {#if addable.length}
    <section class="settings-section">
      <h2 class="settings-h" id="{managerId}-add">Add a language</h2>
      <ul class="form-col language-list" aria-labelledby="{managerId}-add">
        {#each addable as lang (lang.code)}
          {@render languageRow(lang, lang.hidden ? 'Restore' : 'Add')}
        {/each}
      </ul>
    </section>
  {/if}
  {#if failure && !failure.language}
    <span class="err" role="alert">{failure.message}</span>
  {/if}
</div>

<style>
  .compact {
    background: transparent;
    box-shadow: none;
    border: 0;
    overflow: visible;
  }
  .compact .settings-section {
    grid-template-columns: minmax(0, 1fr);
    padding: 0;
    gap: 0.6rem;
  }
  .compact .settings-section + .settings-section {
    margin-top: 1rem;
    padding-top: 1rem;
    border-color: var(--rule);
  }
  .language {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.4rem;
    border-radius: 7px;
  }
  .language.selected {
    background: var(--accent-soft);
  }
  .selected .native, .selected .muted {
    color: color-mix(in oklch, var(--accent) 75%, var(--ink));
    font-weight: 700;
  }
  .language :global(button) {
    min-height: 2.25rem;
  }
  .language :global(button:first-of-type) {
    justify-content: space-between;
    text-align: left;
  }
  .language :global(button:last-of-type) {
    width: 2.25rem;
    padding: 0;
  }
  @media (max-width: 959.98px) {
    .language :global(button) {
      min-height: var(--touch-target);
    }
    .language :global(button:last-of-type) {
      width: var(--touch-target);
    }
  }
  .settings-card .language-list {
    list-style: none;
    padding: 0;
    margin: 0;
    gap: 0.3rem;
  }
  .current {
    margin-left: 0.4rem;
  }
  @media (max-width: 480px) {
    .current {
      display: none;
    }
    .names .native {
      font-size: 0.95rem;
      margin-right: 0;
    }
  }
  .known-count {
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  .names {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
