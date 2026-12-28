import type { LemmaGrammar } from './grammar.js';
import type { Relation, RelationReview, RelatedWord } from './relations.js';
export const partsOfSpeech = {
  NOUN: 'noun',
  PROPN: 'proper noun',
  VERB: 'verb',
  AUX: 'auxiliary verb',
  ADJ: 'adjective',
  ADV: 'adverb',
  ADP: 'adposition',
  CCONJ: 'coordinating conjunction',
  SCONJ: 'subordinating conjunction',
  DET: 'determiner',
  INTJ: 'interjection',
  NUM: 'numeral',
  PART: 'particle',
  PRON: 'pronoun',
  VBASE: 'verbal base',
  ONOM: 'onomatopoeia',
};

export type Slot = {
  id: string;
  label: string;
  forms: string[];
  include: boolean;
  applicability: 'applicable' | 'unknown' | 'not_applicable';
};
export type Inventory = {
  version: string;
  lemma: string;
  pos: string;
  paradigm: string;
  slots: Slot[];
};
export type Excerpt = { url: string; original: string; english: string };

export function canMatchAfterPossessive(language: string, lemma: string) {
  return language === 'hi' && /^के\s+\S/u.test(lemma.trim());
}

// The dot is editor notation. Matching always uses the unmarked spelling.
export function parseAlternativeHeadwords(values: string[]) {
  const alternatives = new Set<string>();
  const hiddenAlternatives = new Set<string>();
  for (const value of values) {
    const marked = value.startsWith('.');
    const word = (marked ? value.slice(1) : value).replace(/^\\(?=[.\\])/u, '').trim();
    if (!word) continue;
    alternatives.add(word);
    if (marked) hiddenAlternatives.add(word);
  }
  return { alternatives: [...alternatives], hiddenAlternatives: [...hiddenAlternatives] };
}

export function formatAlternativeHeadwords(words: string[], hidden: string[] = []) {
  const marked = new Set(hidden);
  return words.map((word) => (marked.has(word) ? '.' : '') + word.replace(/^[.\\]/u, '\\$&'));
}

export type Draft = LemmaGrammar & {
  id: string | null;
  version: string;
  relations?: (Relation & { target?: Match })[];
  reviewed?: RelationReview[];
  lemma: string;
  pos: string;
  meaning: string;
  paradigm: string;
  singularOnly?: boolean;
  alternatives: string[];
  hiddenAlternatives?: string[];
  afterPossessivePronoun?: boolean;
  other: string[];
  excluded: string[];
  loan: boolean;
  inventory: Inventory | null;
  excerpts: Excerpt[];
};

export function supportsNounNumber(language: string, pos: string) {
  return language === 'ru' && ['NOUN', 'PROPN'].includes(pos.toUpperCase());
}

// A surname includes the family plural by default. Keep both numbers for older entries.
export function singularOnly(draft: Draft) {
  return draft.singularOnly ?? (!draft.id && draft.pos.toUpperCase() === 'PROPN' && draft.paradigm !== 'ru-surname-ov');
}

export function emptyDraft(lemma = '', pos = 'NOUN'): Draft {
  return {
    id: null,
    version: '',
    relations: [],
    lemma,
    pos,
    meaning: '',
    paradigm: 'invariant',
    alternatives: [],
    other: [],
    excluded: [],
    loan: false,
    inventory: null,
    excerpts: [],
  };
}
export type Match = LemmaGrammar & { id: string; englishLoan?: boolean; lemma: string; alternativeHeadwords?: string[]; pos: string; meaning: string };
export type WorkshopWord = {
  related?: RelatedWord[];
  reviews?: RelationReview[];
  draft: Draft;
  external: string;
  evidence: Excerpt[];
  group: string[];
  uses: Match[];
};

export function blankWorkshopWord(lemma = '', pos = 'NOUN'): WorkshopWord {
  return { draft: emptyDraft(lemma, pos), evidence: [], group: [], external: '', uses: [] };
}

export type ReviewItem = {
  occurrence?: string;
  id: string | null;
  pos: string | null;
  word: string;
  kind: string;
  count: number;
  samples: {
    chapterId?: string;
    start?: number;
    hash?: string;
    book: string;
    chapter: number;
    token: number;
    context: { before: string; match: string; after: string };
    count: number;
  }[];
};
export type Reference = { provider: string; label: string; source_url: string };

export type ReportOption = { name: string; label: string; action: 'merge' | 'delete' };

export type WorkshopReport = {
  fingerprint: string;
  rows: {
    id: string | null;
    target?: string;
    lemma: string;
    pos: string;
    target_lemma?: string;
    recommendation?: string;
    reason: string;
    blocked?: string;
    state: string;
  }[];
};
