<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { on } from 'svelte/events';
  import { placeTooltip } from './tooltip-position.js';

  interface Props {
    label: string;
    children?: Snippet;
    id?: string;
    class?: string;
    [key: `data-${string}`]: string | undefined;
  }

  const generatedId = $props.id();
  // Like Button, this forwards attributes to a native control and is never a custom element.
  // svelte-ignore custom_element_props_identifier
  let { label, children, id = generatedId, ...attributes }: Props = $props();
  let tip: HTMLElement;
  let open = $state(false);
  let frame: number | undefined;

  function show() {
    if (children) {
      open = true;
      return;
    }
    // Let the browser finish scrolling a newly focused control into view.
    if (frame === undefined) frame = window.requestAnimationFrame(() => {
      frame = undefined;
      open = true;
    });
  }

  function close() {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    open = false;
  }

  // Without children the tooltip sits inside an existing control. A badge can
  // have a smaller hover area than the link that receives keyboard focus.
  onMount(() => {
    const trigger = tip.parentElement!;
    const control = trigger.closest('a, button') ?? trigger;
    const listeners = [
      on(trigger, 'pointerenter', (event) => { if (event.pointerType !== 'touch') show(); }),
      on(trigger, 'pointerleave', (event) => { if (event.pointerType !== 'touch') close(); }),
      on(control, 'focus', () => { if (control.matches(':focus-visible')) show(); }),
      on(control, 'blur', close),
    ];
    if (!children) listeners.push(on(control, 'click', close));
    return () => {
      close();
      listeners.forEach((remove) => remove());
    };
  });

  $effect(() => {
    if (!open) return;
    const trigger = tip.parentElement!;
    const describe = !children && trigger.matches('button, a') && !trigger.hasAttribute('aria-describedby');
    if (describe) trigger.setAttribute('aria-describedby', id);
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
      if (describe) trigger.removeAttribute('aria-describedby');
      tip.hidePopover?.();
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  });
</script>

{#snippet popup()}
  <span bind:this={tip} {id} role="tooltip" popover="manual" hidden={!open}>{label}</span>
{/snippet}

{#if children}
  <button
    type="button"
    {...attributes}
    aria-describedby={open ? id : undefined}
    aria-label={label}
    onclick={() => open = true}
  >
    {@render children()}
    {@render popup()}
  </button>
{:else}
  {@render popup()}
{/if}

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
