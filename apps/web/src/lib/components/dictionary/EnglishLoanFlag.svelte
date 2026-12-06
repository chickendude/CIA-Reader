<script lang="ts">
  const id = $props.id();
  let button: HTMLButtonElement;
  let open = $state(false);

  function position(label: HTMLElement) {
    label.showPopover?.();
    const anchor = button.getBoundingClientRect();
    const left = Math.max(4, Math.min(anchor.left, window.innerWidth - label.offsetWidth - 4));
    const below = anchor.bottom + 4;
    label.style.left = left + 'px';
    label.style.top = (below + label.offsetHeight <= window.innerHeight
      ? below : anchor.top - label.offsetHeight - 4) + 'px';
  }

  $effect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!event.composedPath().includes(button)) open = false;
    }
    function close() { open = false; }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    }
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  });
</script>

<button type="button" class="loan-flag" bind:this={button} aria-label="English loan"
  aria-describedby={open ? id : undefined}
  onpointerenter={(e) => { if (e.pointerType === 'mouse') open = true; }}
  onpointerleave={(e) => { if (e.pointerType === 'mouse') open = false; }}
  onfocus={() => { if (button.matches(':focus-visible')) open = true; }}
  onblur={() => open = false}
  onclick={() => open = true}>
  <img src="/british-flag.svg" alt="" width="18" height="9" />
</button>
{#if open}
  <span {id} class="loan-label" role="tooltip" popover="manual" use:position>English loan</span>
{/if}

<style>
  .loan-flag {
    display: inline-grid;
    place-items: center;
    vertical-align: middle;
    width: 28px;
    height: 28px;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
  }
  .loan-flag:focus-visible { outline: 2px solid var(--accent); }
  .loan-flag img { border-radius: 1px; }
  .loan-label {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0.3rem 0.55rem;
    border: 1px solid var(--rule);
    border-radius: 4px;
    color: var(--paper);
    background: var(--ink);
    font: 500 0.8rem/1.4 var(--font-sans, sans-serif);
    white-space: nowrap;
    pointer-events: none;
  }
</style>
