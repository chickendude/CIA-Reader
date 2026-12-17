<!--
  Sheet overlay.

  Slides up from the bottom on narrow viewports (<960px) and in from
  the right on wide viewports (>=960px). Designed for the reader's
  side-panel, the lang-picker, and any other
  contextual surface that wants to feel like a panel rather than a
  modal dialog.

  Esc and backdrop-click close. Focus is trapped while open. Body
  scroll is locked.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { activateFocusTrap, type FocusTrap } from './focus-trap.js';
  import { portal } from './portal.js';
  import { lockScroll } from './scroll-lock.js';
  import { attachKeyboardInsetTracker } from '$lib/components/reader/keyboard-inset.js';

  interface Props {
    open: boolean;
    onClose: () => void;
    title?: string;
    /** Sheet width on >=960px. Bottom-sheet on <960px ignores this. */
    width?: number;
    sideShadow?: string;
    /** Sheet maximum height as a CSS length on <960px (bottom mode). */
    maxHeight?: string;
    /** When `false`, the backdrop captures clicks (so clicking outside
     *  still closes the sheet) but stays transparent — no dim, no
     *  blur. The reader's word side-panel uses this so the surrounding
     *  paragraph remains readable while a word is locked. */
    dimmed?: boolean;
    header?: Snippet;
    children?: Snippet;
    footer?: Snippet;
  }

  let {
    open,
    onClose,
    title = '',
    width = 380,
    sideShadow,
    maxHeight = '85dvh',
    dimmed = true,
    header,
    children,
    footer,
  }: Props = $props();

  let panelEl: HTMLDivElement | null = $state(null);
  let trap: FocusTrap | null = null;
  let releaseScroll: (() => void) | null = null;
  // Track soft-keyboard inset so the bottom sheet on mobile
  // lifts above the keyboard when an input inside it gains focus.
  // 0 on desktop / when no keyboard is visible.
  let kbInsetPx = $state(0);

  // Modal-ish behaviour (focus trap + body-scroll lock) only kicks in
  // for dimmed sheets. Undimmed sheets are contextual side panels —
  // the page behind stays interactive, so trapping focus inside the
  // sheet or freezing the scroll position would actively get in the
  // user's way.
  $effect(() => {
    if (!open || !dimmed) {
      trap?.deactivate();
      trap = null;
      releaseScroll?.();
      releaseScroll = null;
      kbInsetPx = 0;
      return;
    }
    if (!panelEl) return;
    trap = activateFocusTrap(panelEl);
    releaseScroll = lockScroll();
    const detachKb = attachKeyboardInsetTracker((px) => (kbInsetPx = px));
    return () => {
      trap?.deactivate();
      trap = null;
      releaseScroll?.();
      releaseScroll = null;
      detachKb();
    };
  });

  function onBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) onClose();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  }
</script>

{#if open}
  <div
    use:portal
    class="sheet-back"
    class:dimmed
    role="presentation"
    onclick={onBackdropClick}
    onkeydown={onKeydown}
  >
    <div
      bind:this={panelEl}
      class="sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? 'sheet-title' : undefined}
      style:--sheet-width="{width}px"
      style:--sheet-side-shadow={sideShadow}
      style:--sheet-max-height={maxHeight}
      style:--sheet-kb-inset="{kbInsetPx}px"
    >
      {#if title}
        <header class="sheet-h">
          <h3 id="sheet-title">{title}</h3>
          <button
            type="button"
            class="close"
            aria-label="Close"
            onclick={onClose}
          >
            ×
          </button>
        </header>
      {/if}
      {@render header?.()}
      <div class="sheet-body" class:has-header={!!header}>
        {#if children}{@render children()}{/if}
      </div>
      {@render footer?.()}
    </div>
  </div>
{/if}

<style>
  .sheet-back {
    position: fixed;
    inset: 0;
    z-index: 40;
    /* Undimmed: events pass straight through to the page behind so
     * hover tooltips on the reader still fire while the sheet is
     * locked open. The .sheet itself opts back into pointer events.
     * Dimmed sheets keep the modal contract (backdrop catches
     * outside clicks → close). */
    pointer-events: none;
  }
  .sheet-back.dimmed {
    background: rgba(20, 16, 10, 0.42);
    backdrop-filter: blur(4px);
    pointer-events: auto;
  }
  .sheet {
    pointer-events: auto;
  }
  /* The bottom sheet on narrow viewports occludes the lower part of
   * the page even when `dimmed=false`. We still want a subtle
   * separation so the panel doesn't visually blend into the reader.
   * The sheet's own .sheet shadow handles that. */
  .sheet {
    position: absolute;
    background: var(--paper, var(--color-bg));
    border: 1px solid var(--card-edge, var(--color-border));
    color: var(--ink, var(--color-fg));
    box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.18);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  /* Leave room for the on-screen keyboard when an input has focus. */
  @media (max-width: 959.98px) {
    .sheet {
      left: 0;
      right: 0;
      bottom: var(--sheet-kb-inset, 0);
      max-height: var(--sheet-max-height);
      border-radius: 14px 14px 0 0;
      animation: slide-up 220ms cubic-bezier(0.2, 0, 0, 1);
      transition: bottom 180ms ease-out;
    }
  }
  /* Side-sheet layout (desktop / wide). The reader's word panel sits
     below the page's top bar via `--reader-top-h`; pages without a
     top bar leave the variable unset and the sheet hugs the top. */
  @media (min-width: 960px) {
    .sheet {
      top: var(--reader-top-h, 0px);
      right: 0;
      bottom: 0;
      width: var(--sheet-width);
      box-shadow: var(--sheet-side-shadow, -8px 0 32px rgba(0, 0, 0, 0.18));
      border-radius: 0;
    }
    /* Slide-in only animates for modal-style (dimmed) sheets. The
       static word panel just appears in place — animating an
       always-on column would feel jittery on every reload. */
    .sheet-back.dimmed .sheet {
      animation: slide-in-right 220ms cubic-bezier(0.2, 0, 0, 1);
    }
  }
  @keyframes slide-up {
    from {
      transform: translateY(100%);
    }
    to {
      transform: translateY(0);
    }
  }
  @keyframes slide-in-right {
    from {
      transform: translateX(100%);
    }
    to {
      transform: translateX(0);
    }
  }
  .sheet-h {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.85rem 1.1rem;
    border-bottom: 1px solid var(--rule, var(--color-border));
  }
  .sheet-h h3 {
    font-family: var(--font-serif, var(--font-ui));
    font-size: 1rem;
    font-weight: 500;
    margin: 0;
  }
  .close {
    background: none;
    border: 0;
    color: var(--ink-3, var(--color-fg-muted));
    font-size: 1.5rem;
    line-height: 1;
    cursor: pointer;
    padding: 0.25rem 0.5rem;
    border-radius: 6px;
  }
  .close:hover {
    color: var(--ink, var(--color-fg));
    background: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 6%,
      transparent
    );
  }
  .sheet-body {
    flex: 1;
    overflow-y: auto;
    padding: 1.25rem 1.1rem 1.5rem;
  }

  .sheet-body.has-header {
    padding-top: 0;
  }

  /* Respect reduced-motion users — no slide animations. */
  @media (prefers-reduced-motion: reduce) {
    .sheet {
      animation: none;
    }
  }
</style>
