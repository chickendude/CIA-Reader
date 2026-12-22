<script lang="ts" generics="Value extends string | boolean">
  const defaultName = $props.id();
  let {
    name = defaultName,
    label,
    options,
    value,
    onChange,
    onClear,
  }: {
    name?: string;
    label: string;
    options: readonly { value: Value; label: string; title?: string }[];
    value: Value | null;
    onChange: (value: Value) => void;
    onClear?: () => void;
  } = $props();
</script>

<div class="segments" role={onClear ? 'group' : 'radiogroup'} aria-label={label}>
  {#each options as option (option.value)}
    {#if onClear}
      <button
        type="button"
        title={option.title}
        aria-label={option.title}
        aria-pressed={value === option.value}
        onclick={() => value === option.value ? onClear() : onChange(option.value)}
      >{option.label}</button>
    {:else}
      <label>
        <input
          type="radio"
          {name}
          value={String(option.value)}
          checked={value === option.value}
          onchange={() => onChange(option.value)}
        />
        <span>{option.label}</span>
      </label>
    {/if}
  {/each}
</div>

<style>
  .segments {
    display: flex;
    background: var(--card-2, var(--color-bg));
    border: 1px solid var(--card-edge, var(--color-border));
    border-radius: 6px;
    overflow: hidden;
  }
  label {
    position: relative;
    display: flex;
    flex: 1;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  span,
  button {
    flex: 1;
    text-align: center;
    padding: 0.4rem 0.55rem;
    font-size: 0.78rem;
    color: var(--ink-2, var(--color-fg));
  }
  button {
    flex: 1 0 auto;
    min-width: 2rem;
    white-space: nowrap;
    font-family: inherit;
    background: transparent;
    border: 0;
    cursor: pointer;
  }
  input:checked + span,
  button[aria-pressed='true'] {
    background: var(
      --accent-soft,
      color-mix(in oklch, var(--accent, var(--color-accent)) 18%, transparent)
    );
    color: var(--ink, var(--color-fg));
    font-weight: 600;
  }
  @media (hover: hover) {
    input:hover:not(:disabled) + span,
    button:hover:not(:disabled) {
      background: color-mix(in oklch, var(--accent, var(--color-accent)) 12%, var(--card, var(--color-bg)));
    }
    input:checked:hover:not(:disabled) + span,
    button[aria-pressed='true']:hover:not(:disabled) {
      background: color-mix(in oklch, var(--accent, var(--color-accent)) 25%, var(--card, var(--color-bg)));
    }
  }
  input:focus-visible + span,
  button:focus-visible {
    outline: 2px solid var(--accent, var(--color-accent));
    outline-offset: -2px;
  }
  input:disabled,
  button:disabled {
    cursor: default;
  }
</style>
