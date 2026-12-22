import { expect, it } from 'vitest';
import { hindiConjunctiveSpans, matchHindiConjunctives } from './hindi-conjunctives';

function pair(gap: string) {
  return [
    { idx: 7, surface: 'भाग', isWord: true },
    { idx: 8, surface: gap, isWord: false },
    { idx: 9, surface: 'कर', isWord: true },
  ];
}

it('preserves the printed spacing and matches only the exact joined verb form', () => {
  const spans = hindiConjunctiveSpans(pair('  '));
  const verb = { id: 'run', pos: 'VERB', headword: 'भागना', surface: 'भागकर' };
  expect(matchHindiConjunctives(spans, [
    verb,
    { ...verb, id: 'noun', pos: 'NOUN' },
    { ...verb, id: 'other', surface: 'भाग' },
  ])).toEqual([{
    first: 7, last: 9, surface: 'भाग  कर', joined: 'भागकर', lemmaId: 'run', headword: 'भागना', pos: 'VERB',
  }]);
});

it('keeps syllables, line breaks and nonadjacent tokens out of conjunctive matches', () => {
  for (const gap of ['-', '\n', '। ']) expect(hindiConjunctiveSpans(pair(gap))).toEqual([]);
  const tokens = pair(' ');
  tokens[2]!.idx++;
  expect(hindiConjunctiveSpans(tokens)).toEqual([]);
});
