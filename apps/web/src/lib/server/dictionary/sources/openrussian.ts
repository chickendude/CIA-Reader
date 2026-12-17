import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { LemmaGrammar } from '../../../dictionary/grammar.js';
import { russianWord, type RussianEntry } from './russian-words.js';

type OpenWord = {
  id: string;
  word: string;
  accented: string;
  pos: string;
  rank: string;
  gender?: string;
  animate?: string;
  aspect?: string;
  partner?: string;
  meanings: [number, string, string][];
  forms: Record<string, string>;
  related: [string, string][];
};

const parts: Record<string, string> = {
  noun: 'NOUN',
  adjective: 'ADJ',
  verb: 'VERB',
  adverb: 'ADV',
  pronoun: 'PRON',
};
const gender: Record<string, LemmaGrammar['gender']> = {
  m: 'masculine',
  f: 'feminine',
  n: 'neuter',
  both: 'common',
};
const attribution = 'OpenRussian.org (CC BY-SA)';
const bare = (s: string) => s.replace(/\u0301/gu, '');

function properties(row: OpenWord): LemmaGrammar {
  if (row.pos === 'noun')
    return {
      gender: gender[row.gender ?? ''],
      animacy: row.animate === '1' ? 'animate' : row.animate === '0' ? 'inanimate' : undefined,
    };
  if (row.pos === 'verb')
    return {
      aspect:
        row.aspect === 'both'
          ? 'biaspectual'
          : row.aspect === 'perfective' || row.aspect === 'imperfective'
            ? row.aspect
            : undefined,
    };
  return {};
}

export async function* readOpenRussian(path: string) {
  const input = createReadStream(path, { encoding: 'utf8' });
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const row = JSON.parse(line) as OpenWord;
    const headword = russianWord((row.accented || row.word).replaceAll("'", '́'));
    if (!headword || bare(headword) !== row.word) continue;
    const forms = Object.keys(row.forms).filter(
      (s) => russianWord(s) && !s.includes(' ') && bare(s) !== row.word,
    );
    yield { row, headword, forms };
  }
}

export async function supplementRussian(
  roots: Map<string, RussianEntry[]>,
  path: string,
  review: (issue: Record<string, unknown>) => void,
) {
  const incoming = new Map<string, RussianEntry[]>();
  const titles = new Set<string>();
  for (const group of roots.values()) {
    for (const entry of group) titles.add(bare(entry.headword).toLowerCase());
  }
  for await (const { row, headword, forms } of readOpenRussian(path)) {
    const pos = parts[row.pos];
    if (!pos || !row.meanings.length || !Number(row.rank)) continue;
    const key = pos + ':' + row.word;
    const existing = roots.get(key);
    const props = properties(row);
    const evidence = {
      id: row.id,
      license: 'CC BY-SA',
      source: attribution,
      source_url: 'https://en.openrussian.org/ru/' + encodeURIComponent(row.word),
      related: row.related,
      partner: row.partner,
    };
    if (!existing) {
      // The sources classify some of the same words differently, especially
      // place names. A conflicting label alone is insufficient for a new entry.
      if (titles.has(row.word.toLowerCase())) continue;
      const translations = row.meanings.map(([, body, id]) => ({
        sourceId: 'openrussian:en:' + id,
        body,
      }));
      const group = incoming.get(key) ?? [];
      group.push({
        headword,
        pos,
        ...props,
        script: 'Cyrl',
        sourceId: 'openrussian:' + row.id,
        translations,
        glossDefault: translations.map((t) => t.body).join('; '),
        frequencyRank: Number(row.rank),
        sourceAttribution: attribution,
        evidence,
        forms: forms.map((surface) => ({ surface })),
      });
      incoming.set(key, group);
      continue;
    }
    const matches = existing.filter((entry) => entry.headword === headword);
    if (matches.length !== 1) continue;
    const entry = matches[0]!;
    const conflicts = (Object.keys(props) as (keyof LemmaGrammar)[]).filter(
      (k) => props[k] && entry[k] && props[k] !== entry[k],
    );
    entry.frequencyRank = Number(row.rank);
    entry.evidence.openrussian = evidence;
    if (conflicts.length) {
      review({
        issue: 'source disagreement',
        sourceId: entry.sourceId,
        openRussian: row.id,
        conflicts,
      });
      for (const field of conflicts) delete entry[field];
      entry.evidence.conflicts = [...((entry.evidence.conflicts as string[]) ?? []), ...conflicts];
      continue;
    }
    const known = new Set(entry.forms.map((f) => bare(f.surface)));
    const extra = forms.filter((s) => !known.has(bare(s)));
    entry.forms.push(...extra.map((surface) => ({ surface })));
    entry.evidence.openrussian = { ...evidence, forms: extra.map((s) => [s, row.forms[s]]) };
  }
  for (const [key, group] of incoming) roots.set(key, group);
}
