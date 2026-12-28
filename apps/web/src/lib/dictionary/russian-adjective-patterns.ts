import type { RussianPattern } from './russian-patterns';
import { key, suffix } from './russian-stress';

const agreement = [
  ['m-sg', 'masculine'], ['f-sg', 'feminine'], ['n-sg', 'neuter'], ['pl', 'plural'],
] as const;

type Cell = string | string[];

function row(name: string, ...cells: [Cell, Cell, Cell, Cell]) {
  return agreement.map(([id, label], index) => {
    const cell = cells[index]!;
    return {
      id: name.toLowerCase() + '-' + id,
      label: name + ' ' + label,
      forms: Array.isArray(cell) ? cell : [cell],
    };
  });
}

// The ending alone cannot distinguish во́лчий (во́лчья) from горя́чий (горя́чая).
// These adjectives keep stem stress and use ь before the agreement endings.
const possessives = new Set([
  'бараний', 'беличий', 'божий', 'бычий', 'волчий', 'вороний', 'девичий', 'заячий',
  'кошачий', 'кроличий', 'лисий', 'медвежий', 'овечий', 'охотничий', 'птичий',
  'рыбачий', 'рыбий', 'собачий', 'телячий', 'черепаший', 'щучий',
]);

function decline(lemma: string) {
  const word = key(lemma);
  const possessive = possessives.has(word);
  const stem = lemma.replace(/[ыио]\u0301?й$/iu, possessive ? 'ь' : '');
  const endingStress = word.endsWith('ой');
  const form = suffix(lemma, stem, endingStress);
  const soft = possessive || word.endsWith('ний');
  // After ж, ч, ш, щ the unstressed endings use е, but the feminine still takes -ая.
  const useE = soft || (!endingStress && /[жчшщ]$/iu.test(stem));
  const useI = soft || /[гкхжчшщ]$/iu.test(stem);
  const direct = possessive
    ? { feminine: 'я', neuter: 'е', plural: 'и', accusative: 'ю' }
    : {
      feminine: soft ? 'яя' : 'ая', neuter: useE ? 'ее' : 'ое',
      plural: useI ? 'ие' : 'ые', accusative: soft ? 'юю' : 'ую',
    };
  const neuter = form(direct.neuter);
  const feminine = form(useE ? 'ей' : 'ой');
  const genitive = form(useE ? 'его' : 'ого');
  const dative = form(useE ? 'ему' : 'ому');
  const instrumental = form(useI ? 'им' : 'ым');
  const prepositional = form(useE ? 'ем' : 'ом');
  const plural = form(direct.plural);
  const oblique = form(useI ? 'их' : 'ых');

  return [
    ...row('Nominative', lemma, form(direct.feminine), neuter, plural),
    ...row('Genitive', genitive, feminine, genitive, oblique),
    ...row('Dative', dative, feminine, dative, instrumental),
    // The modified noun determines animacy, so both accusatives belong in the preview.
    ...row('Accusative', [lemma, genitive], form(direct.accusative), neuter, [plural, oblique]),
    ...row('Instrumental', instrumental, [feminine, form(useE ? 'ею' : 'ою')], instrumental, form(useI ? 'ими' : 'ыми')),
    ...row('Prepositional', prepositional, feminine, prepositional, oblique),
  ];
}

function qualitative(lemma: string) {
  const stem = lemma.slice(0, -2);
  // A fleeting е appears only in the short masculine form, as in поня́тен.
  const masculine = stem.replace(/н$/iu, 'ен');
  return [
    ...decline(lemma),
    ...row('Short', masculine, stem + 'а', stem + 'о', stem + 'ы'),
    { id: 'comparative', label: 'Comparative', forms: [stem + 'ее', stem + 'ей'] },
    ...decline(stem + 'ейший').map(slot => ({
      ...slot, id: 'superlative-' + slot.id, label: 'Superlative ' + slot.label,
    })),
  ];
}

export const russianAdjectivePatterns: RussianPattern[] = [
  {
    id: 'ru-adj-full',
    label: 'Full forms only (но́вый, си́ний, большо́й)',
    applies(lemma, pos) {
      const word = key(lemma.trim());
      return pos.toUpperCase() === 'ADJ' &&
        (possessives.has(word) || /^[а-яё]+(?:ый|ой|[гкхжчшщн]ий)$/u.test(word));
    },
    slots: decline,
  },
  {
    id: 'ru-adj-qualitative',
    label: 'Full, short and comparison forms (поня́тный, поня́тен, поня́тнее)',
    applies: (lemma, pos) => pos.toUpperCase() === 'ADJ' &&
      /^[а-яё]+(?:[бвгджзкпрстфхцчшщ]н|ив)ый$/u.test(key(lemma.trim())),
    slots: qualitative,
  },
];
