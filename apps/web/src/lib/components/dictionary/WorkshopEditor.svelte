<script lang="ts">
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import RelationEditor from './RelationEditor.svelte';
  import { genderLabels, grammarLabel, type LemmaGrammar } from '$lib/dictionary/grammar';
  import EnglishLoanFlag from '$lib/components/dictionary/EnglishLoanFlag.svelte';
  import { formatHeadwords } from '$lib/dictionary/headwords';
  import Button from '$lib/components/input/Button.svelte';
  import MeaningInput from '$lib/components/input/MeaningInput.svelte';
  import SegmentedControl from '$lib/components/input/SegmentedControl.svelte';
  import { numberedMeanings } from '$lib/dictionary/meanings';
  import { untrack, type Snippet } from 'svelte';
  import { workshop as send, WorkshopValidationError } from '$lib/dictionary/workshop-client';
  import {
    type Draft,
    type Inventory,
    type WorkshopWord as Word,
    type Match,
    type ReviewItem,
    formatAlternativeHeadwords,
    canMatchAfterPossessive,
    parseAlternativeHeadwords,
    singularOnly,
    supportsNounNumber,
  } from '$lib/dictionary/workshop';
  import { dictionaryProfile, matchesRussian } from '$lib/dictionary/profiles';
  import { preferredRussianSpelling } from '$lib/dictionary/russian-stress';
  import { getLanguage, type LanguageCode } from '@ciareader/shared-types';
  const { pushToast } = getToastStore();
  let {
    language,
    word,
    draft = $bindable(),
    working = $bindable(),
    observed,
    context,
    reviewActions,
    sheet = false,
    onsaved,
    onopen,
    ondeleted,
    onmerge,
    merging = false,
  }: {
    language: LanguageCode;
    word: Word;
    draft: Draft;
    working: boolean;
    observed: string;
    context?: ReviewItem['samples'][number]['context'];
    reviewActions?: Snippet;
    sheet?: boolean;
    onsaved: (w: Word) => void;
    onopen: (id: string | null, lemma: string, pos: string, attach?: string) => void;
    ondeleted?: () => void;
    onmerge?: (target: Match) => void;
    merging?: boolean;
  } = $props();
  const editorId = $props.id();
  const meaningId = editorId + '-meaning';
  const inflectionId = editorId + '-inflection';
  const profile = $derived(dictionaryProfile(language));
  const languageName = $derived(getLanguage(language).displayName);
  const grammar = $derived(profile.grammar[draft.pos.toUpperCase()]);
  const partsOfSpeech = $derived(Object.hasOwn(profile.partsOfSpeech, draft.pos)
    ? profile.partsOfSpeech : { ...profile.partsOfSpeech, [draft.pos]: draft.pos });
  function workshop<T>(action: string, fields: Record<string, unknown>, signal?: AbortSignal) {
    return send<T>(action, fields, signal, language);
  }
  function formError(error: unknown) {
    if (error instanceof WorkshopValidationError) return error.message;
    pushToast({ kind: 'error', message: (error as Error).message });
    return '';
  }
  let message = $state(''),
    previewError = $state(''),
    preview = $state<Record<string, string[]>>({});
  let panel = $state(''),
    search = $state(''),
    matches = $state<Match[]>([]),
    group = $state<string[]>(untrack(() => [...word.group]));
  let savedPatterns = $state<{ id: string; label: string }[]>([]);
  let savedPattern = $state('');
  let stem = $state('');
  let alternativeHeadwordsText = $state<string | null>(null);
  let otherFormsText = $state<string | null>(null);
  let addPOS = $state('VERB');
  const patterns = $derived(profile.patterns(draft.lemma, draft.pos, word.draft.paradigm, draft));
  const nounNumber = $derived(supportsNounNumber(language, draft.pos));
  const singular = $derived(nounNumber && singularOnly(draft));
  let inventory = $state<Inventory | undefined>();
  const verb = $derived(language === 'ru' && ['VERB', 'AUX'].includes(draft.pos.toUpperCase()));
  const adjective = $derived(language === 'ru' && draft.pos.toUpperCase() === 'ADJ');
  const columns = $derived.by(() => {
    if (verb) return ['Form', 'Spelling'];
    if (adjective) return ['Case', 'Masculine', 'Feminine', 'Neuter', 'Plural'];
    const slots = inventory?.slots ?? [];
    const singulars = slots.some(s => s.id.endsWith('-m-sg')) ? ['Masculine', 'Feminine'] : ['Singular'];
    return ['Case', ...singulars, ...(slots.some(s => s.id.endsWith('-pl')) ? ['Plural'] : [])];
  });
  const displayForm = $derived(language === 'ru'
    ? preferredRussianSpelling(Object.keys(preview))
    : (form: string) => form);
  const rows = $derived.by(() => {
    if (!inventory || inventory.paradigm !== draft.paradigm || inventory.lemma !== draft.lemma) return [];
    const slots = inventory.slots.map(slot => ({
      ...slot, forms: [...new Set(slot.forms.map(displayForm))],
    }));
    if (verb) return slots.map(slot => ({ name: slot.label, cells: [slot.forms], startsSuperlative: false }));
    // Declension slots are in case order, with one spelling group per visible column.
    const width = columns.length - 1;
    const rows = [];
    for (let i = 0; i < slots.length;) {
      const slot = slots[i]!;
      // The simple comparative has one spelling group across all genders and numbers.
      const count = slot.id === 'comparative' ? 1 : width;
      rows.push({
        name: slot.label.replace(/^Superlative /, '').split(' ')[0]!,
        cells: slots.slice(i, i + count).map(slot => slot.forms),
        startsSuperlative: slot.id === 'superlative-nominative-m-sg',
      });
      i += count;
    }
    return rows;
  });
  const observedIncluded = $derived.by(() => {
    if (!observed || Object.hasOwn(preview, observed)) return true;
    if (language !== 'ru') return false;
    const key = profile.spellingKey(observed);
    return Object.keys(preview).some(form => matchesRussian(key, profile.spellingKey(form)));
  });
  const extraForms = $derived.by(() => {
    const shown = new Set(rows.flatMap(row => row.cells.flat()));
    return Object.keys(preview).filter(form => displayForm(form) === form && !shown.has(form));
  });
  const split = (s: string, delim: RegExp) => [
    ...new Set(
      s
        .split(delim)
        .map((w) => w.trim().normalize('NFC'))
        .filter(Boolean),
    ),
  ];
  function updateGrammar(change: LemmaGrammar) {
    draft = { ...draft, ...change };
    identity();
  }
  function identity() {
    draft.lemma = draft.lemma.normalize('NFC');
    if (!profile.patterns(draft.lemma, draft.pos, '', draft).some((p) => p.id === draft.paradigm))
      draft.paradigm = 'invariant';
    preserveReviewedForms();
  }
  function preserveReviewedForms() {
    const inventory = draft.inventory;
    if (!inventory || (inventory.lemma === draft.lemma && inventory.pos === draft.pos && inventory.paradigm === draft.paradigm)) return;
    // A reviewed slot belongs to its original pattern. Carry its accepted spellings into the new entry.
    const reviewed = inventory.slots.filter((slot) => slot.include).flatMap((slot) => slot.forms);
    draft.other = [...new Set([...draft.other, ...reviewed])];
    draft.inventory = null;
  }
  function editOtherForms(text: string) {
    otherFormsText = text;
    draft.other = split(text, /[,\n]/u);
  }
  const previewInput = $derived(JSON.stringify({ ...draft, relations: undefined, reviewed: undefined }));
  $effect(() => {
    const d: Draft = JSON.parse(previewInput);
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      if (!d.lemma.trim()) {
        preview = {};
        inventory = undefined;
        previewError = '';
        return;
      }
      try {
        const r = await workshop<{ forms: Record<string, string[]>; inventory?: Inventory }>(
          'preview',
          { draft: d, inventory: language === 'ru' && d.paradigm !== 'invariant' },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        preview = r.forms;
        inventory = r.inventory;
        previewError = '';
      } catch (e) {
        if (!ctrl.signal.aborted) previewError = formError(e);
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  });
  $effect(() => {
    const q = search,
      p = panel,
      ctrl = new AbortController();
    const timer = setTimeout(async () => {
      if (!q || !['merge', 'attach'].includes(p)) {
        matches = [];
        return;
      }
      try {
        matches = await workshop<Match[]>('search', { query: q, limit: 18 }, ctrl.signal);
      } catch (e) {
        if (!ctrl.signal.aborted) pushToast({ kind: 'error', message: (e as Error).message });
      }
    }, 120);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  });
  $effect(() => {
    const pos = draft.pos;
    savedPatterns = [];
    savedPattern = '';
    const ctrl = new AbortController();
    workshop<{ id: string; label: string }[]>('patterns', { pos }, ctrl.signal)
      .then((rows) => { if (!ctrl.signal.aborted) savedPatterns = rows; })
      .catch((e) => { if (!ctrl.signal.aborted) pushToast({ kind: 'error', message: (e as Error).message }); });
    return () => ctrl.abort();
  });
  async function act(fn: () => Promise<void>) {
    if (working || merging) return;
    working = true;
    message = '';
    try {
      await fn();
    } catch (e) {
      message = formError(e);
    } finally {
      working = false;
    }
  }
  function save() {
    return act(async () => {
      const w = await workshop<Word>('save', { draft });
      onsaved(w);
    });
  }
  function saveMeaning() {
    if (draft.lemma.trim()) void save();
  }

  function keyboard(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      void save();
    }
  }
  function changePanel(name: string) {
    panel = panel === name ? '' : name;
    matches = [];
    if (name === 'attach' || name === 'merge') search = draft.lemma;
  }
  function applySavedPattern() {
    return act(async () => {
      const forms = await workshop<string[]>('patternForms', { id: savedPattern, stem, pos: draft.pos });
      draft.other = [...new Set([...draft.other, ...forms])];
    });
  }
  function choose(i: Match) {
    if (panel === 'attach') {
      onopen(i.id, '', i.pos, observed);
      return;
    }
    if (
      !confirm(
        'Merge the saved entry ' +
          word.draft.lemma +
          ' (' +
          word.draft.pos +
          ') into ' +
          i.lemma +
          ' (' +
          i.pos +
          ')?',
      )
    )
      return;
    onmerge?.(i);
  }
  function order(i: number, step: number) {
    const a = [...group];
    [a[i], a[i + step]] = [a[i + step]!, a[i]!];
    group = a;
  }
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(word.draft));
  const questionWord = $derived(context?.match ?? draft.lemma.trim());
  const sentence = $derived(context ? (context.before + context.match + context.after).trim() : '');
  const question = $derived(
    `Explain the ${languageName} word 【${questionWord}】 in English. Give its dictionary form, part of speech, full range of meanings, gender where relevant, and inflections.${profile.sources.length ? ' Check ' + profile.sources.map((s) => s.name).join(' or ') + ' and explain any spelling variants or disagreements between sources.' : ''}` +
      (sentence ? `\nContext: ${sentence}` : ''),
  );
