<script lang="ts">
  import { page } from '$app/state';
  import { russianNumberReading } from '$lib/text/russian-numbers';
  import { supportsContextReview } from '$lib/dictionary/context-review';
  import RelatedWords from '$lib/components/dictionary/RelatedWords.svelte';
  import type { RelatedWord } from '$lib/dictionary/relations';
  import { grammarLabel, type LemmaGrammar } from '$lib/dictionary/grammar';
  import EnglishLoanFlag from '$lib/components/dictionary/EnglishLoanFlag.svelte';
  import { formatHeadwords } from '$lib/dictionary/headwords';
  import { getContext, untrack } from 'svelte';
  import Button from '$lib/components/input/Button.svelte';
  import { getToastStore } from '$lib/components/toast/toast-store.js';
  import { wordContext } from '$lib/dictionary/word-context';
  import ReaderDictionaryEditor from './ReaderDictionaryEditor.svelte';
  import type { WorkshopWord } from '$lib/dictionary/workshop';
  import WordMergeButtons from './WordMergeButtons.svelte';
  import Sheet from '../overlay/Sheet.svelte';
  import CorrectionModal from './CorrectionModal.svelte';
  import FeaturePill from './FeaturePill.svelte';
  import BookFrequency from './BookFrequency.svelte';
  import PosPill from './PosPill.svelte';
  import ReportTranslationModal from './ReportTranslationModal.svelte';
  import { getFeaturePills } from './feature-labels.js';
  import HindiCandidateCard from './HindiCandidateCard.svelte';
  import { numberedMeanings, serializeMeanings } from '$lib/dictionary/meanings';
  import MeaningInput from '$lib/components/input/MeaningInput.svelte';
  import DefinitionMeanings from './DefinitionMeanings.svelte';
  import EditableDefinition from './EditableDefinition.svelte';
  import DefinitionPicker from './DefinitionPicker.svelte';
  import {
    definitionLanguageName,
    HIDDEN_DEFINITION_LANGUAGES_KEY,
    parseHiddenDefinitionLanguages,
    serializeHiddenDefinitionLanguages,
    ACTIVE_REFERENCE_LANGUAGE_KEY,
    parseReferenceLanguage,
    REFERENCE_LANGUAGE_TABS,
    referenceSourceLanguage,
    type ReferenceLanguage,
  } from './definition-languages.js';
  import { browser } from '$app/environment';
  import { isIgnoredHere, readerOccurrenceIgnores } from './ignored-occurrences';
  import type { LanguageCode } from '@ciareader/shared-types';
  import { looksLikeNumberToken, type ServerToken } from './types.js';

  type Provenance =
    | { kind: 'personal'; attribution: null }
    | { kind: 'curator'; attribution: string | null }
    | { kind: 'imported'; attribution: string | null }
    | { kind: 'community'; attribution: null };

  type PublicTranslation = {
    id: string;
    source: 'official_dictionary' | 'curator' | 'user';
    submittedBy: string | null;
    body: string;
    targetLanguage: string;
    sourceAttribution: string | null;
    parentTranslationId: string | null;
    provenance: Provenance;
    voteScore: number;
    viewerVote: 'up' | 'down' | null;
    // Only ever true on rows the server sends to curators/admins — a community
    // translation a moderator has suppressed for regular readers.
    hidden: boolean;
  };

  type LemmaPayload = {
    relations?: RelatedWord[];
    studyStatus?: ServerToken['status'];
    canEdit?: boolean;
    lemma: LemmaGrammar & {
      id: string;
      headword: string;
      alternativeHeadwords?: string[];
      englishLoan?: boolean;
      romanization: string | null;
      pos: string;
      glossDefault: string | null;
    };
    translations: {
      personal: PublicTranslation[];
      official: PublicTranslation[];
      community: PublicTranslation[];
    };
    /** Distinct definition languages present across the buckets (T-… Basque
     *  dictionary). Drives the per-language filter chips. */
    definitionLanguages?: string[];
  };

  type NumberDisplay = {
    label: string;
    nativeDigits: string;
    spelled: string;
    romanized: string;
  };

  // The desktop panel also renders with no word selected. Callers may still pass anchorRect.
  let {
    token,
    chapterTokens,
    phrase = null,
    pendingSelection,
    selectionError,
    language,
    isOwner,
    isAdmin = false,
    textId = '',
    pageImage = null,
    onClose,
    onStatusChange,
    onCorrectionApplied,
    onPhraseCreated,
    onPersonalTranslationChange,
  }: {
    token: ServerToken | null;
    chapterTokens?: ServerToken[] | null;
    /** PDF image reader: the active page image, so the popup can show a
     *  crop of the clicked word (using the token's bbox) for verifying
     *  OCR against the real glyphs. Null in the text reader. */
    pageImage?: { url: string; width: number | null; height: number | null } | null;
    /** The longest phrase containing the selected word. The word keeps its own definitions. */
    phrase?: import('./types.js').ChapterPhraseSpan | null;
    /** The words the reader has selected for a new phrase but has not saved yet. */
    pendingSelection?: {
      language: LanguageCode;
      surfaces: string[];
      rangeIdx: { start: number; end: number };
    };
    /** Surface from the parent if shift-click validation
     *  failed (e.g. selection crossed a sentence boundary). */
    selectionError?: string;
    /** Selects the language and script for dictionary searches. */
    language: LanguageCode;
    anchorRect?: { top: number; left: number; bottom: number; right: number };
    isOwner: boolean;
    /** T-… Basque dictionary: gates the admin-only Elhuyar/Euskaltzaindia
     *  reference panel. Threaded from the reader loader's `isAdmin`. */
    isAdmin?: boolean;
    /** Owning text id — drives the "appears N× in this book" lookup.
     *  Optional so tests can mount without it; always supplied by the reader. */
    textId?: string;
    onClose: () => void;
    onStatusChange?: (
      lemmaId: string,
      status: 'unknown' | 'learning' | 'known' | 'ignored',
    ) => void;
    /** parent applies the new lemma to the token's render so
     *  the reader reflects the correction without a page reload. */
    onCorrectionApplied?: (tokenId: string, chosenLemmaId: string | null) => void;
    /** fired after a successful phrase-create POST so
     *  the parent can refetch chapter spans / close the popup. */
    onPhraseCreated?: (phraseId: string) => void;
    /** Fired after a personal translation is added, edited, or
     *  deleted. The parent uses it to update the chapter's hover
     *  tooltip without a full reload. `gloss` is the new primary
     *  personal translation body, or null when the viewer no longer
     *  has any. */
    onPersonalTranslationChange?: (
      lemmaId: string,
      gloss: string | null,
    ) => void;
  } = $props();

  const readerDictionary = getContext<(() => boolean) | undefined>('readerDictionary');
  const dictionaryEditor = $derived(readerDictionary?.());
  let editor = $state<{ tokenId: string; lemmaId: string | null; headword: string } | null>(null);

  const selectedTokenId = $derived(token?.id);
  const { pushToast } = getToastStore();
  const sentenceContext = $derived(token && chapterTokens && wordContext(chapterTokens, token.idx));
  let ignoringOccurrence = $state(false);
  const occurrenceIgnores = readerOccurrenceIgnores();
  const ignoredHere = $derived(token && isIgnoredHere(token, occurrenceIgnores));

  async function ignoreOccurrence() {
    if (!token || !canIgnoreOccurrence || ignoringOccurrence) return;
    const tokenId = token.id;
    const ignored = !ignoredHere;
    ignoringOccurrence = true;
    try {
      const response = await fetch(`/api/v1/tokens/${tokenId}/ignore`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ignored }),
      });
      if (!response.ok) throw new Error();
      occurrenceIgnores.set(tokenId, ignored);
    } catch {
      pushToast({ kind: 'error', message: 'Could not save this change. Try again.' });
    } finally {
      ignoringOccurrence = false;
    }
  }

  async function copySentence() {
    if (!sentenceContext) return;
    const { before, match, after } = sentenceContext;
    try {
      await navigator.clipboard.writeText((before + match + after).trim());
      pushToast({ kind: 'success', message: 'Sentence copied.' });
    } catch {
      pushToast({ kind: 'error', message: 'Could not copy the sentence.' });
    }
  }

  $effect(() => {
    // A chapter refresh can replace the token object while the same word is open.
    if (editor && editor.tokenId !== selectedTokenId) editor = null;
  });
  let savingSplit = $state(false);
  async function toggleDictionarySplit() {
    const group = token?.dictionaryGroup;
    if (!token?.chapterId || !group || savingSplit) return;
    savingSplit = true;
    try {
      const response = await fetch(`/api/v1/chapters/${token.chapterId}/dictionary-split`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ first: token.idx, last: group.last, surface: group.surface, separated: !group.separated }),
      });
      if (!response.ok) throw new Error((await response.json()).message ?? 'Could not change this grouping.');
      pushToast({ kind: 'success', message: group.separated ? 'Split undone.' : 'Words separated.' });
      mergeSaved();
    } catch (error) {
      pushToast({ kind: 'error', message: (error as Error).message });
    } finally {
      savingSplit = false;
    }
  }

  function mergeSaved() {
    window.dispatchEvent(new Event('reader-words-merged'));
    onClose();
  }

  function dictionarySaved(word: WorkshopWord) {
    const { id, lemma, meaning, pos } = word.draft;
    if (!id) return;
    editor = null;
    pushToast({ kind: 'success', message: 'Dictionary entry saved.' });
    window.dispatchEvent(new CustomEvent('reader-dictionary-saved', { detail: word.draft }));
    window.dispatchEvent(new CustomEvent('dictionary-definition-changed', {
      detail: { lemmaId: id, body: meaning },
    }));
    void selectInternalLemma({ id, headword: lemma, glossDefault: meaning, pos });
  }

  // PDF image reader: a CSS-cropped view of the clicked word straight
  // off the page image, so the reader can compare what OCR read against
  // the real glyphs and fix it via the headword search below. Pure
  // background-position sprite crop — no new asset, no fetch.
  const wordCropStyle = $derived.by<string | null>(() => {
    const b = token?.bbox;
    if (!pageImage || !b || !(b.w > 0) || !(b.h > 0)) return null;
    const bgSizeX = b.w < 1 ? 100 / b.w : 100;
    const bgSizeY = b.h < 1 ? 100 / b.h : 100;
    const posX = b.w < 1 ? (b.x / (1 - b.w)) * 100 : 0;
    const posY = b.h < 1 ? (b.y / (1 - b.h)) * 100 : 0;
    const imgW = pageImage.width || 1;
    const imgH = pageImage.height || 1;
    // Keep the crop box's aspect equal to the word region's pixel aspect
    // so the glyphs aren't stretched.
    const aspect = (b.w * imgW) / (b.h * imgH || 1);
    return (
      `background-image:url('${pageImage.url}');` +
      `background-size:${bgSizeX.toFixed(2)}% ${bgSizeY.toFixed(2)}%;` +
      `background-position:${posX.toFixed(2)}% ${posY.toFixed(2)}%;` +
      `aspect-ratio:${aspect.toFixed(4)}`
    );
  });

  // Show the new status while saving. Selecting another phrase restores its own status.
  let optimisticPhraseStatus = $state<
    'unknown' | 'learning' | 'known' | 'ignored'
  >(untrack(() => phrase?.status ?? 'unknown'));
  let phraseStatusError = $state<string | null>(null);
  $effect(() => {
    optimisticPhraseStatus = phrase?.status ?? 'unknown';
    phraseStatusError = null;
  });

  async function setPhraseStatus(
    next: 'unknown' | 'learning' | 'known' | 'ignored',
  ) {
    if (!phrase) return;
    const prev = optimisticPhraseStatus;
    optimisticPhraseStatus = next;
    phraseStatusError = null;
    try {
      const res = await fetch(`/api/v1/me/known-phrases/${phrase.phraseId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) {
        optimisticPhraseStatus = prev;
        phraseStatusError = `Could not update phrase status (${res.status})`;
      }
    } catch (e) {
      optimisticPhraseStatus = prev;
      phraseStatusError = `Network error: ${(e as Error).message}`;
    }
  }

  type PhraseTranslation = {
    id: string;
    body: string;
    targetLanguage: string;
    source: 'official_dictionary' | 'curator' | 'user';
    submittedBy: string | null;
    sourceAttribution: string | null;
  };
  let phraseTranslations = $state<PhraseTranslation[]>([]);
  let phraseTranslationsError = $state<string | null>(null);
  let phraseTranslationDraft = $state('');
  let phraseSubmitting = $state(false);
  let phraseSubmitError = $state<string | null>(null);

  $effect(() => {
    const p = phrase;
    if (!p) {
      phraseTranslations = [];
      phraseTranslationsError = null;
      phraseTranslationDraft = '';
      phraseSubmitError = null;
      return;
    }
    let cancelled = false;
    phraseTranslations = [];
    phraseTranslationsError = null;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/phrases/${p.phraseId}`);
        if (cancelled) return;
        if (res.ok) {
          const json = (await res.json()) as {
            translations: Array<PhraseTranslation>;
          };
          phraseTranslations = json.translations ?? [];
        } else {
          phraseTranslationsError = `Could not load phrase translations (${res.status})`;
        }
      } catch (e) {
        if (!cancelled) {
          phraseTranslationsError = `Network error: ${(e as Error).message}`;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  async function submitPhraseTranslation() {
    if (!phrase) return;
    const body = phraseTranslationDraft.trim();
    if (body.length === 0) return;
    phraseSubmitting = true;
    phraseSubmitError = null;
    try {
      const res = await fetch(
        `/api/v1/phrases/${phrase.phraseId}/translations`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body }),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as { translation: PhraseTranslation };
        // Optimistic prepend — server-side sort still wins on the
        // next popup open, but for the current popup session the
        // user sees their submission instantly.
        phraseTranslations = [json.translation, ...phraseTranslations];
        phraseTranslationDraft = '';
      } else {
        phraseSubmitError = `Could not add translation (${res.status})`;
      }
    } catch (e) {
      phraseSubmitError = `Network error: ${(e as Error).message}`;
    } finally {
      phraseSubmitting = false;
    }
  }

  let payload = $state<LemmaPayload | null>(null);
  const displayedLemmaId = $derived(payload?.lemma.id ?? token?.lemmaId);
  let lookupVersion = 0;
  let loadingLookup = $state(false);
  let loadError = $state<string | null>(null);
  let showAlternates = $state(false);
  // opens the CorrectionModal layered on top of the popup.
  let showCorrectionModal = $state(false);
  let optimisticStatus = $state<'unknown' | 'learning' | 'known' | 'ignored'>(
    untrack(() => token?.status ?? 'unknown'),
  );
  let writeError = $state<string | null>(null);
  // tracks the in-flight candidate pick so the "This one"
  // button can disable itself while the POST resolves and so the
  // user sees a visible "saving" state.
  let pickingLemmaId = $state<string | null>(null);
  let pickError = $state<string | null>(null);

  // Desktop (>=960px) shows the panel as a static right column —
  // always rendered. Mobile slides it up only when a word is active.
  let isDesktop = $state(false);
  $effect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 960px)');
    const apply = () => (isDesktop = mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  });
  const sheetOpen = $derived(isDesktop || token !== null);

  // Look up entries opened through dictionary search when the chapter has no count for them.
  let bookFrequency = $state<number | null>(null);

  $effect(() => {
    const lemmaId = displayedLemmaId;
    const count = lemmaId === token?.lemmaId ? token?.bookFrequency ?? null : null;
    bookFrequency = count;
    // A toggle can change a frequency cached in the loaded chapter.
    if ((count !== null && !ignoredHere && !occurrenceIgnores.size) || !textId || !lemmaId) return;

    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/v1/texts/${textId}/lemmas/${lemmaId}/frequency`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { book: number };
        if (!controller.signal.aborted) bookFrequency = data.book;
      } catch {
        // The rest of the popup can still render without a count.
      }
    })();
    return () => controller.abort();
  });

  // OpenAI sentence translation for the sentence the current token sits in.
  let sentenceTranslation = $state<string | null>(null);
  let translatedSentence = $state<string | null>(null);
  let translating = $state(false);
  let translateError = $state<string | null>(null);

  // Re-fetch translations whenever the token prop changes. `$effect`
  // runs the body each time `token` (and thus `token.id` / `lemmaId`)
  // changes — which happens when the parent rebinds the popup to a
  // different word — so navigating word-to-word loads the new entry
  // instead of leaving the old one stuck.
  $effect(() => {
    const t = token;
    const version = ++lookupVersion;
    loadingLookup = false;
    showAlternates = false;
    // Clear the reference panel whenever the popup rebinds to a different
    // word; the auto-load effect refetches for the new word. The active
    // tab is intentionally preserved across words.
    adminRefResults = null;
    adminRefWord = null;
    adminRefAutoFor = null;
    adminRefError = null;
    adminRefLoading = false;
    adminRefSearch = '';
    adminRefSuggestions = [];
    relationHistory = [];
    headwordEdited = false;
    internalResults = [];
    sentenceTranslation = null;
    translatedSentence = null;
    translating = false;
    translateError = null;
    if (!t) {
      payload = null;
      loadError = null;
      optimisticStatus = 'unknown';
      return;
    }
    optimisticStatus = t.status;
    if (!t.lemmaId) {
      payload = null;
      loadError = null;
      return;
    }
    let cancelled = false;
    payload = null;
    loadError = null;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/lemmas/${t.lemmaId}/translations`);
        if (cancelled || version !== lookupVersion) return;
        if (res.ok) {
          const next = (await res.json()) as LemmaPayload;
          if (!cancelled && version === lookupVersion) payload = next;
        } else {
          loadError = `Could not load translations (${res.status})`;
        }
      } catch (e) {
        if (!cancelled && version === lookupVersion) {
          loadError = `Network error: ${(e as Error).message}`;
        }
      }
    })();
    // If this sentence was already translated (globally cached), show it the
    // moment the word opens — no button click, no OpenAI call (cachedOnly).
    void (async () => {
      if (!t.chapterId || !t.isWord || isNumberToken) return;
      try {
        const res = await fetch('/api/v1/translate-sentence', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chapterId: t.chapterId,
            tokenIdx: t.idx,
            language,
            cachedOnly: true,
          }),
        });
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as {
          sentence: string;
          translation: string | null;
        };
        if (data.translation) {
          translatedSentence = data.sentence;
          sentenceTranslation = data.translation;
        }
      } catch {
        /* saved-translation preview is best-effort */
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  // ---- Admin-only Basque reference panel (Elhuyar / Euskaltzaindia) ---
  // Proprietary dictionaries shown to admins only, as a curation aid.
  // Lazy: nothing is fetched until the section is expanded. Reference-only
  // — the endpoint never writes to our DB.
  type BasqueRefResult = {
    source: string;
    label: string;
    headword: string;
    pos: string;
    definition: string;
    examples: string[];
    url: string;
  };
  let adminRefLoading = $state(false);
  let adminRefError = $state<string | null>(null);
  let adminRefResults = $state<BasqueRefResult[] | null>(null);
  // The word whose results are currently shown (the last lookup, manual or
  // auto). Distinct from `adminRefAutoFor` below.
  let adminRefWord = $state<string | null>(null);
  // The parsed lemma the auto-load effect last fetched for. Tracked
  // separately from `adminRefWord` so a manual search (which changes
  // `adminRefWord`) doesn't make the effect think the token changed and
  // re-load the parsed headword on top of the admin's search.
  let adminRefAutoFor = $state<string | null>(null);
  // Reference search box (replaces the static header): seeded from the lemma,
  // editable, with Elhuyar autocomplete so the admin can pick the exact entry
  // ("Afrika", not "afrikaans") even when the parsed lemma is wrong/mis-cased.
  let adminRefSearch = $state('');
  let adminRefSuggestions = $state<string[]>([]);
  let adminRefSuggestTimer: ReturnType<typeof setTimeout> | null = null;

  // Editable headword (the popup title). Typing searches the internal
  // dictionary live (results listed below; click one to load it into the
  // Translations section) and, after a longer pause, re-runs the admin
  // reference lookup — a recovery path when the NLP parsed the wrong lemma.
  type InternalHit = LemmaGrammar & { id: string; headword: string; alternativeHeadwords?: string[]; pos: string; glossDefault: string | null };
  let headwordInput = $state('');
  let relationHistory = $state<InternalHit[]>([]);
  let headwordEdited = $state(false);
  let internalResults = $state<InternalHit[]>([]);
  let internalSearchTimer: ReturnType<typeof setTimeout> | null = null;
  let headwordExternalTimer: ReturnType<typeof setTimeout> | null = null;

  // The ES | EN | EU tabs select which upstream source's entries show.
  // Persisted so the admin's preferred reference language sticks across
  // words; `null` until they pick, then we default to the first tab that
  // has results.
  function readActiveRefTab(): ReferenceLanguage | null {
    if (!browser) return null;
    try {
      return parseReferenceLanguage(
        localStorage.getItem(ACTIVE_REFERENCE_LANGUAGE_KEY),
      );
    } catch {
      return null;
    }
  }
  let activeRefTab = $state<ReferenceLanguage | null>(readActiveRefTab());

  // We look up the resolved NLP lemma; for an OOV token (no lemma) we fall
  // back to the surface. Waiting for the lemma when there is one avoids a
  // double fetch (surface, then lemma) as the payload resolves.
  const adminRefLookupWord = $derived(
    payload?.lemma.headword ?? (token && !token.lemmaId ? token.surface : null),
  );
  const showAdminRef = $derived(
    isAdmin &&
      language === 'eu' &&
      !!token?.isWord &&
      // Skip numerals — they have their own spelled-out block, not a
      // dictionary entry. (`isNumberToken` is declared below, so inline
      // the same check here to avoid a use-before-declaration.)
      token?.numberForms == null &&
      !looksLikeNumberToken(token?.surface ?? '') &&
      !!adminRefLookupWord,
  );

  function refResultsFor(lang: ReferenceLanguage): BasqueRefResult[] {
    return (adminRefResults ?? []).filter(
      (r) => referenceSourceLanguage(r.source) === lang,
    );
  }
  const refTabsWithResults = $derived(
    REFERENCE_LANGUAGE_TABS.filter((l) => refResultsFor(l).length > 0),
  );
  // Honour the admin's pick; otherwise land on the first tab that has
  // something so the panel isn't empty on open.
  const effectiveRefTab: ReferenceLanguage = $derived(
    activeRefTab ?? refTabsWithResults[0] ?? 'es',
  );
  const shownRefResults = $derived(refResultsFor(effectiveRefTab));

  function selectRefTab(lang: ReferenceLanguage): void {
    activeRefTab = lang;
    if (browser) {
      try {
        localStorage.setItem(ACTIVE_REFERENCE_LANGUAGE_KEY, lang);
      } catch {
        /* storage disabled — in-memory state still works */
      }
    }
  }

  async function loadAdminRef(term?: string, opts: { exact?: boolean } = {}): Promise<void> {
    const word = (term ?? adminRefLookupWord ?? '').trim();
    if (!word) return;
    adminRefWord = word; // mark requested up front so the effect won't refire
    adminRefSearch = word; // keep the search box in sync
    adminRefSuggestions = []; // close the autocomplete dropdown
    adminRefLoading = true;
    adminRefError = null;
    adminRefResults = null;
    try {
      const qs = new URLSearchParams({ word });
      // An explicit admin search preserves case ("Afrika" ≠ "afrikaans"); the
      // auto-lemma lookup keeps the lowercasing default.
      if (opts.exact) qs.set('exact', '1');
      const res = await fetch(`/api/v1/admin/basque-dictionary?${qs.toString()}`);
      if (!res.ok) throw new Error(`Lookup failed (${res.status})`);
      const data = (await res.json()) as { results: BasqueRefResult[] };
      adminRefResults = data.results;
    } catch (e) {
      adminRefError = e instanceof Error ? e.message : 'Lookup failed';
      adminRefResults = null;
    } finally {
      adminRefLoading = false;
    }
  }

  // Debounced Elhuyar autocomplete for the reference search box.
  async function fetchAdminRefSuggestions(term: string): Promise<void> {
    try {
      const res = await fetch(
        `/api/v1/admin/basque-dictionary/autocomplete?term=${encodeURIComponent(term)}`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as { terms: string[] };
      // Drop stale responses if the box moved on.
      if (adminRefSearch.trim() === term) adminRefSuggestions = data.terms;
    } catch {
      /* autocomplete is a convenience — ignore failures */
    }
  }
  function onAdminRefInput(value: string): void {
    adminRefSearch = value;
    if (adminRefSuggestTimer) clearTimeout(adminRefSuggestTimer);
    const q = value.trim();
    if (q.length < 2) {
      adminRefSuggestions = [];
      return;
    }
    adminRefSuggestTimer = setTimeout(() => void fetchAdminRefSuggestions(q), 180);
  }

  // Auto-load on open — the panel is expanded by default (no toggle).
  // Fires once per parsed lemma (tracked in `adminRefAutoFor`); a manual
  // search updates `adminRefWord`, not `adminRefAutoFor`, so it won't be
  // clobbered here. A new token resets `adminRefAutoFor` (token effect),
  // and selecting an internal lemma changes `adminRefLookupWord`, both of
  // which legitimately re-trigger the auto-load.
  $effect(() => {
    if (!showAdminRef) return;
    const word = adminRefLookupWord;
    if (!word || adminRefAutoFor === word) return;
    adminRefAutoFor = word;
    void loadAdminRef();
  });

  // ---- Editable headword search ------------------------------------
  async function searchInternalDictionary(term: string): Promise<void> {
    try {
      const res = await fetch(
        `/api/v1/dictionary/${language}/lemmas?q=${encodeURIComponent(term)}&limit=24`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as { lemmas: InternalHit[] };
      // Drop stale responses if the field moved on.
      if (headwordInput.trim() !== term) return;
      internalResults = data.lemmas.slice(0, 8);
      const wanted = term.normalize('NFC').toLowerCase();
      const exact = data.lemmas.filter((r) => r.headword.normalize('NFC').toLowerCase() === wanted);
      if (exact.length === 1 && exact[0]!.id !== displayedLemmaId) {
        void loadLemmaTranslations(exact[0]!);
      }
    } catch {
      /* internal search is a convenience — ignore failures */
    }
  }

  function onHeadwordInput(value: string): void {
    headwordInput = value;
    headwordEdited = true;
    const q = value.trim();

    // Internal dictionary — search as you type (short debounce).
    if (internalSearchTimer) clearTimeout(internalSearchTimer);
    if (q.length < 2) {
      internalResults = [];
    } else {
      internalSearchTimer = setTimeout(() => void searchInternalDictionary(q), 160);
    }

    // External reference dictionaries — admin only, after a longer pause.
    if (showAdminRef && q) {
      if (headwordExternalTimer) clearTimeout(headwordExternalTimer);
      headwordExternalTimer = setTimeout(() => void loadAdminRef(q, { exact: true }), 600);
    }
  }

  // Load a dictionary lemma's full translations into the normal Translations
  // section. Shared by the click handler and the type-an-exact-match path.
  async function loadLemmaTranslations(hit: InternalHit): Promise<void> {
    const version = ++lookupVersion;
    loadingLookup = true;
    loadError = null;
    try {
      const res = await fetch(`/api/v1/lemmas/${hit.id}/translations?studyStatus=1`);
      if (!res.ok) throw new Error(`Could not load translations (${res.status})`);
      const next = (await res.json()) as LemmaPayload;
      if (version !== lookupVersion) return;
      payload = next;
      optimisticStatus = next.studyStatus ?? 'unknown';
      writeError = null;
    } catch (e) {
      if (version === lookupVersion) loadError = (e as Error).message;
    } finally {
      if (version === lookupVersion) loadingLookup = false;
    }
  }

  // Clicking an internal result (or pressing Enter on the top one) loads that
  // lemma and closes the suggestion list.
  async function selectInternalLemma(hit: InternalHit): Promise<void> {
    relationHistory = [];
    await showEntry(hit);
  }

  async function showEntry(hit: InternalHit) {
    headwordInput = hit.headword;
    headwordEdited = true;
    internalResults = [];
    await loadLemmaTranslations(hit);
  }

  // Seed the editable headword from the resolved word, but never clobber an
  // in-progress edit. Re-seeds when the popup rebinds to another token because
  // the token-change effect clears `headwordEdited`.
  $effect(() => {
    const seed = payload?.lemma.headword ?? token?.headword ?? token?.surface ?? '';
    untrack(() => {
      if (!headwordEdited) headwordInput = seed;
    });
  });

  function handleKeydown(e: KeyboardEvent) {
    if (!canMarkWord) return;
    if (document.querySelector('.sheet-back.dimmed')) return;
    // Skip the k/l/i shortcuts whenever the user is typing
    // into a form field — otherwise typing 'l' in the add-translation
    // textarea would silently flip the lemma to learning.
    const target = e.target as HTMLElement | null;
    if (target) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (target.isContentEditable) return;
    }
    // power-user shortcuts. Only fire when modifier-free so we
    // don't fight the browser's own shortcuts (Cmd-K, Ctrl-L, etc.).
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      void markStatus('known');
    } else if (e.key === 'l' || e.key === 'L') {
      e.preventDefault();
      void markStatus('learning');
    } else if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      void markStatus('ignored');
    }
  }

  // ---- Definition-language filter (Basque dictionary) -------------
  // Each translation is glossed in some language (`targetLanguage`).
  // Basque carries English + Spanish + (eventually) monolingual Basque,
  // so we let the reader hide languages they don't read. The choice is a
  // pure display preference persisted in localStorage (no migration, not
  // cross-device).
  function readHiddenDefLangs(): Set<string> {
    if (!browser) return new Set<string>();
    try {
      return parseHiddenDefinitionLanguages(
        localStorage.getItem(HIDDEN_DEFINITION_LANGUAGES_KEY),
      );
    } catch {
      // localStorage can be absent/disabled (private mode, test env) —
      // fall back to "nothing hidden".
      return new Set<string>();
    }
  }

  let hiddenDefLangs = $state<Set<string>>(readHiddenDefLangs());

  const definitionLanguages = $derived(payload?.definitionLanguages ?? []);
  // Only worth showing the filter when there's more than one language to
  // choose between — single-language readers (e.g. Hindi → English only)
  // never see the control.
  const showDefLangFilter = $derived(definitionLanguages.length >= 2);

  function isDefLangVisible(code: string): boolean {
    return !hiddenDefLangs.has(code);
  }

  function toggleDefLang(code: string): void {
    const next = new Set(hiddenDefLangs);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    hiddenDefLangs = next;
    if (browser) {
      try {
        localStorage.setItem(
          HIDDEN_DEFINITION_LANGUAGES_KEY,
          serializeHiddenDefinitionLanguages(next),
        );
      } catch {
        /* storage disabled / over quota — the in-memory state still works */
      }
    }
  }

  // Translations rendered in the list (everything except the primary
  // personal editor slot), after the language filter. Used to drive the
  // "all hidden" empty-state.
  const visibleListTranslations = $derived(() => {
    if (!payload) return [];
    return [
      ...payload.translations.personal.slice(1),
      ...payload.translations.official,
      ...payload.translations.community,
    ].filter((t) => isDefLangVisible(t.targetLanguage));
  });

  // List rows that exist before the language filter (the primary personal
  // editor slot is rendered separately, so it's excluded here). When this
  // is non-zero but nothing survives the filter, the list shows an
  // "all hidden" empty-state rather than looking broken.
  const totalListCount = $derived(() => {
    if (!payload) return 0;
    const personalRest =
      payload.translations.personal.length > 0
        ? payload.translations.personal.length - 1
        : 0;
    return (
      personalRest +
      payload.translations.official.length +
      payload.translations.community.length
    );
  });

  // ---- Add-translation flow ---------------------------------------
  let showAddForm = $state(false);
  let newTranslationBody = $state('');
  let savingTranslation = $state(false);
  let addError = $state<string | null>(null);
  let addTextareaEl = $state<HTMLTextAreaElement | null>(null);

  // Focus the textarea as soon as the form mounts so the user can
  // start typing immediately after clicking "+ Add my translation".
  $effect(() => {
    if (showAddForm && addTextareaEl) {
      addTextareaEl.focus();
    }
  });

  // ---- Primary-translation editor ---------------------------------
  // The viewer's "selected" translation lives at the top of the
  // popup, above the learning-status buttons. It mirrors the hover
  // tooltip's pick (oldest personal row), and clicking it opens an
  // inline editor — PATCH if a personal row already exists, POST a
  // new one if not. Multiple personal rows still render in the
  // translations list below; this is just the prominent "yours" slot.
  let primaryLemmaId = $state<string | null>(null);
  let primaryBody = $state('');
  let savingPrimary = $state(false);
  let primaryError = $state<string | null>(null);
  // ---- Edit / delete personal translation -------------------------
  // The viewer can revise or remove their own translations inline.
  // The edit textarea reuses the same Enter-to-save / Esc-to-cancel
  // ergonomics as the add form. Delete is a single click guarded by
  // the browser's confirm dialog — translations are short, but
  // they're still real authored content, so a typo'd click shouldn't
  // wipe one silently.
  let editingId = $state<string | null>(null);
  let editBody = $state('');
  let savingEdit = $state(false);
  let editError = $state<string | null>(null);
  let deletingId = $state<string | null>(null);
  let deleteError = $state<string | null>(null);

  let votingTranslationId = $state<string | null>(null);
  let voteError = $state<string | null>(null);
  // Admin moderation: the community translation currently being hidden/unhidden.
  let hidingTranslationId = $state<string | null>(null);
  let hideError = $state<string | null>(null);
  // Admin: whether the collapsed "N hidden" list is expanded (to unhide rows).
  let showHidden = $state(false);

  // translation report flow. The set of translations the viewer
  // has reported in this session is tracked client-side so the popup can
  // re-render the Report button as a "Reported" badge without refetching.
  // The set survives across word-to-word navigation in one mount but
  // resets on page reload, which is fine — the server enforces the
  // unique (reporter, translation) constraint either way.
  let reportingTranslationId = $state<string | null>(null);
  let reportedIds = $state<Set<string>>(new Set());
  let reportError = $state<string | null>(null);

  // Older chapters can have a dictionary entry for a numeral but no saved number forms. Check the
  // spelling too so the popup still recognizes the number.
  const isNumberToken = $derived(
    token != null &&
      (token.numberForms != null || looksLikeNumberToken(token.surface)),
  );

  // Study status belongs to the signed-in reader, even on shared and official texts.
  const canStudy = $derived(page.data.user != null);
  const canMarkWord = $derived(canStudy && !!token?.lemmaId && !isNumberToken);
  const canChooseDefinition = $derived(!!token?.lemmaId && token.candidates.length > 0 &&
    (supportsContextReview(language)
      ? (isAdmin || language === 'ru') && !!token.canVerifyContext && !!token.contextVersion
      : isAdmin && isOwner));
  const canEditEntry = $derived(dictionaryEditor && token?.isWord && !isNumberToken && !pendingSelection);
  const phraseChapter = $derived.by(() => {
    if (language !== 'ru' || !pendingSelection || !chapterTokens) return;
    const { start, end } = pendingSelection.rangeIdx;
    const words = chapterTokens.filter(t => t.isWord && t.idx >= start && t.idx <= end);
    if (words[0]?.canMergeNext && words.every(t => t.canVerifyContext && !t.ignoredHere && t.lastTokenIdx === undefined))
      return words[0].chapterId;
  });
  const canSplit = $derived(token?.dictionaryGroup && token.canVerifyContext && !pendingSelection);
  const canIgnoreOccurrence = $derived(token?.ignoredHere !== undefined && token.isWord && !isNumberToken && !pendingSelection);
  const compactOfficial = $derived(payload?.translations.official.find(
    (row) => !row.hidden && isDefLangVisible(row.targetLanguage),
  ));
  const compactFallback = $derived(payload?.lemma.glossDefault ?? (displayedLemmaId === token?.lemmaId ? token?.glossDefault : null) ??
    payload?.translations.community.find((row) => !row.hidden && isDefLangVisible(row.targetLanguage))?.body);

  const numberTitle = $derived(language === 'ru' ? token?.surface : token?.numberForms?.digitsLatin);
  const numberDisplay = $derived.by<NumberDisplay | null>(() => {
    if (token && language === 'ru' && isNumberToken) {
      const spelled = russianNumberReading(token.surface, token.numberForms?.value);
      return spelled ? { label: 'Russian', nativeDigits: token.surface, spelled, romanized: '' } : null;
    }
    if (!token?.numberForms) return null;
    if (language === 'eu') {
      // Basque: Latin-script, so the native digits are the Latin digits
      // (the header dedupes them) and there's no separate romanization.
      return {
        label: 'Basque',
        nativeDigits: token.numberForms.digitsLatin,
        spelled: token.numberForms.eu.spelled,
        romanized: token.numberForms.eu.romanized,
      };
    }
    if (language === 'or') {
      return {
        label: 'Odia',
        nativeDigits: token.numberForms.digitsOrya,
        spelled: token.numberForms.odia.spelled,
        romanized: token.numberForms.odia.romanized,
      };
    }
    if (language === 'mr') {
      return {
        label: 'Marathi',
        nativeDigits: token.numberForms.digitsDeva,
        spelled: token.numberForms.mr.spelled,
        romanized: token.numberForms.mr.romanized,
      };
    }
    if (language && language !== 'hi') return null;
    return {
      label: 'Hindi',
      nativeDigits: token.numberForms.digitsDeva,
      spelled: token.numberForms.hi.spelled,
      romanized: token.numberForms.hi.romanized,
    };
  });

  type PostError = { message: string; status: number };

  async function postTranslation(body: string): Promise<void> {
    // When the popup is showing a pending phrase selection
    // (lemmaId is null because the synthetic token in ChapterBody
    // stands in for a not-yet-saved phrase), route the submission
    // through the phrase create-or-reuse endpoint and then attach
    // the translation to that phrase. The popup still presents the
    // single-word UI; the user just sees their translation save
    // and the popup close as the chapter refreshes around the new
    // phrase.
    if (pendingSelection && !token?.lemmaId) {
      const phraseRes = await fetch('/api/v1/phrases', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          language: pendingSelection.language,
          tokens: pendingSelection.surfaces,
        }),
      });
      if (!phraseRes.ok) {
        const text = await phraseRes.text().catch(() => '');
        throw {
          message: text || `Could not create phrase (${phraseRes.status})`,
          status: phraseRes.status,
        } as PostError;
      }
      const phraseJson = (await phraseRes.json()) as {
        phrase: { id: string };
      };
      const phraseId = phraseJson.phrase.id;
      const transRes = await fetch(
        `/api/v1/phrases/${phraseId}/translations`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body }),
        },
      );
      if (!transRes.ok) {
        const text = await transRes.text().catch(() => '');
        throw {
          message: text || `Could not save translation (${transRes.status})`,
          status: transRes.status,
        } as PostError;
      }
      // Trigger the chapter-level refresh so the new phrase span
      // picks up on the next render and the popup transitions out
      // of pending mode.
      onPhraseCreated?.(phraseId);
      return;
    }
    if (!displayedLemmaId) throw new Error('Missing lemma id');
    const res = await fetch('/api/v1/translations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        lemmaId: displayedLemmaId,
        body,
        targetLanguage: 'en',
        parentTranslationId: null,
      }),
    });
    if (!res.ok) {
      let message = `POST failed: ${res.status}`;
      const text = await res.text().catch(() => '');
      if (text) message = text;
      const err: PostError = { message, status: res.status };
      throw err;
    }
  }

  // re-fetch the lemma payload after a write so the new row
  // definitely shows. The optimistic prepend was unreliable across
  // payload-may-be-null states and Svelte 5 $state proxy edge cases,
  // and would have placed customize-fork rows in the wrong position
  // anyway (the personal bucket sorts oldest-first server-side).
  async function refetchPayload(lemmaId: string) {
    const fresh = await fetch(`/api/v1/lemmas/${lemmaId}/translations`);
    if (fresh.ok) {
      const next = (await fresh.json()) as LemmaPayload;
      if (displayedLemmaId === lemmaId) payload = next;
      return next;
    }
  }

  // The hover tooltip caches the chapter payload, so adding /
  // editing / deleting a personal translation needs to push the new
  // primary body up to the parent. The "primary" matches the loader's
  // pick: the oldest personal row (which the popup also lists first).
  async function refreshPersonalGloss(lemmaId: string) {
    const fresh = await refetchPayload(lemmaId);
    if (fresh) onPersonalTranslationChange?.(lemmaId, fresh.translations.personal[0]?.body ?? null);
  }

  function startEditPrimary() {
    if (!payload || savingPrimary) return;
    primaryBody = serializeMeanings(payload.translations.personal[0]?.body ?? '');
    primaryError = null;
    primaryLemmaId = payload.lemma.id;
  }

  function cancelEditPrimary() {
    primaryLemmaId = null;
    primaryBody = '';
    primaryError = null;
  }

  async function submitPrimary() {
    if (savingPrimary || !displayedLemmaId || primaryLemmaId !== displayedLemmaId) return;
    const trimmed = primaryBody.trim();
    if (trimmed.length === 0) {
      cancelEditPrimary();
      return;
    }
    const lemmaId = displayedLemmaId;
    const existing = payload?.translations.personal[0] ?? null;
    savingPrimary = true;
    primaryError = null;
    try {
      if (existing) {
        const res = await fetch(`/api/v1/translations/${existing.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body: trimmed }),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          primaryError = text || `Could not save (${res.status})`;
          return;
        }
      } else {
        await postTranslation(trimmed);
      }
      await refreshPersonalGloss(lemmaId);
      primaryLemmaId = null;
      primaryBody = '';
    } catch (e) {
      const err = e as Partial<PostError> & Error;
      primaryError = err.message ?? `Network error: ${(e as Error).message}`;
    } finally {
      savingPrimary = false;
    }
  }

  function onPrimaryBlur() {
    if (savingPrimary) return;
    if (primaryBody.trim().length === 0) {
      cancelEditPrimary();
      return;
    }
    void submitPrimary();
  }

  async function submitNewTranslation() {
    if (!token) return;
    if (token.lemmaId || !pendingSelection) return;
    const trimmed = newTranslationBody.trim();
    if (trimmed.length === 0) {
      addError = 'Translation cannot be empty.';
      return;
    }
    savingTranslation = true;
    addError = null;
    try {
      await postTranslation(trimmed);
      newTranslationBody = '';
      showAddForm = false;
    } catch (e) {
      addError = (e as PostError).message ?? (e as Error).message;
    } finally {
      savingTranslation = false;
    }
  }

  // Enter submits, Shift+Enter inserts a newline, Esc cancels
  // the form (without closing the panel). The textarea handler stops
  // propagation on Esc so Sheet doesn't also close itself.
  function onAddFormKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitNewTranslation();
      return;
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      showAddForm = false;
      newTranslationBody = '';
      addError = null;
    }
  }

  // The form has no explicit Save/Cancel buttons — losing focus is
  // the natural "I'm done" signal. Empty content silently closes the
  // form; non-empty content commits exactly like Enter would.
  function onAddFormBlur() {
    if (savingTranslation) return;
    if (newTranslationBody.trim().length === 0) {
      showAddForm = false;
      addError = null;
      return;
    }
    void submitNewTranslation();
  }

  function startEditPersonal(t: PublicTranslation) {
    editingId = t.id;
    editBody = serializeMeanings(t.body);
    editError = null;
  }

  function cancelEditPersonal() {
    editingId = null;
    editBody = '';
    editError = null;
  }

  async function submitEditPersonal() {
    if (savingEdit || !editingId || !displayedLemmaId) return;
    const trimmed = editBody.trim();
    if (trimmed.length === 0) {
      editError = 'Translation cannot be empty.';
      return;
    }
    const lemmaId = displayedLemmaId;
    const id = editingId;
    savingEdit = true;
    editError = null;
    try {
      const res = await fetch(`/api/v1/translations/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: trimmed }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        editError = text || `Could not save (${res.status})`;
        return;
      }
      await refreshPersonalGloss(lemmaId);
      editingId = null;
      editBody = '';
    } catch (e) {
      editError = `Network error: ${(e as Error).message}`;
    } finally {
      savingEdit = false;
    }
  }

  function onEditPersonalBlur() {
    if (savingEdit) return;
    if (editBody.trim().length === 0) {
      cancelEditPersonal();
      return;
    }
    void submitEditPersonal();
  }

  async function deletePersonal(t: PublicTranslation) {
    if (!displayedLemmaId) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Delete this translation?')
    ) {
      return;
    }
    const lemmaId = displayedLemmaId;
    deletingId = t.id;
    deleteError = null;
    try {
      const res = await fetch(`/api/v1/translations/${t.id}`, {
        method: 'DELETE',
      });
      if (!res.ok && res.status !== 204) {
        const text = await res.text().catch(() => '');
        deleteError = text || `Could not delete (${res.status})`;
        return;
      }
      await refreshPersonalGloss(lemmaId);
    } catch (e) {
      deleteError = `Network error: ${(e as Error).message}`;
    } finally {
      deletingId = null;
    }
  }

  async function voteTranslation(
    translation: PublicTranslation,
    vote: 'up' | 'down',
  ) {
    if (!displayedLemmaId) return;
    const nextVote = translation.viewerVote === vote ? null : vote;
    votingTranslationId = translation.id;
    voteError = null;
    try {
      const res = await fetch(`/api/v1/translations/${translation.id}/vote`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vote: nextVote }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(text || `PATCH failed: ${res.status}`);
      }
      await refetchPayload(displayedLemmaId);
    } catch (e) {
      voteError = (e as Error).message;
    } finally {
      votingTranslationId = null;
    }
  }

  // Admin-only: hide (or unhide) a bad community translation. The reader keeps
  // showing hidden rows to admins (struck-through) so the action is reversible;
  // regular readers stop seeing the row entirely once it's hidden.
  async function toggleHideTranslation(translation: PublicTranslation) {
    if (!displayedLemmaId) return;
    const nextHidden = !translation.hidden;
    hidingTranslationId = translation.id;
    hideError = null;
    try {
      const res = await fetch(
        `/api/v1/admin/translations/${translation.id}/hidden`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            hidden: nextHidden,
            reason: nextHidden ? 'Hidden from reader' : 'Unhidden from reader',
          }),
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(text || `PATCH failed: ${res.status}`);
      }
      await refetchPayload(displayedLemmaId);
    } catch (e) {
      hideError = (e as Error).message;
    } finally {
      hidingTranslationId = null;
    }
  }

  // Show the new dictionary entry as soon as the reader chooses it. The saved correction takes
  // effect when the chapter is loaded again.
  async function pickCandidate(lemmaId: string) {
    if (!token) return false;
    const tokenId = token.id;
    pickingLemmaId = lemmaId;
    pickError = null;
    try {
      const res = await fetch('/api/v1/me/token-corrections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tokenId,
          type: 'pick_candidate',
          chosenLemmaId: lemmaId,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(text || `HTTP ${res.status}`);
      }
      onCorrectionApplied?.(tokenId, lemmaId);
      // Close the popup after a successful pick so the user lands
      // back on the reader; the parent's reactive state has already
      // re-rendered the token with the new lemma.
      onClose();
      return true;
    } catch (e) {
      pickError = (e as Error).message;
      return false;
    } finally {
      pickingLemmaId = null;
    }
  }

  function openReport(translationId: string) {
    reportingTranslationId = translationId;
    reportError = null;
  }
  function closeReport() {
    reportingTranslationId = null;
  }
  function onReportOutcome(
    outcome:
      | { kind: 'reported' }
      | { kind: 'duplicate' }
      | { kind: 'rate_limited'; retryAfterSeconds?: number },
  ) {
    if (!reportingTranslationId) return;
    if (outcome.kind === 'reported') {
      reportedIds = new Set([...reportedIds, reportingTranslationId]);
      pushToast({ kind: 'success', message: 'Translation reported for moderator review.' });
    } else if (outcome.kind === 'duplicate') {
      reportedIds = new Set([...reportedIds, reportingTranslationId]);
      pushToast({ kind: 'info', message: "You've already reported this translation." });
    } else if (outcome.kind === 'rate_limited') {
      const mins = outcome.retryAfterSeconds
        ? Math.ceil(outcome.retryAfterSeconds / 60)
        : null;
      reportError = mins
        ? `Too many reports submitted. Try again in ~${mins} min.`
        : 'Too many reports submitted. Try again later.';
    }
  }

  async function markStatus(
    status: 'unknown' | 'learning' | 'known' | 'ignored',
  ) {
    if (!token || !displayedLemmaId || loadingLookup) return;
    const lemmaId = displayedLemmaId;
    const previous = optimisticStatus;
    optimisticStatus = status;
    writeError = null;
    // Capture the mined sentence when we have reading context (server tokens
    // carry chapterId; the API reconstructs the sentence around this token).
    const context =
      token.chapterId != null && lemmaId === token.lemmaId ? { chapterId: token.chapterId, tokenIdx: token.idx } : {};
    try {
      const res = await fetch(`/api/v1/me/known-lemmas/${lemmaId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status, ...context }),
      });
      if (!res.ok) {
        throw new Error(`PATCH failed: ${res.status}`);
      }
      onStatusChange?.(lemmaId, status);
    } catch (e) {
      if (displayedLemmaId !== lemmaId) return;
      optimisticStatus = previous;
      writeError = (e as Error).message;
    }
  }

  // ---- Sentence translation (OpenAI) ------------------------------
  async function translateSentence(): Promise<void> {
    const t = token;
    if (!t?.chapterId) return;
    translating = true;
    translateError = null;
    try {
      const res = await fetch('/api/v1/translate-sentence', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chapterId: t.chapterId, tokenIdx: t.idx, language }),
      });
      if (!res.ok) {
        if (res.status === 503) throw new Error('Sentence translation isn’t set up yet.');
        let message = `Translation failed (${res.status})`;
        try {
          const errBody = (await res.json()) as { message?: string };
          if (errBody?.message) message = errBody.message;
        } catch {
          /* non-JSON error body */
        }
        throw new Error(message);
      }
      const data = (await res.json()) as { sentence: string; translation: string };
      translatedSentence = data.sentence;
      sentenceTranslation = data.translation;
    } catch (e) {
      translateError = (e as Error).message;
    } finally {
      translating = false;
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- dimmed=false so the reader paragraph remains readable
     while a word is locked in the panel.
     The panel is always open on desktop (static right column) and
     conditional on mobile (slides up only when a word is picked). -->
{#snippet relatedEntries()}
    {#if payload?.relations?.length}
      {#key payload.lemma.id}
        <RelatedWords {language} links={payload.relations} disabled={loadingLookup} onopen={(target) => {
          if (!payload) return;
          relationHistory.push(payload.lemma);
          void showEntry({ ...target, headword: target.lemma, glossDefault: target.meaning });
        }} />
      {/key}
    {/if}
{/snippet}

{#snippet personalEditor(entry: LemmaPayload)}
  <section class="sp-primary" data-testid="primary-translation">
    {#if !entry.canEdit}
      <DefinitionMeanings text={entry.translations.personal[0]?.body ?? ''} />
    {:else if primaryLemmaId === entry.lemma.id}
      <form
        class="sp-primary-form"
        onsubmit={(e) => {
          e.preventDefault();
          void submitPrimary();
        }}
      >
        <MeaningInput bind:value={primaryBody} label="Your translation" maxlength={500}
          placeholder="Type your translation" sheet={!isDesktop} focusOnMount disabled={savingPrimary}
          onsave={submitPrimary} oncancel={cancelEditPrimary} onblur={onPrimaryBlur} />
        {#if primaryError}
          <p class="err small">{primaryError}</p>
        {/if}
      </form>
    {:else}
      <button
        type="button"
        class="sp-primary-display"
        data-testid="primary-translation-edit"
        data-empty={entry.translations.personal[0] ? '0' : '1'}
        title="Edit your translation"
        onclick={startEditPrimary}
      >
        {#if entry.translations.personal[0]}
          <DefinitionMeanings text={entry.translations.personal[0].body} />
        {:else}
          <span class="sp-primary-empty">+ Add your translation</span>
        {/if}
      </button>
    {/if}
  </section>
{/snippet}

{#snippet phraseStudyStatus()}
  <div
    class="sp-status sp-phrase-status"
    role="group"
    aria-label="Mark phrase status"
  >
    <button
      type="button"
      data-active={optimisticPhraseStatus === 'learning' ? '1' : '0'}
      onclick={() => setPhraseStatus('learning')}
    >
      Learning
    </button>
    <button
      type="button"
      data-active={optimisticPhraseStatus === 'known' ? '1' : '0'}
      onclick={() => setPhraseStatus('known')}
    >
      Known
    </button>
    <button
      type="button"
      data-active={optimisticPhraseStatus === 'ignored' ? '1' : '0'}
      onclick={() => setPhraseStatus('ignored')}
    >
      Ignored
    </button>
  </div>
  {#if phraseStatusError}
    <p class="err small">{phraseStatusError}</p>
  {/if}
{/snippet}

{#snippet wordHeader()}
  {#if token}
    <header class="sp-head">
      <div class="sp-title-actions">
        {#if bookFrequency !== null}
          <BookFrequency count={bookFrequency} />
        {/if}
        {#if token.chapterId && token.isWord && !isNumberToken && !sentenceTranslation}
          {@const label = translating ? 'Translating sentence…' : 'Translate sentence'}
          <Button
            variant="text"
            class="sp-header-button"
            aria-label={label}
            title={label}
            aria-busy={translating}
            data-testid="translate-sentence-btn"
            onclick={translateSentence}
            disabled={translating}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 5h12M8 2v3M12 5c-1 5-4 9-9 12M5 8c1.5 3 3.5 5 6 6.5M12 22l5-12 5 12M14 18h6" />
            </svg>
          </Button>
        {/if}
        {#if sentenceContext}
          <Button variant="text" class="sp-header-button" aria-label="Copy sentence" title="Copy sentence" onclick={copySentence}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <rect x="8" y="8" width="12" height="13" rx="2" />
              <path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1" />
            </svg>
          </Button>
        {/if}
        <Button
          variant="text"
          class="sp-header-button"
          aria-label="Close"
          title="Close"
          onclick={onClose}
        >
          ×
        </Button>
      </div>
      {#if wordCropStyle}
        <!-- PDF reader: crop of the word from the page image, so a
             misread OCR surface can be checked against the real glyphs
             and corrected via the headword search. -->
        <div
          class="sp-word-crop"
          data-testid="word-crop"
          style={wordCropStyle}
          role="img"
          aria-label="Word as it appears on the page"
        ></div>
      {/if}
      {#if relationHistory.length}
        <Button variant="text" disabled={loadingLookup} onclick={() => {
          const previous = relationHistory.pop();
          if (previous) void showEntry(previous);
        }}>Back to {relationHistory.at(-1)?.headword}</Button>
      {/if}
      {#if token.numberForms || (language === 'ru' && isNumberToken)}
        <h2 class="sp-word num-title">
          <span>{numberTitle}</span>
          {#if numberDisplay && numberDisplay.nativeDigits !== numberTitle}
            <!-- Latin-script languages (Basque) repeat the Latin digits;
                 only show a second copy for non-Latin scripts. -->
            <span class="num-native">{numberDisplay.nativeDigits}</span>
          {/if}
        </h2>
      {:else}
        <h2 class="sp-word">
          <!-- Editable headword: type over it to search the internal
               dictionary as you go (results below). An exact headword match
               — or Enter / clicking a result — loads that lemma into the
               Translations section. After a pause it also re-runs the admin
               reference lookup for the typed word. Lets you recover when the
               NLP parsed the wrong lemma. -->
          <span class="sp-entry-name">
            <span class="sp-headword-field" lang={language}>
              <span class="sp-headword-measure" aria-hidden="true">{headwordInput}</span>
              <input
                class="sp-word-input"
                data-testid="headword-input"
                size="1"
                type="text"
                autocomplete="off"
                spellcheck="false"
                aria-label="Headword, edit to search the dictionary"
                value={headwordInput}
                oninput={(e) => onHeadwordInput((e.currentTarget as HTMLInputElement).value)}
                onkeydown={(e) => {
                  if (e.key === 'Escape') {
                    internalResults = [];
                  } else if (e.key === 'Enter' && internalResults[0]) {
                    // Load the top suggestion without forcing a click.
                    e.preventDefault();
                    void selectInternalLemma(internalResults[0]);
                  }
                }}
              />
            </span>
            {#if payload && headwordInput === payload.lemma.headword && payload.lemma.alternativeHeadwords?.length}
              <span class="sp-alternative-headwords" lang={language} dir="auto">/ {payload.lemma.alternativeHeadwords.join(' / ')}</span>
            {/if}
            {#if payload}
              <PosPill pos={payload.lemma.pos} grammar={payload.lemma} class="sp-pos-pill" />
            {/if}
            {#if payload?.lemma.romanization && headwordInput === payload.lemma.headword}
              <span class="sp-roman">{payload.lemma.romanization}</span>
            {/if}
          </span>
          {#if payload}
            {#if payload.lemma.englishLoan && headwordInput === payload.lemma.headword}<EnglishLoanFlag />{/if}
            {#if token.selectionStatus === 'needs_review'}<small>Selection needs review</small>{/if}
          {/if}
          {#if internalResults.length > 0}
            <ul class="sp-word-results" role="listbox" data-testid="headword-results">
              {#each internalResults as r (r.id)}
                <li>
                  <button
                    type="button"
                    class="sp-word-result"
                    role="option"
                    aria-selected="false"
                    onclick={() => void selectInternalLemma(r)}
                  >
                    <span class="sp-word-result-hw">{formatHeadwords(r.headword, r.alternativeHeadwords)}</span>
                    {#if r.pos}<span class="sp-word-result-pos">{r.pos.toLowerCase()} {grammarLabel(r)}</span>{/if}
                    {#if r.glossDefault}<span class="sp-word-result-gloss">{numberedMeanings(r.glossDefault)}</span
                      >{/if}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </h2>
      {/if}
    </header>
  {/if}
{/snippet}

<Sheet open={sheetOpen} onClose={onClose} header={token && !isDesktop ? wordHeader : undefined}
  dimmed={false} sideShadow="0 0 2px rgba(0, 0, 0, 0.18)">
  {#snippet footer()}
    {@const phraseStatus = phrase && canStudy && !token?.lemmaId}
    {#if token && (phraseStatus || canMarkWord || canChooseDefinition)}
      <footer class="word-actions">
        {#if canChooseDefinition}
          {#key token.id}
            <DefinitionPicker {token} {language} onPick={pickCandidate} />
          {/key}
        {/if}
        {#if phraseStatus}
          {@render phraseStudyStatus()}
        {:else if canMarkWord}
          <div class="sp-status" role="group" aria-label="Mark status">
            <button
              type="button"
              disabled={loadingLookup}
              data-active={optimisticStatus === 'learning' ? '1' : '0'}
              onclick={() => markStatus('learning')}
            >
              Learning
            </button>
            <button
              type="button"
              disabled={loadingLookup}
              data-active={optimisticStatus === 'known' ? '1' : '0'}
              onclick={() => markStatus('known')}
            >
              Known
            </button>
            <button
              type="button"
              disabled={loadingLookup}
              data-active={optimisticStatus === 'ignored' ? '1' : '0'}
              onclick={() => markStatus('ignored')}
            >
              Ignored
            </button>
          </div>
        {/if}
        {#if canMarkWord && writeError}
          <p class="err small">Could not save: {writeError}</p>
        {/if}
      </footer>
    {/if}
  {/snippet}
  {#if selectionError}
    <p class="err small sp-phrase-select-err">{selectionError}</p>
  {/if}
  {#if phrase}
    <section class="sp-phrase" data-testid="word-popup-phrase">
      <header class="sp-phrase-head">
        <span class="sp-phrase-eyebrow">Phrase</span>
        {#if phrase.glossDefault}
          <p class="sp-phrase-gloss">{phrase.glossDefault}</p>
        {:else}
          <p class="sp-phrase-gloss muted">No phrase gloss yet.</p>
        {/if}
      </header>
      {#if canStudy && token?.lemmaId}
        {@render phraseStudyStatus()}
      {/if}
      <!-- translations list. The phrase detail endpoint
           (GET /api/v1/phrases/:id) returns visible translations
           ordered curator > imported > user > vote. -->

      <div class="sp-phrase-trans" data-testid="phrase-translations">
        {#if phraseTranslationsError}
          <p class="err small">{phraseTranslationsError}</p>
        {:else if phraseTranslations.length === 0}
          <p class="muted small">No translations yet — add one below.</p>
        {:else}
          <ul class="sp-phrase-trans-list">
            {#each phraseTranslations as t (t.id)}
              <li class="sp-phrase-trans-row" data-source={t.source}>
                <span class="sp-phrase-trans-body">{t.body}</span>
              </li>
            {/each}
          </ul>
        {/if}
        {#if isOwner}
          <form
            class="sp-phrase-trans-form"
            onsubmit={(e) => {
              e.preventDefault();
              void submitPhraseTranslation();
            }}
          >
            <label class="sp-phrase-trans-label" for="phrase-trans-input">
              Add translation
            </label>
            <textarea
              id="phrase-trans-input"
              class="sp-phrase-trans-input"
              data-testid="phrase-translation-input"
              rows="2"
              placeholder="e.g. to wait"
              bind:value={phraseTranslationDraft}
              disabled={phraseSubmitting}
              maxlength="500"
            ></textarea>
            <div class="sp-phrase-trans-actions">
              <button
                type="submit"
                disabled={phraseSubmitting || phraseTranslationDraft.trim().length === 0}
                data-testid="phrase-translation-submit"
              >
                {phraseSubmitting ? 'Saving…' : 'Add'}
              </button>
              {#if phraseSubmitError}
                <span class="err small">{phraseSubmitError}</span>
              {/if}
            </div>
          </form>
        {/if}
      </div>
    </section>
  {/if}
  {#if !token}
    <div class="sp-empty" data-testid="word-popup-empty">
      <p>Click a word to see its definition.</p>
    </div>
  {:else}
    <div data-testid="word-popup">
    {#if isDesktop}{@render wordHeader()}{/if}
    <div class="sp-details">
      {#if numberDisplay}
        <div class="num-block" data-testid="number-forms">
          <div class="num-entry">
            <span class="num-lang">{numberDisplay.label}</span>
            <span class="num-spelled">{numberDisplay.spelled}</span>
            {#if numberDisplay.romanized}
              <!-- Latin-script languages (Basque) have no separate
                   romanization; the spelled-out form is the reading. -->
              <span class="num-roman">{numberDisplay.romanized}</span>
            {/if}
          </div>
        </div>
      {:else if token.numberForms || (language === 'ru' && isNumberToken)}
        <p class="muted small">Number</p>
      {:else if isNumberToken}
        <!-- Older chapters can contain numerals without saved readings. -->
        <p class="muted small" data-testid="number-needs-reprocess">
          Reprocess this text to see written-out number forms in each language.
        </p>
      {:else}
        {#if !isDesktop && displayedLemmaId && !(isOwner && payload?.translations.personal[0])}
          <div class="compact-definition" data-testid="selected-definition">
            {#if payload?.translations.personal[0]}
              <DefinitionMeanings text={payload.translations.personal[0].body} />
            {:else if !payload && token.personalGloss}
              <DefinitionMeanings text={token.personalGloss} />
            {:else if compactOfficial && payload}
              {@const row = compactOfficial}
              {#key row.id}
                <EditableDefinition text={row.body} translationId={row.id}
                  lemmaId={payload.lemma.id} canEdit={payload.canEdit ?? false} sheet
                  onSave={(body) => { row.body = body; }} />
              {/key}
            {:else if compactFallback}
              <DefinitionMeanings text={compactFallback} />
            {:else if payload}
              No definition yet.
            {/if}
          </div>
        {/if}
        {#if payload}
          {@const featurePills = getFeaturePills(payload.lemma.pos, displayedLemmaId === token.lemmaId ? token.features ?? {} : {})}
          {#if featurePills.length > 0}
            <p class="sp-row sp-feats-row" data-testid="feature-pills">
              <span class="k">Form</span>
              <span class="v sp-feats">
                {#each featurePills as pill (pill.featKey + pill.featValue)}
                  <FeaturePill
                    short={pill.shortLabel}
                    long={pill.longLabel}
                    featKey={pill.featKey}
                  />
                {/each}
              </span>
            </p>
          {/if}
        {:else if token.isOov}
          <p class="muted">No dictionary match</p>
        {:else if loadError}
          <p class="err">{loadError}</p>
        {:else if token.lemmaId}
          <p class="muted">Loading…</p>
        {/if}
      {/if}
    </div>

    {#if !isDesktop}{@render relatedEntries()}{/if}
    {#if token.chapterId && token.mergeOptions?.length && !pendingSelection}
      {#key token.id}
        <WordMergeButtons {language} chapterId={token.chapterId} options={token.mergeOptions} onSaved={mergeSaved} />
      {/key}
    {/if}
    {#if !isNumberToken}
    {#if sentenceTranslation || translateError}
      <div class="sp-translate" data-testid="sentence-translate" role="status">
        {#if sentenceTranslation}
          {#if translatedSentence}
            <p class="sp-translate-src">{translatedSentence}</p>
          {/if}
          <p class="sp-translate-out">{sentenceTranslation}</p>
        {/if}
        {#if translateError}
          <p class="err small" data-testid="translate-error">{translateError}</p>
        {/if}
      </div>
    {/if}

    {#if isOwner && displayedLemmaId && payload && (payload.canEdit || payload.translations.personal.length > 0)}
      {#if !isDesktop && payload.translations.personal.length}
        <div class="compact-definition" data-testid="selected-definition">{@render personalEditor(payload)}</div>
      {:else}
        {@render personalEditor(payload)}
      {/if}
    {/if}

    {#if isDesktop && payload}
      {#if showDefLangFilter}
        <div
          class="def-lang-filter"
          role="group"
          aria-label="Filter definitions by language"
          data-testid="def-lang-filter"
        >
          {#each definitionLanguages as code (code)}
            <button
              type="button"
              class="def-lang-chip"
              data-active={isDefLangVisible(code) ? '1' : '0'}
              aria-pressed={isDefLangVisible(code)}
              data-testid={`def-lang-chip-${code}`}
              onclick={() => toggleDefLang(code)}
              title={isDefLangVisible(code)
                ? `Hide ${definitionLanguageName(code)} definitions`
                : `Show ${definitionLanguageName(code)} definitions`}
            >
              {definitionLanguageName(code)}
            </button>
          {/each}
        </div>
      {/if}

      {#snippet eyeOffIcon()}
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"
          />
          <line x1="1" y1="1" x2="23" y2="23" />
        </svg>
      {/snippet}
      {#snippet eyeIcon()}
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      {/snippet}

      <ul class="translations" aria-label="Translations">
        {#each payload.translations.personal
          .slice(1)
          .filter((t) => isDefLangVisible(t.targetLanguage)) as t (t.id)}
          <li class="personal-row" data-testid="personal-row">
            {#if editingId === t.id}
              <form
                class="add-form"
                data-testid="edit-personal-form"
                onsubmit={(e) => {
                  e.preventDefault();
                  void submitEditPersonal();
                }}
              >
                <MeaningInput bind:value={editBody} label="Edit your translation" maxlength={500}
                  focusOnMount disabled={savingEdit} onsave={submitEditPersonal}
                  oncancel={cancelEditPersonal} onblur={onEditPersonalBlur} />
                {#if editError}
                  <p class="err small">{editError}</p>
                {/if}
              </form>
            {:else}
              <div class="personal-body">
                <div class="personal-text"><DefinitionMeanings text={t.body} /></div>
                {#if showDefLangFilter}
                  <span class="def-lang-badge">
                    {definitionLanguageName(t.targetLanguage)}
                  </span>
                {/if}
                {#if isOwner && payload.canEdit}
                  <div class="personal-actions">
                    <button
                      type="button"
                      class="row-action"
                      data-testid="edit-personal"
                      title="Edit this translation"
                      disabled={editingId !== null || deletingId !== null}
                      onclick={() => startEditPersonal(t)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class="row-action danger"
                      data-testid="delete-personal"
                      title="Delete this translation"
                      disabled={deletingId !== null || editingId !== null}
                      onclick={() => void deletePersonal(t)}
                    >
                      {deletingId === t.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                {/if}
              </div>
              {#if deleteError && deletingId === null}
                <p class="err small">{deleteError}</p>
              {/if}
            {/if}
          </li>
        {/each}
        {#each payload.translations.official.filter((t) => isDefLangVisible(t.targetLanguage)) as t (t.id)}
          <li class="official-row">
            <div class="official-body">
              <EditableDefinition text={t.body} translationId={t.id} lemmaId={payload.lemma.id} canEdit={payload.canEdit ?? false}
                onSave={(body) => { if (payload) payload = { ...payload, translations: { ...payload.translations, official: payload.translations.official.map((row) => row.id === t.id ? { ...row, body } : row) } }; }} />
              {#if showDefLangFilter}
                <span class="def-lang-badge">
                  {definitionLanguageName(t.targetLanguage)}
                </span>
              {/if}
            </div>
          </li>
        {/each}
        {#each payload.translations.community.filter((t) => isDefLangVisible(t.targetLanguage) && !t.hidden) as t (t.id)}
          <li class="community-row">
            <div class="community-body">
              <div class="community-text"><DefinitionMeanings text={t.body} /></div>
              {#if showDefLangFilter}
                <span class="def-lang-badge">
                  {definitionLanguageName(t.targetLanguage)}
                </span>
              {/if}
              {#if isOwner}
                {#if reportedIds.has(t.id)}
                  <span class="reported-badge" data-testid="reported-badge">
                    Reported
                  </span>
                {:else}
                  <button
                    type="button"
                    class="report-button"
                    data-testid="report-button"
                    aria-label="Report translation"
                    title="Report this translation to moderators"
                    onclick={() => openReport(t.id)}
                  >
                    Report
                  </button>
                {/if}
              {/if}
              {#if isAdmin}
                <button
                  type="button"
                  class="icon-button hide-button"
                  data-testid="hide-button"
                  disabled={hidingTranslationId === t.id}
                  aria-label="Hide translation from readers"
                  title="Hide this bad translation from all readers"
                  onclick={() => toggleHideTranslation(t)}
                >
                  {@render eyeOffIcon()}
                </button>
              {/if}
            </div>
            {#if isOwner}
              <div class="vote-controls" aria-label="Community translation votes">
                <button
                  type="button"
                  class="vote-button"
                  data-active={t.viewerVote === 'up' ? '1' : '0'}
                  disabled={votingTranslationId === t.id}
                  aria-label="Upvote translation"
                  title="Upvote translation"
                  onclick={() => voteTranslation(t, 'up')}
                >
                  ↑
                </button>
                <span class="vote-score" aria-label="Vote score">{t.voteScore}</span>
                <button
                  type="button"
                  class="vote-button"
                  data-active={t.viewerVote === 'down' ? '1' : '0'}
                  disabled={votingTranslationId === t.id}
                  aria-label="Downvote translation"
                  title="Downvote translation"
                  onclick={() => voteTranslation(t, 'down')}
                >
                  ↓
                </button>
              </div>
            {/if}
          </li>
        {/each}
        {#if isAdmin}
          {@const hiddenRows = payload.translations.community.filter((t) => t.hidden)}
          {#if hiddenRows.length > 0}
            <li class="hidden-reveal">
              <button
                type="button"
                class="hidden-reveal-toggle"
                data-testid="hidden-reveal-toggle"
                aria-expanded={showHidden}
                onclick={() => (showHidden = !showHidden)}
              >
                {@render eyeIcon()}
                {showHidden ? 'Hide' : 'Show'}
                {hiddenRows.length} hidden
              </button>
              {#if showHidden}
                <ul class="hidden-list">
                  {#each hiddenRows as t (t.id)}
                    <li class="community-row hidden-row">
                      <div class="community-body">
                        <div class="community-text"><DefinitionMeanings text={t.body} /></div>
                        <button
                          type="button"
                          class="icon-button unhide-button"
                          data-testid="unhide-button"
                          disabled={hidingTranslationId === t.id}
                          aria-label="Show translation to readers"
                          title="Unhide — show this translation to all readers again"
                          onclick={() => toggleHideTranslation(t)}
                        >
                          {@render eyeIcon()}
                        </button>
                      </div>
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/if}
        {/if}
        {#if !payload.translations.personal.length && totalListCount() === 0}
          {#if compactFallback}
            <li><DefinitionMeanings text={compactFallback} /></li>
          {:else}
            <li class="muted">No translations yet.</li>
          {/if}
        {:else if showDefLangFilter && totalListCount() > 0 && visibleListTranslations().length === 0}
          <li class="muted" data-testid="def-lang-all-hidden">
            All definitions are hidden by the language filter above.
          </li>
        {/if}
      </ul>
      {#if reportError}
        <p class="err small" role="alert">{reportError}</p>
      {/if}
      {#if voteError}
        <p class="err small">Could not save vote: {voteError}</p>
      {/if}
      {#if hideError}
        <p class="err small" data-testid="hide-error">
          Could not update visibility: {hideError}
        </p>
      {/if}

    {/if}

    {#if isDesktop}{@render relatedEntries()}{/if}
    {#if isOwner && isAdmin && pendingSelection && !token.lemmaId}
      {#if showAddForm}
        <form
          class="add-form"
          onsubmit={(e) => {
            e.preventDefault();
            void submitNewTranslation();
          }}
        >
          <textarea
            bind:this={addTextareaEl}
            bind:value={newTranslationBody}
            placeholder="Type your translation"
            title={'Enter to save\nShift+Enter for a newline\nEsc to cancel'}
            rows="2"
            maxlength="500"
            disabled={savingTranslation}
            onkeydown={onAddFormKeydown}
            onblur={onAddFormBlur}
          ></textarea>
          {#if addError}
            <p class="err small">{addError}</p>
          {/if}
        </form>
      {:else}
        <button
          type="button"
          class="add-toggle"
          onclick={() => {
            showAddForm = true;
          }}
        >
          + Add phrase translation
        </button>
      {/if}
    {/if}

    {#if showAdminRef}
      <!-- Admin-only external dictionaries (Elhuyar / Euskaltzaindia),
           expanded by default and tabbed by language. Reference-only —
           fetched live, never stored or shown to readers. -->
      <section class="ext-dict" data-testid="admin-ref">
        <div class="ext-search" role="search">
          <input
            type="search"
            class="ext-search-input"
            data-testid="ref-search"
            placeholder="Search reference dictionaries…"
            aria-label="Search reference dictionaries"
            autocomplete="off"
            value={adminRefSearch}
            oninput={(e) => onAdminRefInput((e.currentTarget as HTMLInputElement).value)}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void loadAdminRef(adminRefSearch, { exact: true });
              } else if (e.key === 'Escape') {
                adminRefSuggestions = [];
              }
            }}
          />
          <span class="ext-search-tag muted">admin</span>
          {#if adminRefSuggestions.length > 0}
            <ul class="ext-suggest" role="listbox" data-testid="ref-suggest">
              {#each adminRefSuggestions as s (s)}
                <li>
                  <button
                    type="button"
                    class="ext-suggest-item"
                    role="option"
                    aria-selected="false"
                    onclick={() => void loadAdminRef(s, { exact: true })}
                  >
                    {s}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
        <div class="ext-tabs" role="tablist" aria-label="Reference language">
          {#each REFERENCE_LANGUAGE_TABS as lang (lang)}
            <button
              type="button"
              role="tab"
              class="ext-tab"
              data-active={effectiveRefTab === lang ? '1' : '0'}
              aria-selected={effectiveRefTab === lang}
              data-testid={`ref-tab-${lang}`}
              title={definitionLanguageName(lang)}
              onclick={() => selectRefTab(lang)}
            >
              {lang.toUpperCase()}
            </button>
          {/each}
        </div>
        {#if adminRefLoading}
          <p class="muted small" data-testid="admin-ref-loading">
            Looking up “{adminRefWord ?? adminRefLookupWord}”…
          </p>
        {:else if adminRefError}
          <p class="err small" data-testid="admin-ref-error">{adminRefError}</p>
        {:else if shownRefResults.length > 0}
          <ul class="ext-list">
            {#each shownRefResults as r, i (r.source + i)}
              <li class="ext-row">
                <div class="ext-def">
                  {#if r.pos && (i === 0 || shownRefResults[i - 1]?.pos !== r.pos)}<span class="ext-pos">{r.pos}</span>{/if}
                  <DefinitionMeanings text={r.definition} />
                  {#if r.examples.length > 0}
                    <button
                      type="button"
                      class="ext-ex"
                      aria-label="Show {r.examples.length} example{r.examples
                        .length === 1
                        ? ''
                        : 's'}"
                    >
                      <span class="ext-ex-icon" aria-hidden="true">❝</span>
                      <span class="ext-ex-pop" role="note">
                        {#each r.examples as ex (ex)}
                          <span class="ext-ex-item">{ex}</span>
                        {/each}
                      </span>
                    </button>
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted small" data-testid="admin-ref-empty">
            No {definitionLanguageName(effectiveRefTab)} entries.
          </p>
        {/if}
      </section>
    {/if}

    {#if isDesktop && supportsContextReview(language) && token.candidates.length > 0}
      <details class="dictionary-entries" bind:open={showAlternates}>
        <summary>Other dictionary entries ({token.candidates.length})</summary>
        {#if showAlternates}
          <div class="hindi-candidates" data-testid="hindi-candidates">
            {#each token.candidates as candidate (candidate.lemmaId)}
              <HindiCandidateCard {candidate} {token} {textId} {canStudy} {onStatusChange} />
            {/each}
          </div>
        {/if}
      </details>
    {:else if isDesktop && token.isAmbiguous && token.candidates.length > 0}
      <button
        type="button"
        class="alt-toggle"
        onclick={() => (showAlternates = !showAlternates)}
        aria-expanded={showAlternates}
      >
        <span class="chev" aria-hidden="true" data-open={showAlternates ? '1' : '0'}>›</span>
        {token.candidates.length} alternate {token.candidates.length === 1 ? 'meaning' : 'meanings'}
      </button>
      {#if showAlternates}
        <ul class="alt-list" data-testid="alt-candidates">
          {#each token.candidates as cand (cand.lemmaId)}
            <li class="alt" data-lemma-id={cand.lemmaId}>
              <div class="alt-head">
                <span class="alt-h">{cand.headword}</span>
                {#if cand.englishLoan}<EnglishLoanFlag />{/if}
                <PosPill pos={cand.pos} grammar={cand} class="alt-pos-pill" />
              </div>
              {#if cand.glossDefault}
                <div class="alt-gloss"><DefinitionMeanings text={cand.glossDefault} /></div>
              {/if}
              <button
                type="button"
                class="alt-pick"
                disabled={pickingLemmaId === cand.lemmaId}
                onclick={() => pickCandidate(cand.lemmaId)}
              >
                {pickingLemmaId === cand.lemmaId ? 'Saving…' : 'This one'}
              </button>
            </li>
          {/each}
        </ul>
        {#if pickError}
          <p class="err small" role="alert">{pickError}</p>
        {/if}
      {/if}
    {/if}
    {#if pendingSelection}
      {#if phraseChapter}
        {#key token.id}
          <WordMergeButtons {language} chapterId={phraseChapter} first={pendingSelection.rangeIdx.start}
            last={pendingSelection.rangeIdx.end} onSaved={mergeSaved} />
        {/key}
      {/if}
    {:else if isOwner || canIgnoreOccurrence || canEditEntry || canSplit || token.confirmedMerge || token.canMergeNext}
      <div class="sp-correction-actions">
        {#if isOwner}
          <Button aria-haspopup="dialog" onclick={() => (showCorrectionModal = true)}
            title="Search the dictionary or mark this surface">Fix</Button>
        {/if}
        {#if canIgnoreOccurrence}
          <Button disabled={ignoringOccurrence} onclick={ignoreOccurrence}
            title={ignoredHere ? 'Restore this occurrence' : "Don't treat this word (just this instance) as a real word so it's not used for vocabulary counts"}>
            {ignoredHere ? 'Unignore' : 'Ignore'}
          </Button>
        {/if}
        {#if canEditEntry}
          <Button aria-haspopup="dialog" disabled={loadingLookup} onclick={() => {
            if (token) editor = {
              tokenId: token.id,
              lemmaId: displayedLemmaId ?? null,
              headword: headwordInput.trim() || token.surface,
            };
          }}>{displayedLemmaId ? 'Edit entry' : 'Add entry'}</Button>
        {/if}
        {#if canSplit}
          <Button disabled={savingSplit} onclick={toggleDictionarySplit}>
            {token.dictionaryGroup?.separated ? 'Undo split' : 'Split'}
          </Button>
        {/if}
        {#if token.chapterId && ((token.confirmedMerge && token.canVerifyContext) || (token.canMergeNext && !token.dictionaryGroup))}
          {#key token.id}
            <WordMergeButtons {language} chapterId={token.chapterId} first={token.canMergeNext ? token.idx : undefined}
              confirmed={token.confirmedMerge} onSaved={mergeSaved} />
          {/key}
        {/if}
      </div>
    {/if}
    {/if}
    </div>
  {/if}
</Sheet>

{#if dictionaryEditor && editor && token && token.id === editor.tokenId}
  <ReaderDictionaryEditor sheet={!isDesktop} {language} {token} {chapterTokens} lemmaId={editor.lemmaId} headword={editor.headword}
    onSaved={dictionarySaved} onClose={() => (editor = null)} />
{/if}

{#if token && !pendingSelection}
  <CorrectionModal
    open={showCorrectionModal}
    {token}
    {language}
    onClose={() => (showCorrectionModal = false)}
    onApplied={(lemmaId) => {
      onCorrectionApplied?.(token.id, lemmaId);
      onClose();
    }}
  />
{/if}

<ReportTranslationModal
  open={reportingTranslationId !== null}
  translationId={reportingTranslationId}
  onClose={closeReport}
  onReported={onReportOutcome}
/>

<style>
  .sp-empty {
    color: var(--ink-3, var(--color-fg-muted));
    font-size: 0.85rem;
    font-style: italic;
    text-align: center;
    padding: 1.5rem 0.5rem;
  }
  .sp-phrase {
    margin: 0 0 1rem;
    padding: 0.5rem 0.75rem 0.6rem;
    border-radius: 8px;
    background: color-mix(in srgb, var(--color-accent) 6%, transparent);
  }
  .sp-phrase-head {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .sp-phrase-eyebrow {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-3, var(--color-fg-muted));
  }
  .sp-phrase-gloss {
    margin: 0;
    font-size: 0.95rem;
  }
  .sp-phrase-gloss.muted {
    color: var(--ink-3, var(--color-fg-muted));
    font-style: italic;
  }
  .sp-phrase-status {
    margin-top: 0.5rem;
  }
  .sp-phrase-select-err {
    margin: 0 0 0.75rem;
  }
  .sp-phrase-trans {
    margin-top: 0.6rem;
    padding-top: 0.55rem;
    border-top: 1px dashed
      color-mix(in srgb, var(--ink, var(--color-fg)) 12%, transparent);
  }
  .sp-phrase-trans-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .sp-phrase-trans-row {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    font-size: 0.9rem;
  }
  .sp-phrase-trans-body {
    flex: 1;
  }
  .sp-phrase-trans-form {
    margin-top: 0.55rem;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .sp-phrase-trans-label {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-3, var(--color-fg-muted));
  }
  .sp-phrase-trans-input {
    width: 100%;
    resize: vertical;
    min-height: 2.5rem;
    border-radius: 6px;
    border: 1px solid var(--rule, var(--color-border));
    background: var(--bg, var(--color-bg));
    color: var(--ink, var(--color-fg));
    padding: 0.4rem 0.5rem;
    font: inherit;
  }
  .sp-phrase-trans-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .sp-phrase-trans-actions button {
    padding: 0.3rem 0.7rem;
    border-radius: 6px;
    border: 1px solid var(--rule, var(--color-border));
    background: var(--card, var(--color-bg));
    color: var(--ink, var(--color-fg));
    cursor: pointer;
    font-size: 0.85rem;
  }
  .sp-phrase-trans-actions button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .sp-head {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    column-gap: 0.5rem;
  }
  @media (max-width: 959.98px) {
    .sp-head {
      flex: none;
      z-index: 1;
      padding: 1.25rem 1.1rem 0;
    }
  }
  .sp-details {
    display: grid;
    margin-bottom: 0.85rem;
  }
  /* PDF reader: cropped word image. Fixed height; width follows the
     word's pixel aspect via the inline aspect-ratio. A light frame +
     surface tint separates it from the page background. */
  .sp-word-crop {
    height: 2.4rem;
    max-width: 100%;
    margin: 0 0 0.5rem;
    background-repeat: no-repeat;
    background-color: var(--paper, var(--color-bg));
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 4px;
  }
  .sp-head > .sp-title-actions {
    grid-column: 2;
    grid-row: 1;
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  @media (max-width: 340px) {
    .sp-head > .sp-title-actions { gap: 0; }
  }
  .sp-head > .sp-word,
  .sp-head > .sp-word-crop {
    grid-column: 1;
  }
  .sp-title-actions :global(.sp-header-button) {
    width: 28px;
    height: 28px;
    min-height: 28px;
    padding: 0;
    border-radius: 6px;
    color: var(--ink-3, var(--color-fg-muted));
    font-size: 1.4rem;
    line-height: 1;
  }
  .sp-title-actions :global(.sp-header-button:hover:not(:disabled)) {
    color: var(--ink, var(--color-fg));
  }
  .sp-word {
    position: relative;
    margin: 0 0 0.25rem;
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-family: var(--font-serif-dev, var(--font-serif));
    font-size: 1.85rem;
    line-height: 1.1;
    color: var(--ink, var(--color-fg));
  }
  .sp-word:has(.sp-entry-name) { flex-wrap: wrap; }
  .sp-entry-name {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.45rem;
    max-width: 100%;
    min-width: 0;
    font-size: clamp(1.375rem, 12vw - 1rem, 1.85rem);
  }
  .sp-headword-field {
    display: inline-grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 1ch;
    max-width: 100%;
  }
  /* The compact title line clips the top of stress marks inside the input. */
  .sp-headword-field:lang(ru) { line-height: normal; }
  .sp-alternative-headwords { max-width: 100%; overflow-wrap: anywhere; }
  .sp-headword-measure, .sp-word-input { grid-area: 1 / 1; }
  .sp-headword-measure { visibility: hidden; white-space: pre; }
  .sp-word-input {
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
    border: 0;
    border-bottom: 1px dashed transparent;
    background: transparent;
    padding: 0 0 1px;
    font: inherit;
    color: inherit;
  }
  .sp-word-input:hover {
    border-bottom-color: color-mix(in oklch, var(--ink, var(--color-fg)) 22%, transparent);
  }
  .sp-word-input:focus {
    outline: none;
    border-bottom-color: var(--accent, var(--color-accent));
  }
  .sp-word-results {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 9;
    margin: 0;
    padding: 0.2rem;
    list-style: none;
    max-height: 260px;
    overflow-y: auto;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 8px;
    background: var(--paper, var(--color-bg));
    box-shadow: 0 8px 24px color-mix(in oklch, var(--ink, #000) 20%, transparent);
  }
  .sp-word-result {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    width: 100%;
    text-align: left;
    padding: 0.35rem 0.45rem;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--ink, var(--color-fg));
    font-family: var(--font-sans, var(--font-serif));
    cursor: pointer;
  }
  .sp-word-result:hover,
  .sp-word-result:focus-visible {
    background: color-mix(in oklch, var(--accent, var(--color-accent)) 14%, transparent);
    outline: none;
  }
  .sp-word-result-hw {
    font-weight: 600;
    font-size: 0.95rem;
  }
  .sp-word-result-pos {
    font-size: 0.66rem;
    letter-spacing: 0.04em;
    color: var(--ink-3, var(--color-fg-muted));
    overflow-wrap: anywhere;
  }
  .sp-word-result-gloss {
    min-width: 0;
    font-size: 0.8rem;
    color: var(--ink-2, var(--color-fg-muted));
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .compact-definition {
    margin: 0.45rem 0;
    font-size: 1.2rem;
    line-height: 1.5;
    color: var(--ink, var(--color-fg));
    overflow-wrap: anywhere;
  }
  .compact-definition .sp-primary-display { font-size: inherit; }
  .word-actions {
    flex: none;
    padding: 0.5rem 1.1rem max(0.5rem, env(safe-area-inset-bottom));
    border-top: 1px solid var(--rule, var(--color-border));
  }
  .word-actions .sp-status { margin: 0; }
  @media (max-width: 959.98px) {
    .word-actions .sp-status button { min-height: 44px; }
  }
  .sp-roman {
    overflow-wrap: anywhere;
    font-weight: normal;
    font-family: var(--font-mono-display, var(--font-mono));
    font-size: 0.78rem;
    color: var(--ink-3, var(--color-fg-muted));
  }
  .sp-row {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    padding: 0.5rem 0;
    margin: 0;
    border-top: 1px solid var(--rule-2, var(--color-border));
  }
  .sp-row .k {
    width: 92px;
    flex-shrink: 0;
    font-size: 0.66rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3, var(--color-fg-muted));
  }
  .sp-row .v {
    flex: 1;
    color: var(--ink, var(--color-fg));
    font-size: 0.85rem;
  }
  :global(.sp-pos-pill) {
    max-width: 100%;
    white-space: nowrap;
  }
  .sp-feats {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    flex-wrap: wrap;
  }
  .sp-feats-row {
    margin-top: 0.15rem;
  }

  .sp-primary {
    margin: 0.75rem 0 0.6rem;
  }
  .sp-primary-display {
    box-sizing: border-box;
    display: block;
    width: 100%;
    text-align: left;
    padding: 0.6rem 0.75rem;
    background: color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 8%,
      var(--card, var(--color-bg))
    );
    border: 1px solid color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 22%,
      var(--rule, var(--color-border))
    );
    border-radius: 8px;
    color: var(--ink, var(--color-fg));
    font: inherit;
    font-size: 0.95rem;
    line-height: 1.35;
    cursor: text;
  }
  .sp-primary-display:hover {
    border-color: color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 50%,
      var(--rule, var(--color-border))
    );
  }
  .sp-primary-display:focus-visible {
    outline: 2px solid var(--accent, var(--color-accent));
    outline-offset: 1px;
  }
  .sp-primary-display[data-empty='1'] {
    background: transparent;
    border-style: dashed;
    color: var(--ink-3, var(--color-fg-muted));
    font-size: 0.82rem;
    text-align: center;
  }
  .sp-primary-empty {
    display: inline-block;
  }
  .sp-status {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    margin: 0.6rem 0 0.85rem;
    background: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 5%,
      transparent
    );
    padding: 3px;
    border-radius: 9px;
  }
  .sp-status button {
    height: 30px;
    border: 0;
    background: transparent;
    border-radius: 7px;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--ink-2, var(--color-fg-muted));
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .sp-status button:hover {
    background: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 5%,
      transparent
    );
  }
  .sp-status button[data-active='1'] {
    background: var(--card, var(--color-bg));
    color: var(--ink, var(--color-fg));
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
  }

  .sp-translate {
    margin: 0.5rem 0;
  }
  .sp-translate-src {
    margin: 0 0 0.2rem;
    font-size: 0.85rem;
    font-style: italic;
    color: var(--ink-3, var(--color-fg-muted));
  }
  .sp-translate-out {
    margin: 0;
    font-size: 0.92rem;
    color: var(--ink, var(--color-fg));
  }

  .translations {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .translations li {
    font-size: 0.88rem;
    line-height: 1.4;
    color: var(--ink, var(--color-fg));
  }
  .def-lang-filter {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin: 0 0 0.5rem;
  }
  .def-lang-chip {
    padding: 0.12rem 0.55rem;
    font: inherit;
    font-size: 0.72rem;
    border-radius: 999px;
    border: 1px solid var(--rule, var(--color-border));
    background: var(--paper, var(--color-bg));
    /* Full foreground in both states so the label stays ≥4.5:1; the
       on/off distinction is carried by the fill, border, and strike. */
    color: var(--ink, var(--color-fg));
    cursor: pointer;
  }
  .def-lang-chip[data-active='1'] {
    border-color: color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 30%,
      var(--rule, var(--color-border))
    );
    background: color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 10%,
      var(--paper, var(--color-bg))
    );
  }
  .def-lang-chip[data-active='0'] {
    text-decoration: line-through;
    background: color-mix(in oklch, var(--ink, var(--color-fg)) 4%, transparent);
  }
  .def-lang-chip:focus-visible {
    outline: 2px solid var(--accent, var(--color-accent));
    outline-offset: 1px;
  }
  .def-lang-badge {
    margin-left: 0.4rem;
    padding: 0.05rem 0.4rem;
    font-size: 0.62rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
    color: var(--ink-3, var(--color-fg-muted));
    background: color-mix(in oklch, var(--ink, var(--color-fg)) 6%, transparent);
    border-radius: 999px;
  }
  .ext-dict {
    margin-top: 0.75rem;
    border-top: 1px solid var(--rule-2, var(--color-border));
    padding-top: 0.5rem;
  }
  .ext-search {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0.25rem 0 0.4rem;
  }
  .ext-search-input {
    flex: 1;
    min-width: 0;
    padding: 0.3rem 0.55rem;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 6px;
    background: var(--paper, var(--color-bg));
    color: var(--ink, var(--color-fg));
    font-size: 0.85rem;
  }
  .ext-search-input:focus-visible {
    outline: 2px solid var(--accent, var(--color-accent));
    outline-offset: -1px;
  }
  .ext-search-tag {
    font-size: 0.66rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .ext-suggest {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    right: 0;
    z-index: 8;
    margin: 0;
    padding: 0.2rem;
    list-style: none;
    max-height: 220px;
    overflow-y: auto;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 6px;
    background: var(--paper, var(--color-bg));
    box-shadow: 0 6px 20px color-mix(in oklch, var(--ink, #000) 18%, transparent);
  }
  .ext-suggest-item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 0.3rem 0.45rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--ink, var(--color-fg));
    font-size: 0.85rem;
    cursor: pointer;
  }
  .ext-suggest-item:hover,
  .ext-suggest-item:focus-visible {
    background: color-mix(in oklch, var(--accent, var(--color-accent)) 14%, transparent);
    outline: none;
  }
  .ext-tabs {
    display: flex;
    gap: 0.25rem;
    margin: 0.25rem 0 0.5rem;
  }
  .ext-tab {
    padding: 0.15rem 0.7rem;
    font: inherit;
    font-size: 0.74rem;
    font-weight: 600;
    letter-spacing: 0.03em;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 999px;
    background: var(--paper, var(--color-bg));
    color: var(--ink, var(--color-fg));
    cursor: pointer;
  }
  .ext-tab[data-active='1'] {
    border-color: color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 35%,
      var(--rule, var(--color-border))
    );
    background: color-mix(
      in oklch,
      var(--accent, var(--color-accent)) 14%,
      var(--paper, var(--color-bg))
    );
  }
  .ext-tab:focus-visible {
    outline: 2px solid var(--accent, var(--color-accent));
    outline-offset: 1px;
  }
  .ext-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .ext-row {
    font-size: 0.84rem;
    line-height: 1.45;
  }
  .ext-def {
    color: var(--ink, var(--color-fg));
  }
  .ext-pos {
    font-style: italic;
    font-size: 0.74rem;
    color: var(--ink-3, var(--color-fg-muted));
    margin-right: 0.3rem;
  }
  /* Examples are hidden behind a hover/focus icon to keep the entry compact. */
  .ext-ex {
    position: relative;
    display: inline-flex;
    margin-left: 0.3rem;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    cursor: help;
    vertical-align: baseline;
  }
  .ext-ex-icon {
    font-size: 0.72rem;
    color: var(--ink-3, var(--color-fg-muted));
  }
  .ext-ex-pop {
    display: none;
    position: absolute;
    /* Anchor to the icon's right edge so the popover opens leftward into
       the panel. The ❝ trigger sits at the end of each definition, near
       the panel's right edge, so a left-anchored popover ran off-screen. */
    right: 0;
    top: 1.3em;
    z-index: 5;
    min-width: 12rem;
    max-width: 18rem;
    padding: 0.4rem 0.55rem;
    background: var(--card, var(--color-bg));
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 6px;
    box-shadow: 0 6px 20px color-mix(in oklch, var(--ink, var(--color-fg)) 18%, transparent);
  }
  .ext-ex:hover .ext-ex-pop,
  .ext-ex:focus-within .ext-ex-pop {
    display: grid;
    gap: 0.3rem;
  }
  .ext-ex-item {
    font-size: 0.78rem;
    font-style: italic;
    color: var(--ink-2, var(--color-fg));
  }
  .community-row {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    justify-content: space-between;
  }
  .community-body {
    min-width: 0;
  }
  /* Compact icon buttons for admin moderation — an eye/eye-off toggle that
     doesn't crowd the translation text or the official entries above. */
  .icon-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 0.4rem;
    padding: 0.15rem;
    color: var(--ink-3, var(--color-fg-muted));
    border: none;
    background: transparent;
    border-radius: 6px;
    cursor: pointer;
    line-height: 0;
    vertical-align: middle;
  }
  .icon-button:hover {
    color: #b91c1c;
    background: color-mix(in oklch, #b91c1c 8%, transparent);
  }
  .icon-button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  /* The collapsed "N hidden" control + its revealed list. */
  .hidden-reveal {
    list-style: none;
    margin-top: 0.25rem;
  }
  .hidden-reveal-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.1rem 0.3rem;
    font: inherit;
    font-size: 0.72rem;
    color: var(--ink-3, var(--color-fg-muted));
    border: none;
    background: transparent;
    cursor: pointer;
  }
  .hidden-reveal-toggle:hover {
    color: var(--ink-2, var(--color-fg));
  }
  .hidden-list {
    list-style: none;
    margin: 0.25rem 0 0;
    padding: 0;
  }
  /* A hidden community row (only admins see it, in the reveal list) reads as
     struck-out and dimmed to signal it's suppressed for readers. */
  .community-row.hidden-row .community-text {
    text-decoration: line-through;
    opacity: 0.6;
  }
  .report-button {
    margin-left: 0.5rem;
    padding: 0.05rem 0.4rem;
    font: inherit;
    font-size: 0.66rem;
    color: var(--ink-3, var(--color-fg-muted));
    border: 1px solid var(--rule, var(--color-border));
    background: var(--paper, var(--color-bg));
    border-radius: 999px;
    cursor: pointer;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .report-button:hover {
    color: #b91c1c;
    border-color: #fecaca;
  }
  .reported-badge {
    margin-left: 0.5rem;
    padding: 0.1rem 0.5rem;
    font-size: 0.66rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-3, var(--color-fg-muted));
    background: color-mix(in oklch, var(--ink, var(--color-fg)) 6%, transparent);
    border-radius: 999px;
  }
  .vote-controls {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  .vote-button {
    width: 28px;
    height: 28px;
    border-radius: 7px;
    border: 1px solid var(--rule, var(--color-border));
    background: var(--paper, var(--color-bg));
    color: var(--ink-3, var(--color-fg-muted));
    cursor: pointer;
    font: inherit;
    line-height: 1;
  }
  .vote-button[data-active='1'] {
    color: var(--ink, var(--color-fg));
    border-color: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 22%,
      var(--rule, var(--color-border))
    );
    background: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 7%,
      var(--paper, var(--color-bg))
    );
  }
  .vote-button:disabled {
    opacity: 0.55;
    cursor: wait;
  }
  .vote-score {
    min-width: 1.4rem;
    text-align: center;
    font-family: var(--font-mono-display, var(--font-mono));
    font-size: 0.76rem;
    color: var(--ink-2, var(--color-fg));
  }
  .personal-row {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .personal-body {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.3rem;
  }
  .personal-text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .personal-actions {
    margin-left: auto;
    display: inline-flex;
    gap: 0.3rem;
  }
  .row-action {
    padding: 0.1rem 0.55rem;
    background: transparent;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 999px;
    font: inherit;
    font-size: 0.7rem;
    color: var(--ink-3, var(--color-fg-muted));
    cursor: pointer;
  }
  .row-action:hover:not([disabled]) {
    color: var(--ink, var(--color-fg));
    border-color: color-mix(
      in oklch,
      var(--ink, var(--color-fg)) 22%,
      var(--rule, var(--color-border))
    );
  }
  .row-action.danger:hover:not([disabled]) {
    color: #b91c1c;
    border-color: #fecaca;
  }
  .row-action[disabled] {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .muted {
    color: var(--ink-3, var(--color-fg-muted));
  }
  .small {
    font-size: 0.75rem;
  }
  .err {
    color: var(--rose, #b03131);
  }

  .add-toggle {
    margin-top: 0.6rem;
    width: 100%;
    padding: 0.5rem 0.7rem;
    background: transparent;
    border: 1px dashed var(--rule, var(--color-border));
    border-radius: 8px;
    color: var(--ink-3, var(--color-fg-muted));
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
    text-align: center;
  }
  .add-toggle:hover,
  .add-toggle:focus-visible {
    border-color: var(--accent, var(--color-accent));
    color: var(--ink, var(--color-fg));
    border-style: solid;
  }
  .add-form {
    margin-top: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .add-form textarea {
    width: 100%;
    padding: 0.55rem 0.7rem;
    font: inherit;
    font-size: 0.85rem;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 8px;
    background: var(--card, var(--color-bg));
    color: var(--ink, var(--color-fg));
    resize: vertical;
  }
  .official-row {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .official-body {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.3rem;
  }
  .sp-correction-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.85rem;
  }
  .dictionary-entries {
    margin-top: 0.85rem;
  }
  .dictionary-entries summary {
    padding-block: 0.25rem;
    font-size: 0.85rem;
    color: var(--ink-3, var(--color-fg-muted));
    cursor: pointer;
  }
  .alt-toggle {
    margin-top: 0.85rem;
    background: transparent;
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 999px;
    padding: 0.4rem 0.85rem;
    font: inherit;
    font-size: 0.78rem;
    color: var(--ink-3, var(--color-fg-muted));
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }
  .alt-toggle .chev {
    display: inline-block;
    transition: transform 140ms ease;
    font-size: 0.95rem;
    line-height: 0.8;
  }
  .alt-toggle .chev[data-open='1'] {
    transform: rotate(90deg);
  }
  .alt-list {
    list-style: none;
    margin: 0.6rem 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }
  .alt {
    border: 1px solid var(--rule, var(--color-border));
    border-radius: 8px;
    padding: 0.55rem 0.7rem;
    background: var(--card, var(--color-bg));
  }
  .alt-head {
    flex-wrap: wrap;
    display: flex;
    align-items: baseline;
    gap: 0.55rem;
    margin-bottom: 0.2rem;
  }
  .alt-h {
    font-family: var(--font-serif-dev, var(--font-serif));
    font-size: 1.05rem;
    color: var(--ink, var(--color-fg));
  }
  :global(.alt-pos-pill) {
    max-width: 100%;
  }
  .alt-gloss {
    margin: 0 0 0.45rem;
    font-size: 0.82rem;
    color: var(--ink-2, var(--color-fg));
    line-height: 1.35;
  }
  .alt-pick {
    background: var(--accent, var(--color-accent));
    color: var(--accent-ink, var(--color-bg));
    border: 0;
    border-radius: 6px;
    padding: 0.35rem 0.7rem;
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
  }
  .alt-pick:disabled {
    opacity: 0.6;
    cursor: progress;
  }

  /* number-only token block. */
  .num-title {
    display: flex;
    align-items: baseline;
    gap: 0.65rem;
  }
  .num-native {
    color: var(--ink-3, var(--color-fg-muted));
    font-size: 0.62em;
  }
  .num-block {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    margin-top: 0.75rem;
    padding-top: 0.7rem;
    border-bottom: 1px solid var(--rule-2, var(--color-border));
    border-top: 1px solid var(--rule-2, var(--color-border));
    padding-bottom: 0.75rem;
  }
  .num-entry {
    display: grid;
    grid-template-columns: 4.5rem 1fr;
    grid-template-rows: auto auto;
    column-gap: 0.65rem;
    row-gap: 0.1rem;
    align-items: baseline;
  }
  .num-lang {
    grid-column: 1;
    grid-row: 1 / span 2;
    font-size: 0.66rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3, var(--color-fg-muted));
    align-self: center;
  }
  .num-spelled {
    grid-column: 2;
    grid-row: 1;
    font-family: var(--font-serif-dev, var(--font-serif));
    font-size: 1rem;
    color: var(--ink, var(--color-fg));
  }
  .num-roman {
    grid-column: 2;
    grid-row: 2;
    font-family: var(--font-mono-display, var(--font-mono));
    font-size: 0.78rem;
    color: var(--ink-3, var(--color-fg-muted));
  }
</style>
