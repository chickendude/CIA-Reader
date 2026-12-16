<script lang="ts">
  import type { Snippet } from 'svelte';
  import { placeTooltip } from './tooltip-position.js';

  interface Props {
    label: string;
    children: Snippet;
    class?: string;
    [key: `data-${string}`]: string | undefined;
  }

  const id = $props.id();
  // Like Button, this forwards attributes to a native control and is never a custom element.
  // svelte-ignore custom_element_props_identifier
  let { label, children, ...attributes }: Props = $props();
  let trigger: HTMLButtonElement;
  let tip: HTMLElement;
  let open = $state(false);

  function close() {
    open = false;
  }

  $effect(() => {
    if (!open) return;
    // Use the top layer to avoid clipping inside scrollable panels.
    tip.showPopover?.();
    const button = trigger.getBoundingClientRect();
    // A parent can reserve its whole height while the tooltip stays centered on the trigger.
    const bounds = trigger.closest('[data-tooltip-boundary]')?.getBoundingClientRect() ?? button;
    const anchor = {
      left: button.left, right: button.right, width: button.width,
      top: bounds.top, bottom: bounds.bottom, height: bounds.height,
    };
    const position = placeTooltip(anchor, tip.offsetWidth, tip.offsetHeight, {
      width: window.visualViewport?.width ?? window.innerWidth,
      height: window.visualViewport?.height ?? window.innerHeight,
    });
    tip.style.left = position.left + 'px';
    tip.style.top = position.top + 'px';

    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    }
    function outside(event: PointerEvent) {
      if (!event.composedPath().includes(trigger)) close();
    }
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      tip.hidePopover?.();
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  });
</script>

<button
  bind:this={trigger}
  type="button"
  {...attributes}
  aria-describedby={open ? id : undefined}
  aria-label={label}
  onpointerenter={(event) => { if (event.pointerType !== 'touch') open = true; }}
  onpointerleave={(event) => { if (event.pointerType !== 'touch') close(); }}
  onfocus={() => { if (trigger.matches(':focus-visible')) open = true; }}
  onblur={close}
  onclick={() => open = true}
>
  {@render children()}
  <span bind:this={tip} {id} role="tooltip" popover="manual" hidden={!open}>{label}</span>
</button>

<style>
  button {
    background: transparent;
    border: 0;
    color: inherit;
    font: inherit;
    padding: 0;
    max-width: 100%;
    text-align: start;
    cursor: help;
  }
  button:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
  [role='tooltip'] {
    position: fixed;
    inset: auto;
    margin: 0;
    width: max-content;
    max-width: min(16rem, 80vw);
    padding: 0.35rem 0.55rem;
    background: var(--ink);
    color: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 6px;
    font: 500 0.8rem/1.35 var(--font-sans, sans-serif);
    text-transform: none;
    white-space: normal;
    letter-spacing: normal;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
    pointer-events: none;
  }
</style>