</script>

<svelte:window onkeydown={keyboard} />
{#snippet attachButton()}
  <Button aria-expanded={panel === 'attach'} onclick={() => changePanel('attach')}>
    {observed ? 'Attach to existing entry' : 'Find existing entry'}
  </Button>
{/snippet}

<fieldset class="editor" disabled={working || merging}>
  {#if reviewActions}
    <div class="row review-actions">
      {@render reviewActions()}
      {@render attachButton()}
    </div>
  {/if}
  {#if word.group.length > 1}<nav aria-label="Grouped uses">
      {#each word.group as id}<Button
          aria-pressed={id === draft.id}
          onclick={() => onopen(id, '', '')}>{word.uses.find((u) => u.id === id)?.pos}</Button
        >{/each}
    </nav>{/if}
  <div class="identity">
    <label
      >Dictionary form<input
        lang={language} dir="auto"
        value={draft.lemma}
        oninput={(e) => {
          draft.lemma = e.currentTarget.value;
          identity();
          search = draft.lemma;
          panel = 'attach';
        }}
        placeholder="Search or enter a word"
      /></label
    >
    <label
      >Alternative headwords<input
        lang={language} dir="auto"
        value={alternativeHeadwordsText ?? formatAlternativeHeadwords(draft.alternatives, draft.hiddenAlternatives).join(', ')}
        oninput={(e) => {
          alternativeHeadwordsText = e.currentTarget.value;
          Object.assign(draft, parseAlternativeHeadwords(split(alternativeHeadwordsText, /[,;\n]/)));
        }}
        onblur={() => (alternativeHeadwordsText = null)}
        title="Prefix a spelling with a period to hide it from the headword list."
        placeholder="Separate with commas. Prefix hidden spellings with a period."
      /></label
    >
    <label
      >Part of speech<select
        value={draft.pos}
        onchange={(e) => {
          draft = { ...draft, pos: e.currentTarget.value };
          delete draft.singularOnly;
          const choices = profile.grammar[draft.pos.toUpperCase()];
          if (!choices?.gender) draft.gender = null;
          if (!choices?.animacy) draft.animacy = null;
          if (!choices?.aspect) draft.aspect = null;
          if (!choices?.motion) draft.motion = null;
          identity();
        }}
        >{#each Object.entries(partsOfSpeech) as [p, label]}<option value={p}>{p} ({label})</option
          >{/each}</select
      ></label
    >
    {#if grammar?.aspect}
      <label>Aspect<select bind:value={draft.aspect}>
        <option value={null}>Unspecified</option>
        {#each grammar.aspect as value}<option {value}>{value}</option>{/each}
      </select></label>
    {/if}
    {#if grammar?.motion}
      <label>Verb of motion<select bind:value={draft.motion}>
        <option value={null}>Unmarked</option>
        {#each grammar.motion as value}
          <option {value}>{value === 'unspecified' ? 'Direction unspecified' : value}</option>
        {/each}
      </select></label>
    {/if}
  </div>
  <div class="entry-options">
    {#if grammar?.gender}
      <div class="grammar">
        Gender
        <SegmentedControl
          label="Gender"
          options={grammar.gender.map(value => ({ value, label: genderLabels[value], title: value }))}
          value={draft.gender ?? null}
          onChange={gender => updateGrammar({ gender })}
          onClear={() => updateGrammar({ gender: null })}
        />
      </div>
    {/if}
    {#if grammar?.animacy}
      <div class="grammar">
        Animacy
        <SegmentedControl
          label="Animacy"
          options={grammar.animacy.map(value => ({ value, label: value }))}
          value={draft.animacy ?? null}
          onChange={animacy => updateGrammar({ animacy })}
          onClear={() => updateGrammar({ animacy: null })}
        />
      </div>
    {/if}
    <label class="check"><input type="checkbox" bind:checked={draft.loan} /> English loan</label>
    {#if draft.loan}<EnglishLoanFlag />{/if}
    {#if canMatchAfterPossessive(language, draft.lemma)}
      <label class="check"><input type="checkbox" bind:checked={draft.afterPossessivePronoun} /> Also match after possessive pronouns</label>
    {/if}
    {#if !reviewActions}{@render attachButton()}{/if}
    {#if draft.id && ondeleted}<Button onclick={() => changePanel('uses')}>POS uses</Button>{/if}
  </div>
  {#if panel === 'attach' || panel === 'merge'}
    <div class="sub">
      <label
        >{panel === 'attach' ? 'Find dictionary entry' : 'Merge saved entry into'}<input
          type="search"
          bind:value={search}
          placeholder={languageName + ' or English'}
        /></label
      >
      <div class="matches">
        {#each matches.filter((m) => m.id !== draft.id) as m}
          <Button variant="text" onclick={() => choose(m)}>
            <span class="result">{formatHeadwords(m.lemma, m.alternativeHeadwords)} <small>{m.pos} {grammarLabel(m)}</small> {numberedMeanings(m.meaning)}</span>
          </Button>
        {/each}
      </div>
    </div>
  {/if}
  {#if panel === 'uses'}<div class="sub">
      <h3>POS uses</h3>
      {#each group as id, i}<div class="row">
          {word.uses.find((u) => u.id === id)?.pos}
          {i === 0 ? '(primary)' : ''}
          <Button disabled={i === 0} onclick={() => order(i, -1)}>Move up</Button><Button
            disabled={i === group.length - 1}
            onclick={() => order(i, 1)}>Move down</Button
          >
          <Button onclick={() => (group = group.filter((m) => m !== id))}>Remove</Button>
        </div>{/each}
      {#each word.uses.filter((u) => !group.includes(u.id)) as u}<Button
          onclick={() => (group = [...group, u.id])}>Include {u.pos}</Button
        >{/each}
      <Button
        disabled={dirty}
        onclick={() =>
          act(async () =>
            onsaved(
              await workshop<Word>('group', {
                id: draft.id,
                members: group.length < 2 ? [] : group,
              }),
            ),
          )}>Save grouping</Button
      >
      <div class="row">
        <select aria-label="New use" bind:value={addPOS}
          >{#each Object.keys(partsOfSpeech) as p}<option value={p}>{p}</option>{/each}</select
        >
        <Button
          onclick={() =>
            onopen(word.uses.find((u) => u.pos === addPOS)?.id ?? null, draft.lemma, addPOS)}
          >Open or add POS use</Button
        >
      </div>
    </div>{/if}
  <div class="meaning">
    <div class="row">
      <label for={meaningId}>English meaning</label>
      {#if questionWord}
        <Button href={'https://chatgpt.com/?q=' + encodeURIComponent(question)}
          target="_blank" rel="noreferrer">Ask ChatGPT ↗</Button>
      {/if}
    </div>
    <MeaningInput id={meaningId} bind:value={draft.meaning} label="English meaning" {sheet} newlineOnEnter
      oncancel={sheet ? () => { draft.meaning = word.draft.meaning; } : undefined}
      onsave={saveMeaning} />
  </div>
  <RelationEditor {language} {word} bind:draft {onopen} />
  <fieldset id="inflection" aria-labelledby={inflectionId}>
    <legend>
      <span id={inflectionId}>Inflection pattern</span>
      {#if nounNumber && patterns.length > 1}
        <label class="check">
          <input type="checkbox" checked={singular}
            onchange={(e) => { draft = { ...draft, singularOnly: e.currentTarget.checked }; }} />
          Singular only
        </label>
      {/if}
    </legend>
    <nav class:adjective>
      {#each patterns as p}<label class="check"
          ><input type="radio" checked={draft.paradigm === p.id} name="inflection-pattern" value={p.id}
          onchange={() => { draft = { ...draft, paradigm: p.id }; preserveReviewedForms(); }} />{singular ? p.singularLabel ?? p.label : p.label}</label
        >{/each}
    </nav>
    {#if savedPatterns.length}
      <label>Saved pattern<select bind:value={savedPattern} onchange={() => (stem = draft.lemma)}>
        <option value="">Choose a pattern</option>
        {#each savedPatterns as p}<option value={p.id}>{p.label}</option>{/each}
      </select></label>
      {#if savedPattern}<div class="row">
        <label>Stem<input lang={language} dir="auto" bind:value={stem} /></label>
        <Button disabled={!stem.trim()} onclick={applySavedPattern}>Apply pattern</Button>
      </div>{/if}
    {/if}
  </fieldset>
  {#snippet spelling(f: string)}
    <Button
        disabled={f === draft.lemma || draft.alternatives.includes(f)}
        title={'Exclude ' + f}
        onclick={() => (draft.excluded = [...new Set([...draft.excluded, f])])}>{f}</Button
      >
  {/snippet}
  {#if rows.length}
    <div class="inflection-preview" class:scrollable={adjective}>
      <table aria-label={verb ? 'Conjugation' : 'Declension'} class:singular-only={!verb && columns.length === 2}
        class:family={columns.length === 4} class:adjective>
        {#snippet headings(first: string)}
          <tr class="headings">
            <th scope="col">{first}</th>
            {#each columns.slice(1) as column}<th scope="col">{column}</th>{/each}
          </tr>
        {/snippet}
        <thead>{@render headings(columns[0]!)}</thead>
        <tbody>
          {#each rows as row}
            {#if row.startsSuperlative}
              {@render headings('Superlative')}
            {/if}
            <tr>
              <th scope="row">{row.name}</th>
              {#each row.cells as forms}
                <td colspan={adjective && row.cells.length === 1 ? 4 : undefined}>
                  <div class="chips" lang="ru">
                    {#each forms as form}
                      {#if Object.hasOwn(preview, form)}{@render spelling(form)}{/if}
                    {/each}
                  </div>
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  <div class="chips" lang={language} dir="auto">
    {#each extraForms as f}{@render spelling(f)}{/each}
    {#each draft.excluded as f}<Button
        title={'Restore ' + f}
        onclick={() => (draft.excluded = draft.excluded.filter((x) => x !== f))}
        ><s>{f}</s> ↶</Button
      >{/each}
  </div>
  {#if !observedIncluded}<p>
      Observed form <strong lang={language} dir="auto">{observed}</strong>
      <Button
        onclick={() => {
          draft.other = [...new Set([...draft.other, observed])];
          draft.excluded = draft.excluded.filter((s) => profile.spellingKey(s) !== profile.spellingKey(observed));
        }}>Include form</Button
      >
    </p>{/if}
  {#if previewError}<p role="alert">{previewError}</p>{/if}
  <label>Other forms<textarea
    lang={language} dir="auto" rows="2" placeholder="Separate forms with commas"
    value={otherFormsText ?? draft.other.join(', ')}
    oninput={(e) => editOtherForms(e.currentTarget.value)}
    onblur={() => (otherFormsText = null)}
  ></textarea></label>
  <div class="save">
    <Button variant="primary" disabled={!draft.lemma.trim()} onclick={save}>Save</Button>
    {#if draft.id && onmerge}<Button
        disabled={dirty}
        title={dirty ? 'Save edits before merging' : ''}
        onclick={() => changePanel('merge')}>Merge into…</Button>
    {/if}
    {#if draft.id && ondeleted}<Button
        onclick={() => {
          if (
            confirm(
              'Delete ' + word.draft.lemma + ' (' + word.draft.pos + ') and its dictionary entry?',
            )
          )
            void act(async () => {
              await workshop('delete', { id: draft.id, version: draft.version });
              ondeleted?.();
            });
        }}>Delete entry</Button
      >{/if}
    {#if merging}<span role="status">Merging…</span>{:else if working}<span role="status">Working…</span>{:else if message}<span role="status"
        >{message}</span
      >{/if}
  </div>
</fieldset>

<style>
  fieldset.editor {
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
  }
  .entry-options,
  nav,
  .row,
  .chips,
  .save {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.55rem;
  }
  .review-actions {
    flex-wrap: nowrap;
    align-items: stretch;
    padding-bottom: 0.6rem;
    border-bottom: 1px solid var(--rule);
  }
  .meaning .row {
    justify-content: space-between;
  }
  .identity {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 0.75rem;
    margin: 1.1rem 0 0.6rem;
  }
  .entry-options {
    align-items: flex-end;
  }
  .entry-options .check {
    min-height: 2rem;
  }
  .grammar,
  label,
  legend {
    font-weight: 600;
    font-size: 0.88rem;
  }
  .grammar,
  label:not(.check) {
    display: grid;
    gap: 0.3rem;
  }
  legend {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    padding: 0;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  input,
  textarea,
  select {
    color: inherit;
    font: inherit;
    background: var(--paper);
    border: 1px solid var(--rule);
    border-radius: 0.4rem;
    padding: 0.45rem 0.6rem;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
  }
  textarea {
    width: 100%;
    resize: vertical;
  }
  input[type='radio'],
  input[type='checkbox'] {
    accent-color: var(--accent);
  }
  .meaning {
    display: grid;
    gap: 0.3rem;
    margin: 1rem 0;
  }
  .editor fieldset {
    border: 0;
    padding: 0;
    margin: 0.7rem 0;
  }
  .chips {
    margin: 0.8rem 0;
  }
  .chips :global(button) {
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .inflection-preview {
    container-type: inline-size;
  }
  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 0.88rem;
  }
  /* Keep each visible column at one third of the editor width. */
  table.singular-only {
    width: calc(200% / 3);
  }
  th, td {
    text-align: start;
    padding: 0.35rem 0.15rem;
    border-bottom: 1px solid var(--rule);
    overflow-wrap: anywhere;
  }
  td .chips {
    margin: 0;
    gap: 0.25rem;
  }
  nav.adjective {
    display: grid;
    justify-items: start;
    gap: 0.3rem;
  }
  nav.adjective .check {
    align-items: flex-start;
  }
  nav.adjective input {
    flex-shrink: 0;
  }
  /* Let the spellings determine when the table needs to scroll. Keep the case
     visible when a narrow editor can only show a few agreement columns. */
  .inflection-preview.scrollable {
    overflow-x: auto;
    scroll-padding-inline-start: 7rem;
  }
  table.adjective {
    table-layout: auto;
    border-collapse: separate;
    border-spacing: 0;
  }
  .adjective th,
  .adjective td {
    padding: 0.25rem 0.35rem;
    white-space: nowrap;
  }
  .adjective th:first-child {
    position: sticky;
    left: 0;
    background: var(--card);
    border-right: 1px solid var(--rule);
    font-weight: 600;
    z-index: 1;
  }
  .adjective .headings th {
    padding-block: 0.55rem;
    background: var(--paper-2);
    font-size: 0.82rem;
    font-weight: 600;
  }
  .adjective tbody .headings th {
    border-top: 2px solid var(--rule);
  }
  .adjective td:not([colspan]) .chips {
    flex-direction: column;
    align-items: flex-start;
  }
  .adjective td :global(button) {
    min-height: 1.95rem;
    padding: 0.2rem 0.35rem;
  }
  @media (hover: hover) {
    .adjective tbody tr:not(.headings):hover :is(th, td) {
      background: color-mix(in oklch, var(--ink) 4%, var(--card));
    }
  }
  @container (max-width: 34rem) {
    .family tr {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .family thead th:first-child {
      display: none;
    }
    .family tbody th {
      grid-column: 1 / -1;
      padding-bottom: 0;
      border: 0;
    }
    .family td :global(button) {
      padding-inline: 0.25rem;
    }
  }
  .matches {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .result {
    width: 100%;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .save {
    position: sticky;
    bottom: 0;
    padding: 0.75rem 0.25rem;
    background: var(--paper);
    border-top: 1px solid var(--rule);
    z-index: 2;
  }
  nav {
    margin: 0.5rem 0;
  }
  .sub {
    padding: 0.75rem;
    border: 1px solid var(--rule);
    border-radius: 0.5rem;
    margin: 0.5rem 0;
  }
  @media (max-width: 720px) {
    .identity {
      grid-template-columns: 1fr 1fr;
    }
    .identity label:first-child {
      grid-column: 1/-1;
    }
    .save {
      padding-bottom: max(0.7rem, env(safe-area-inset-bottom));
    }
  }
</style>
