import { supplementRussian } from './openrussian.js';
import { russianWord, type RussianEntry } from './russian-words.js';
import { existsSync } from 'node:fs';
import { writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { LemmaGrammar } from '../../../dictionary/grammar.js';
import type { DictionaryImportSource } from '../types.js';
import {
  mapKaikkiPos,
  readKaikkiFile,
  resolvePath,
  type KaikkiEntry,
  type KaikkiSense,
} from './kaikki.js';
import { russianSeedEntries } from './russian-seed.js';

const ignored =
  /^(?:archaic|obsolete|dated|pre-reform|pre-revolutionary|historical-spelling|misspelling|proscribed|nonstandard|romanization|romanisation|transliteration|table-tags|class|inflection-template|error-.*)$/;
const inflection =
  /^(?:nominative|accusative|genitive|dative|instrumental|prepositional|vocative|locative|partitive|singular|plural|past|present|future|imperative|indicative|participle|infinitive|adverbial|short-form|comparative|superlative|first-person|second-person|third-person)$/;
const relation =
  /^(?:imperfective|perfective|unidirectional|multidirectional|related|diminutive|augmentative|relational|noun-from-verb|derived)$/;
const seeds = new Map(russianSeedEntries.map((e) => [e.sourceId, e]));

const bare = (s: string) => s.normalize('NFC').replace(/\u0301/gu, '');
const key = (word: string, pos: string) => pos + ':' + bare(word);

function lexical(sense: KaikkiSense) {
  // Wiktextract also uses form_of for distinct derived nouns such as diminutives.
  if (
    sense.tags?.some((t) =>
      ['diminutive', 'augmentative', 'endearing', 'pejorative'].includes(t),
    ) ||
    sense.glosses?.some((g) => /^(?:female|male) equivalent of /i.test(g))
  )
    return true;
  return (
    !sense.form_of?.length && !sense.tags?.some((t) => ['form-of', 'inflection-of'].includes(t))
  );
}

function grammar(
  raw: KaikkiEntry,
  pos: string,
  senses: KaikkiSense[],
  conflicts: string[],
): LemmaGrammar {
  const tags = new Set([
    ...(raw.tags ?? []),
    ...senses.flatMap((s) => s.tags ?? []),
    ...(raw.forms?.filter((f) => f.tags?.includes('canonical')).flatMap((f) => f.tags ?? []) ?? []),
  ]);
  for (const cat of raw.categories ?? []) {
    const name = typeof cat === 'string' ? cat : cat.name;
    const match = name?.match(
      /^Russian (unidirectional|multidirectional|biaspectual|imperfective|perfective) verbs$/i,
    );
    if (match) tags.add(match[1]!.toLowerCase());
    if (name === 'Russian verbs of motion') tags.add('motion');
  }
  for (const template of raw.head_templates ?? []) {
    const args = template.args;
    if (template.name === 'ru-verb') {
      if (args?.['2'] === 'both') tags.add('biaspectual');
      if (args?.['2'] === 'impf') tags.add('imperfective');
      if (args?.['2'] === 'pf') tags.add('perfective');
    }
    if (args?.a === 'an') tags.add('animate');
    if (args?.a === 'in') tags.add('inanimate');
  }
  function one<T extends string>(property: string, ...choices: T[]): T | undefined {
    const values = choices.filter((t) => tags.has(t));
    if (values.length < 2) return values[0];
    conflicts.push(property);
    return undefined;
  }
  if (pos === 'NOUN' || pos === 'PROPN')
    return {
      gender:
        tags.has('by-personal-gender') || tags.has('common-gender')
          ? 'common'
          : one('gender', 'masculine', 'feminine', 'neuter'),
      animacy: one('animacy', 'animate', 'inanimate'),
    };
  if (pos === 'VERB')
    return {
      aspect: tags.has('biaspectual') ? 'biaspectual' : one('aspect', 'imperfective', 'perfective'),
      motion:
        one('motion', 'unidirectional', 'multidirectional') ??
        (tags.has('motion') && !conflicts.includes('motion') ? 'unspecified' : undefined),
    };
  return {};
}

function tableForms(raw: KaikkiEntry, headword: string, related: unknown[]) {
  const forms = new Set<string>();
  let skip = false;
  for (const f of raw.forms ?? []) {
    const tags = f.tags ?? [];
    if (tags.includes('table-tags')) skip = /obsolete|pre-reform|pre-1918|dated/i.test(f.form);
    // The shared personal pronoun table contains *all* pronouns in one grid.
    // Use the individual form records for these instead.
    if (tags.includes('inflection-template')) skip ||= f.form === 'g' || /-old$/.test(f.form);
    if (tags.some((t) => ignored.test(t)) || (skip && f.source)) continue;
    const word = russianWord(f.form);
    if (!word || bare(word) === bare(headword)) continue;
    if (!f.source && tags.some((t) => relation.test(t))) {
      related.push({ word, tags });
      continue;
    }
    if (!tags.some((t) => inflection.test(t)) || tags.includes('canonical')) continue;
    if (word.includes(' ') && !headword.includes(' ')) continue;
    forms.add(word);
  }
  return forms;
}

type Reference = { surface: string; target: string; pos: string; line: number };
type Review = (issue: Record<string, unknown>) => void;

// Resolve references only after indexing every lexical record. A plain spelling
// cannot decide between homographs with different stress or etymology.
export async function extractRussian(
  records: AsyncIterable<KaikkiEntry> | Iterable<KaikkiEntry>,
  review: Review,
  includeStarter = true,
) {
  const roots = new Map<string, RussianEntry[]>();
  const links: Reference[] = [];
  let line = 0;
  for await (const raw of records) {
    line++;
    if (raw.lang_code !== 'ru') continue;
    const pos = mapKaikkiPos(raw.pos);
    const title = russianWord(raw.word);
    if (!pos || !title) continue;
    const canonical = raw.forms?.find(
      (f) => f.tags?.includes('canonical') && f.form && bare(f.form) === bare(title),
    );
    const headword = (canonical && russianWord(canonical.form)) || title;
    const senses: KaikkiSense[] = [];
    const targets = new Set<string>();
    for (const sense of raw.senses ?? []) {
      if (sense.tags?.some((t) => ignored.test(t))) continue;
      if (lexical(sense)) {
        // The spelling matcher already accepts е in place of ё.
        const alias = sense.alt_of?.some(
          (a) =>
            a.word && a.word.includes('ё') && bare(a.word).replaceAll('ё', 'е') === bare(title),
        );
        if (!alias && !sense.tags?.includes('no-gloss')) senses.push(sense);
        continue;
      }
      for (const link of sense.form_of ?? []) {
        const target = link.word && russianWord(link.word);
        if (target && bare(target) !== bare(headword)) targets.add(target);
        else if (!target) review({ issue: 'invalid reference', line, target: link.word, headword });
      }
    }
    for (const target of targets) {
      links.push({ surface: headword, target, pos, line });
      // Participles can have a separate declension table on their own page.
      if (
        targets.size === 1 &&
        !senses.length &&
        raw.senses?.some((s) => s.tags?.includes('participle'))
      ) {
        for (const surface of tableForms(raw, headword, []))
          links.push({ surface, target, pos, line });
      }
    }
    const meanings = [
      ...new Set(
        senses
          .map((s) =>
            (s.glosses ?? s.english ?? s.raw_glosses ?? [])
              .map((g) => g.trim())
              .filter(Boolean)
              .join(': '),
          )
          .filter(Boolean),
      ),
    ];
    if (!meanings.length) continue;
    const rootKey = key(title, pos);
    const group = roots.get(rootKey) ?? [];
    const etymology = raw.etymology_number ?? 1;
    const ordinal = group.filter((e) => e.evidence.etymology === etymology).length + 1;
    const seed = includeStarter && !group.length ? seeds.get('ru-seed:' + rootKey) : undefined;
    const sourceId = seed?.sourceId ?? `kaikki:ru:${rootKey}:${etymology}:${ordinal}`;
    const conflicts: string[] = [];
    const props = grammar(raw, pos, senses, conflicts);
    if (conflicts.length) review({ issue: 'conflicting properties', sourceId, line, conflicts });
    // Grammar on a related term describes that term. Only headword forms declare counterparts.
    const related: unknown[] = (raw.related ?? [])
      .filter((r) => r.word && russianWord(r.word))
      .map((r) => ({ ...r, kind: 'related' }));
    const forms = tableForms(raw, headword, related);
    if (seed) {
      const known = new Set([...forms].map(bare));
      for (const form of seed.forms ?? []) if (!known.has(form.surface)) forms.add(form.surface);
      for (const field of ['gender', 'aspect', 'motion', 'animacy'] as const) {
        if (!props[field] && !conflicts.includes(field) && seed[field])
          Object.assign(props, { [field]: seed[field] });
      }
    }
    const entry: RussianEntry = {
      sourceId,
      headword,
      pos,
      script: 'Cyrl',
      ...props,
      glossDefault: meanings.join('; '),
      translations: meanings.map((body, i) => ({
        body,
        sourceId: seed && i === 0 ? sourceId + ':en' : sourceId + ':s' + i,
      })),
      forms: [...forms].map((surface) => ({ surface })),
      evidence: {
        title,
        line,
        etymology,
        license: 'CC-BY-SA-4.0',
        source_url: 'https://en.wiktionary.org/wiki/' + encodeURIComponent(title) + '#Russian',
        ...(conflicts.length && { conflicts }),
        ...(related.length && { related }),
        ...(seed && { starter: seed.sourceId }),
      },
    };
    group.push(entry);
    roots.set(rootKey, group);
  }
  for (const link of links) {
    let candidates = roots.get(key(link.target, link.pos)) ?? [];
    if (link.target.includes('́') && candidates.length > 1)
      candidates = candidates.filter((e) => e.headword === link.target);
    if (candidates.length !== 1) {
      review({ issue: candidates.length ? 'ambiguous form_of' : 'unresolved form_of', ...link });
      continue;
    }
    const entry = candidates[0]!;
    if (
      !entry.forms.some(
        (f) =>
          f.surface === link.surface ||
          (!link.surface.includes('́') && bare(f.surface) === link.surface),
      )
    ) {
      entry.forms.push({ surface: link.surface });
    }
    const lines = (entry.evidence.form_of_lines ??= []) as number[];
    if (lines.at(-1) !== link.line) lines.push(link.line);
  }
  for (const group of roots.values()) {
    for (const entry of group) {
      const stressed = new Set(
        entry.forms.filter((f) => f.surface.includes('́')).map((f) => bare(f.surface)),
      );
      entry.forms = entry.forms.filter((f) => !stressed.has(f.surface));
    }
  }
  return roots;
}

async function* entries() {
  const path = resolvePath({
    envVar: 'KAIKKI_RUSSIAN_FILE',
    defaultPath: 'data/dictionaries/kaikki-russian/raw.jsonl',
  });
  const report = path + '.review.jsonl';
  const temp = report + '.' + randomUUID();
  const issues: string[] = [];
  const review: Review = (issue) => issues.push(JSON.stringify(issue) + '\n');
  const roots = await extractRussian(readKaikkiFile(path), review);
  if (!roots.size) throw new Error('No Russian entries found in ' + path);
  const supplement =
    process.env.OPENRUSSIAN_FILE ??
    (!process.env.KAIKKI_RUSSIAN_FILE ? path.replace(/raw\.jsonl$/, 'raw_openrussian.jsonl') : '');
  if (supplement && (process.env.OPENRUSSIAN_FILE || existsSync(supplement))) {
    await supplementRussian(roots, supplement, review);
  }
  try {
    await writeFile(temp, issues.join(''), { flag: 'wx' });
    await rename(temp, report);
  } finally {
    await rm(temp, { force: true });
  }
  issues.length = 0;
  for (const group of roots.values()) yield* group;
}

export const kaikkiRussianSource: DictionaryImportSource = {
  name: 'kaikki-russian',
  language: 'ru',
  sourceAttribution: 'English Wiktionary contributors via Kaikki.org (CC BY-SA 4.0)',
  license: 'CC-BY-SA-4.0',
  batchSize: 1000,
  entries,
};
