<script lang="ts">
  import { russianNumberReading } from '$lib/text/russian-numbers';
  import { supportsContextReview } from '$lib/dictionary/context-review';
  import { lemmaGrammar } from '$lib/dictionary/grammar';
  import EnglishLoanFlag from '$lib/components/dictionary/EnglishLoanFlag.svelte';
  import DefinitionMeanings from './DefinitionMeanings.svelte';
  import BookFrequency from './BookFrequency.svelte';
  import PosPill from './PosPill.svelte';
  import { LANGUAGES, type LanguageCode } from '@ciareader/shared-types';
  import {
    looksLikeNumberToken,
    type ServerToken,
    type ServerNumberLanguageForm,
  } from './types.js';
  import { portal } from '$lib/components/overlay/portal.js';
  import { placeWordPreview, type AnchorRect } from '$lib/components/overlay/tooltip-position.js';

  interface Props {
    token: ServerToken;
    anchorRect: AnchorRect;
    /** Reading language — drives which spelled-out form the tooltip
     *  surfaces for digit-only NUM tokens. The side panel
     *  shows all three; the tooltip is meant to be glanceable, so it
     *  only shows the one matching the text being read. Optional for
     *  backward-compat with callers that haven't been updated yet —
     *  when absent, number tokens fall back to the empty-state copy. */
    language?: LanguageCode;
    onClose?: () => void;
  }

  let { token, anchorRect, language, onClose }: Props = $props();
  const contextCandidates = $derived.by(() => {
    const primary = {
      lemmaId: token.lemmaId, headword: token.headword ?? token.surface, pos: token.pos ?? '',
      ...lemmaGrammar(token),
      englishLoan: token.englishLoan,
      glossDefault: token.glossDefault, personalGloss: token.personalGloss, selectedBy: token.selectedBy,
    };
    if (token.correctedByViewer) return [primary];
    const all = [primary, ...token.candidates];
    const selected = all.filter(candidate => candidate.selectedBy);
    return selected.length ? selected : all;
  });

  const numberForm = $derived.by<ServerNumberLanguageForm | null>(() => {
    if (language === 'ru' && (token.numberForms || looksLikeNumberToken(token.surface))) {
      const spelled = russianNumberReading(token.surface, token.numberForms?.value);
      return spelled ? { spelled, romanized: '' } : null;
    }
    if (!token.numberForms) return null;

    switch (language) {
      case 'hi': return token.numberForms.hi;
      case 'mr': return token.numberForms.mr;
      case 'or': return token.numberForms.odia;
      case 'eu': return token.numberForms.eu;
      default: return null;
    }
  });

  // legacy data fallback. The chapter was processed before the
  // worker started writing number_forms, so we have no spelled-out
  // payload — but we can at least recognize the surface as a number
  // and stop the tooltip from claiming "No translations" / "No
  // dictionary match", which is misleading.
  const isLegacyNumber = $derived(
    !token.numberForms && looksLikeNumberToken(token.surface),
  );

  const entry = $derived(supportsContextReview(language) && token.lemmaId ? contextCandidates[0] : token);
  const dictionaryWord = $derived(entry?.headword);
  let headwordReading = $state<string | null>(null);
  $effect(() => {
    const id = entry?.lemmaId;
    const headword = dictionaryWord;
    headwordReading = null;
    if (!id || !headword || !language || !LANGUAGES[language].defaultRomanization ||
        token.numberForms || isLegacyNumber || (headword === token.surface && token.romanization)) return;

    const controller = new AbortController();
    // Moving the pointer across a line can briefly preview several words.
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/lemmas/${id}/reading`, { signal: controller.signal });
        if (!res.ok) return;
        const reading = await res.json();
        if (!controller.signal.aborted && reading.headword === headword) headwordReading = reading.romanization;
      } catch {
        // The definition is still available if the reading lookup fails.
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });
  let contextTokenId = $state<string | null>(null);
  $effect(() => {
    if (contextTokenId !== token.id) contextTokenId = null;
  });
  const canToggleForm = $derived(!!dictionaryWord && dictionaryWord !== token.surface && !token.numberForms && !isLegacyNumber);
  const shownWord = $derived(contextTokenId === token.id || !canToggleForm ? token.surface : dictionaryWord);

  const shownReading = $derived(shownWord === token.surface
    ? token.romanization || (shownWord === dictionaryWord ? headwordReading : null)
    : headwordReading);

  let content: HTMLDivElement | null = $state(null);
  let measured = $state({ width: 240, height: 80, scrollable: false });
  let viewport = $state({ width: 1024, height: 768 });
  const placement = $derived(placeWordPreview(anchorRect, measured.width, measured.height, viewport));

  $effect(() => {
    if (!content) return;
    const node = content;
    const measure = () => {
      // The visible height may already be capped by the previous placement.
      measured = {
        width: node.offsetWidth,
        height: node.scrollHeight,
        scrollable: node.scrollHeight > node.clientHeight,
      };
    };
    const resize = () => {
      viewport = {
        width: window.visualViewport?.width ?? window.innerWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
      };
    };
    resize();
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
    };
  });

  $effect(() => {
    // Moving directly between words can reuse the same scroll container.
    if (content && token.id) content.scrollTop = 0;
  });
</script>

<div
  class="tip"
  class:below={placement.flipped}
  data-word-preview
  role="presentation"
  data-tooltip-boundary
  onpointerleave={(event) => { if (event.pointerType !== 'touch') onClose?.(); }}
  use:portal
  style:top="{placement.edge}px"
  style:left="{placement.left}px"
>
  <!-- Only overflowing previews need a tab stop for keyboard scrolling. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    role="group"
    aria-label="Word preview"
    bind:this={content}
    class="tip-content"
    style:max-height="min(70vh, {placement.maxHeight}px)"
    tabindex={measured.scrollable ? 0 : undefined}
  >
    <div class="tip-title">
      <div class="tip-head">
        {#if canToggleForm}
          <button
            type="button"
            class="tip-w"
            lang={language}
            title={contextTokenId === token.id ? 'Show dictionary form' : 'Show form in text'}
            onclick={() => { contextTokenId = contextTokenId === token.id ? null : token.id; }}
          >{shownWord}</button>
        {:else}
          <span class="tip-w" lang={language}>{shownWord}</span>
        {/if}
        {#if !supportsContextReview(language) && token.englishLoan}<EnglishLoanFlag />{/if}
        {#if shownReading && !token.numberForms && !isLegacyNumber}
          <span class="tip-roman">{shownReading}</span>
        {/if}
      </div>
      {#if token.bookFrequency != null}
        <BookFrequency count={token.bookFrequency} preview />
      {/if}
    </div>
    {#if numberForm}
      <div class="tip-def">
        {numberForm.spelled}
        {#if numberForm.romanized}
          <span class="tip-roman num-roman">{numberForm.romanized}</span>
        {/if}
      </div>
    {:else if token.numberForms || isLegacyNumber}
      <div class="tip-def empty" data-testid="legacy-number">Number</div>
    {:else if supportsContextReview(language) && token.lemmaId}
      {#each contextCandidates as candidate (candidate.lemmaId)}
        <section class="tip-candidate" data-lemma-id={candidate.lemmaId}>
          <div class="tip-head">{#if candidate.headword !== dictionaryWord}<span class="tip-w">{candidate.headword}</span>{/if}{#if candidate.pos}<PosPill pos={candidate.pos} grammar={candidate} />{/if}{#if candidate.englishLoan}<EnglishLoanFlag />{/if}</div>
          {#if candidate.personalGloss || candidate.glossDefault}
            <div class="tip-def"><DefinitionMeanings text={candidate.personalGloss || candidate.glossDefault || ''} /></div>
          {:else}
            <div class="tip-def empty">No translations</div>
          {/if}
        </section>
      {/each}
    {:else if token.isOov && !token.personalGloss}
      <!-- Show the reader's translation even when the dictionary has no match. -->
      <div class="tip-def empty">No dictionary match</div>
    {:else if token.personalGloss}
      <div class="tip-def" data-testid="tip-personal">
        <DefinitionMeanings text={token.personalGloss} />
      </div>
    {:else if token.glossDefault}
      <div class="tip-def"><DefinitionMeanings text={token.glossDefault} /></div>
    {:else}
      <div class="tip-def empty">No translations</div>
    {/if}
  </div>
</div>

<style>
  .tip {
    position: fixed;
    /* Above the side panel (z-index 40) so the tooltip shows even when
     * the user is hovering a word that lives under where the panel
     * sits — which is most of the right half of the reader. */
    z-index: 50;
  }
  .tip:not(.below) {
    transform: translateY(-100%);
  }
  /* Keep the pointer in the preview while it crosses the gap from the word. */
  .tip::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    top: calc(100% - 1px);
    height: 9px;
  }
  .tip.below::after {
    top: -8px;
  }
  .tip-content {
    background: var(--ink, #1f1a14);
    color: var(--paper, #fdfaf3);
    border-radius: 8px;
    padding: 0.55rem 0.75rem;
    font-size: 0.78rem;
    font-family: var(--font-sans, system-ui, sans-serif);
    max-width: min(28rem, calc(100vw - 24px));
    box-sizing: border-box;
    overflow-y: auto;
    overscroll-behavior-y: contain;
    pointer-events: auto;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
    line-height: 1.4;
    animation: fade-in 120ms ease-out;
  }
  .tip-title {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .tip-title .tip-head {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .tip-head {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    margin-bottom: 0.25rem;
    flex-wrap: wrap;
  }
  .tip-candidate + .tip-candidate {
    border-top: 1px solid color-mix(in oklch, var(--paper, #fdfaf3) 20%, transparent);
    margin-top: 0.6rem;
    padding-top: 0.6rem;
  }
  .tip-w {
    font-family: var(--font-serif-dev, var(--font-serif, serif));
    font-size: 1rem;
    line-height: 1.1;
  }
  button.tip-w {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
    overflow-wrap: anywhere;
    text-align: start;
  }
  button.tip-w:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
  .tip-roman {
    font-family: var(--font-mono-display, var(--font-mono, monospace));
    font-size: 0.7rem;
    color: color-mix(in oklch, var(--paper, #fdfaf3) 70%, transparent);
    flex-shrink: 0;
  }
  .tip-def {
    color: color-mix(in oklch, var(--paper, #fdfaf3) 88%, transparent);
    font-size: 0.78rem;
    line-height: 1.35;
  }
  /* small romanization stripe inside the gloss row for
   * number tokens. Same colour ramp as the head romanization. */
  .num-roman {
    margin-left: 0.45rem;
  }
  /* italic "no match" / "no translations" copy. */
  .tip-def.empty {
    color: color-mix(in oklch, var(--paper, #fdfaf3) 65%, transparent);
    font-style: italic;
  }
  @keyframes fade-in {
    from {
      opacity: 0;
      transform: translateY(2px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tip {
      animation: none;
    }
  }
</style>
