/** Compare source coverage before importing. The NLP check exercises the saved database separately. */
import { readFileSync } from 'node:fs';
import { extractRussian } from '../src/lib/server/dictionary/sources/kaikki-russian.js';
import { readKaikkiFile } from '../src/lib/server/dictionary/sources/kaikki.js';
import {
  readOpenRussian,
  supplementRussian,
} from '../src/lib/server/dictionary/sources/openrussian.js';

const dir = 'data/dictionaries/kaikki-russian/';
const normalize = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u0301/g, '');
const words = normalize(
  readFileSync(process.argv[2] ?? 'scripts/russian-passages.txt', 'utf8'),
).match(/[а-яё]+(?:-[а-яё]+)*/gu)!;
const wanted = new Map<string, Set<string>>();
for (const word of words) {
  const folded = word.replaceAll('ё', 'е');
  if (!wanted.has(folded)) wanted.set(folded, new Set());
  wanted.get(folded)!.add(word);
}
const issues = new Map<string, number>();
const review = ({ issue }: Record<string, unknown>) => {
  issues.set(String(issue), (issues.get(String(issue)) ?? 0) + 1);
};

function measure(name: string) {
  const hits = new Map<string, Set<string>>();
  let entries = 0,
    forms = 0;
  function add(id: string, headword: string, surfaces: string[]) {
    entries++;
    forms += surfaces.length;
    for (const spelling of [headword, ...surfaces]) {
      const exact = normalize(spelling);
      const variants = wanted.get(exact.replaceAll('ё', 'е'));
      if (!variants) continue;
      for (const key of variants) {
        if ([...key].some((ch, i) => ch === 'ё' && exact[i] !== 'ё')) continue;
        if (!hits.has(key)) hits.set(key, new Set());
        hits.get(key)!.add(id);
      }
    }
  }
  function report() {
    const missing = words.filter((w) => !hits.has(w));
    console.log({
      name,
      entries,
      forms,
      words: words.length,
      recognized: words.length - missing.length,
      ambiguous: words.filter((w) => (hits.get(w)?.size ?? 0) > 1).length,
      missing,
    });
  }
  return { add, report };
}

const openPath = process.env.OPENRUSSIAN_FILE ?? dir + 'raw_openrussian.jsonl';
const open = measure('OpenRussian');
for await (const { row, headword, forms } of readOpenRussian(openPath))
  open.add(row.id, headword, forms);
open.report();
const roots = await extractRussian(
  readKaikkiFile(process.env.KAIKKI_RUSSIAN_FILE ?? dir + 'raw.jsonl'),
  review,
  false,
);
function report(name: string) {
  const coverage = measure(name);
  for (const group of roots.values()) {
    for (const entry of group)
      coverage.add(
        entry.sourceId,
        entry.headword,
        entry.forms.map((f) => f.surface),
      );
  }
  coverage.report();
}
report('Wiktionary');
await supplementRussian(roots, openPath, review);
report('Combined');
console.log(Object.fromEntries(issues));
