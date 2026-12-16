<!--
  Part-of-speech abbreviation with the full name on hover or keyboard focus.
-->
<script lang="ts">
  import Tooltip from '$lib/components/overlay/Tooltip.svelte';
  import { grammarLabel, type LemmaGrammar } from '$lib/dictionary/grammar';
  import { posAbbr, posFullName } from './pos-labels.js';

  interface Props {
    pos: string;
    grammar?: LemmaGrammar;
    class?: string;
  }

  let { pos, grammar, class: extraClass = '' }: Props = $props();

  const abbr = $derived(posAbbr(pos));
  const label = $derived(grammar && grammarLabel(grammar));
  const fullName = $derived([posFullName(pos), grammar && grammarLabel(grammar, true)].filter(Boolean).join(', '));
</script>

<Tooltip
  class="pos-pill {extraClass}"
  data-testid="pos-pill"
  label={fullName}
  data-pos={pos}
>
  <span class="pos-abbr">{label ? abbr + ' ' + label : abbr}</span>
</Tooltip>

<style>
  .pos-abbr {
    display: block;
    font-family: var(--font-mono-display, var(--font-mono, monospace));
    font-size: 0.7rem;
    line-height: 1.35;
    text-transform: lowercase;
    letter-spacing: 0.02em;
    font-weight: 400;
    color: color-mix(in srgb, currentColor 75%, transparent);
  }
</style>
