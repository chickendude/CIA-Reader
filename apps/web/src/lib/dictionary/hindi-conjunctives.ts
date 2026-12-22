import { normalizeHindiForm } from './hindi-patterns.ts';
import type { MergeToken, WordMerge, WordMergeSpan } from './word-merge';

// A separate कर can also be an independent word. Only offer a merge when
// the joined spelling is a known verb form and let the reviewer decide.
export function hindiConjunctiveSpans(tokens: MergeToken[]) {
  const spans: WordMergeSpan[] = [];
  for (let i = 2; i < tokens.length; i++) {
    const suffix = tokens[i]!;
    if (!suffix.isWord || suffix.surface !== 'कर') continue;
    const stem = tokens[i - 2]!, gap = tokens[i - 1]!;
    if (!stem.isWord || gap.isWord || !/^[\p{Zs}\t]+$/u.test(gap.surface) ||
      stem.idx + 1 !== gap.idx || gap.idx + 1 !== suffix.idx) continue;
    const word = normalizeHindiForm(stem.surface);
    if (!/^[\p{Script=Devanagari}]+$/u.test(word)) continue;
    spans.push({ first: stem.idx, last: suffix.idx, surface: stem.surface + gap.surface + suffix.surface,
      joined: word + suffix.surface });
  }
  return spans;
}

export function matchHindiConjunctives(
  spans: WordMergeSpan[], forms: { id: string; headword: string; pos: string; surface: string }[],
): WordMerge[] {
  const verbs = Map.groupBy(forms.filter(f => f.pos === 'VERB'), f => f.surface);
  return spans.flatMap(span => (verbs.get(span.joined) ?? []).map(({ id, headword, pos }) =>
    ({ ...span, lemmaId: id, headword, pos })));
}
