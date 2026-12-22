import type { LanguageCode } from '@ciareader/shared-types';
import { genders, animacies, aspects, motions, type GrammarChoices, type LemmaGrammar } from './grammar';
import { russianPatterns } from './russian-patterns';
import { reviewHref, type ReviewTarget } from './context-review';
import { hindiPatterns, normalizeHindiForm } from './hindi-patterns';
import { partsOfSpeech, type Inventory } from './workshop';
import { relatedWord, russianCounterparts, type RelationRule } from './relations';

export type PatternOptions = LemmaGrammar & { alternatives?: string[]; singularOnly?: boolean };

type PatternChoice = { id: string; label: string; singularLabel?: string };

export interface DictionaryPattern extends PatternChoice {
  applies: (lemma: string, pos: string, grammar?: LemmaGrammar) => boolean;
  forms: (lemma: string, options?: PatternOptions) => string[];
  slots?: (lemma: string, options?: PatternOptions) => { id: string; label: string; forms?: string[] }[];
}

interface DictionaryProfile {
  relations: RelationRule[];
  patterns: (lemma: string, pos: string, current: string, grammar?: LemmaGrammar) => PatternChoice[];
  normalize: (word: string) => string;
  partsOfSpeech: Record<string, string>;
  grammar: Record<string, GrammarChoices>;
  spellingKey: (word: string) => string;
  strictPartsOfSpeech: boolean;
  requiresStoredEntry: boolean;
  slotSource?: string;
  sources: { id: string; name: string; domain: string }[];
  phraseWord: RegExp;
  verbHint?: (word: string) => boolean;
  negativeVariants?: readonly string[];
  reviewHref?: (from: URL, target?: ReviewTarget) => string;
  preferenceKey?: string;
  inventory: (lemma: string, pos: string, paradigm: string, options?: PatternOptions) => Inventory;
  generate: (lemma: string, pos: string, paradigm: string, options?: PatternOptions) => string[];
}

export function savedFormProfile(rules: DictionaryPattern[] = []): DictionaryProfile {
  return {
    relations: [relatedWord],
    grammar: {},
    spellingKey: (word) => word.toLowerCase(),
    strictPartsOfSpeech: false,
    requiresStoredEntry: false,
    sources: [],
    phraseWord: /^[\p{L}][\p{L}\p{M}\u200c\u200d]*(?:[-'’־׳״][\p{L}][\p{L}\p{M}\u200c\u200d]*)*$/u,
    normalize: (word) => word.trim().replace(/\s+/gu, ' ').normalize('NFC'),
    partsOfSpeech: Object.fromEntries(
      Object.entries(partsOfSpeech).filter(([pos]) => pos !== 'VBASE' && pos !== 'ONOM'),
    ),
    patterns: (lemma, pos, _current, grammar) => [
      { id: 'invariant', label: 'No generated forms' },
      ...rules.filter((rule) => rule.applies(lemma, pos, grammar)),
    ],
    inventory: (lemma, pos, paradigm, options) => ({
      version: '1',
      lemma,
      pos,
      paradigm,
      slots: (
        rules.find((rule) => rule.id === paradigm && rule.applies(lemma, pos, options))?.slots?.(lemma, options) ?? []
      ).map(({ id, label, forms = [] }) => ({
        id,
        label,
        forms,
        include: false,
        applicability: 'unknown',
      })),
    }),
    generate: (lemma, pos, paradigm, options) => {
      if (paradigm === 'invariant') return [];
      const rule = rules.find((rule) => rule.id === paradigm && rule.applies(lemma, pos, options));
      if (!rule) throw new Error('Choose a pattern for this part of speech and spelling');
      return rule.forms(lemma, options);
    },
  };
}

const savedForms = savedFormProfile();
const russianNoun = { gender: genders, animacy: animacies };
const hindiNoun = { gender: ['masculine', 'feminine'] } as const;
const russianVerb = { aspect: aspects, motion: motions };

const profiles: Partial<Record<LanguageCode, DictionaryProfile>> = {
  ru: {
    ...savedFormProfile(russianPatterns),
    reviewHref: (from, target) => reviewHref('ru', from, target),
    relations: [...russianCounterparts, relatedWord],
    grammar: { NOUN: russianNoun, PROPN: russianNoun, VERB: russianVerb, AUX: russianVerb },
    spellingKey: (word) => word.toLowerCase().replace(/\u0301/gu, ''),
  },
  hi: {
    ...savedForms,
    grammar: { NOUN: hindiNoun, PROPN: hindiNoun },
    spellingKey: (word) => word,
    strictPartsOfSpeech: true,
    requiresStoredEntry: true,
    slotSource: 'Wiktionary',
    sources: [
      { id: 'hindwi', name: 'Hindwi', domain: 'hindwidictionary.com' },
      { id: 'rekhta', name: 'Rekhta', domain: 'rekhtadictionary.com' },
    ],
    phraseWord: /^(?=.*\p{L})[\p{Script_Extensions=Devanagari}\p{M}\p{N}]+$/u,
    verbHint: (word) => word.endsWith('ना'),
    negativeVariants: ['न', 'नहीं'],
    reviewHref: (from, target) => reviewHref('hi', from, target),
    preferenceKey: 'hindi',
    normalize: normalizeHindiForm,
    partsOfSpeech,
    patterns: hindiPatterns,
  },
};

// Compare normalized spellings without losing explicit ё in the observed text.
export function matchesRussian(observed: string, saved: string) {
  if (observed.length !== saved.length) return false;
  for (let i = 0; i < observed.length; i++) {
    if (observed[i] !== saved[i] && !(observed[i] === 'е' && saved[i] === 'ё')) return false;
  }
  return true;
}

export function dictionaryProfile(language: LanguageCode) {
  return profiles[language] ?? savedForms;
}

export function workshopPath(language: LanguageCode) {
  return `/dictionary/${language}`;
}
