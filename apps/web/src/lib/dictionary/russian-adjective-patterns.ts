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

function decline(lemma: string) {
  const stem = lemma.replace(/[ыио]\u0301?й$/iu, '');
  const word = key(lemma);
  const endingStress = word.endsWith('ой');
  const form = suffix(lemma, stem, endingStress);
  const soft = word.endsWith('ний');
  // After ж, ч, ш, щ the unstressed endings use е, but the feminine still takes -ая.
  const useE = soft || (!endingStress && /[жчшщ]$/iu.test(stem));
  const useI = soft || /[гкхжчшщ]$/iu.test(stem);
  const neuter = form(useE ? 'ее' : 'ое');
  const feminine = form(useE ? 'ей' : 'ой');
  const genitive = form(useE ? 'его' : 'ого');
  const dative = form(useE ? 'ему' : 'ому');
  const instrumental = form(useI ? 'им' : 'ым');
  const prepositional = form(useE ? 'ем' : 'ом');
  const plural = form(useI ? 'ие' : 'ые');
  const oblique = form(useI ? 'их' : 'ых');

  return [
    ...row('Nominative', lemma, form(soft ? 'яя' : 'ая'), neuter, plural),
    ...row('Genitive', genitive, feminine, genitive, oblique),
    ...row('Dative', dative, feminine, dative, instrumental),
    // The modified noun determines animacy, so both accusatives belong in the preview.
    ...row('Accusative', [lemma, genitive], form(soft ? 'юю' : 'ую'), neuter, [plural, oblique]),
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
    applies: (lemma, pos) => pos.toUpperCase() === 'ADJ' &&
      /^[а-яё]+(?:ый|ой|[гкхжчшщн]ий)$/u.test(key(lemma.trim())),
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
