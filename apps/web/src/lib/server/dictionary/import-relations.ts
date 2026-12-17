import { sql } from 'drizzle-orm';
import type { DB } from '../db/index.js';
import type { LemmaGrammar } from '../../dictionary/grammar.js';
import { allows, russianCounterparts, type RelationType } from '../../dictionary/relations.js';

type OpenRussian = { id: string; partner?: string; related?: [string, string][] };
type Entry = LemmaGrammar & {
  id: string;
  headword: string;
  pos: string;
  related: { word: string; tags?: string[]; kind?: string; roman?: string }[] | null;
  supplement: OpenRussian | null;
};
type Link = { a: string; b: string; type: RelationType; source: string };
type Review = { lemma_id: string; spelling: string; type: RelationType; source: string };

const derivationTags = new Set([
  'diminutive',
  'augmentative',
  'relational',
  'noun-from-verb',
  'derived',
]);

function hasDirection(entry: Entry) {
  return entry.motion === 'unidirectional' || entry.motion === 'multidirectional';
}

function spelling(word: string) {
  return word.trim().replaceAll("'", '\u0301').normalize('NFC').toLowerCase();
}

function key(word: string) {
  return spelling(word).replaceAll('\u0301', '');
}

function add(index: Map<string, Entry[]>, name: string, entry: Entry) {
  const rows = index.get(name) ?? [];
  rows.push(entry);
  index.set(name, rows);
}

export function resolveRussianReferences(entries: Entry[]) {
  const names = new Map<string, Entry[]>();
  const ids = new Map<string, Entry[]>();
  for (const entry of entries) {
    add(names, key(entry.headword), entry);
    if (entry.supplement?.id) add(ids, entry.supplement.id, entry);
  }
  const links = new Map<string, Link>();
  const reviews = new Map<string, Review>();
  function resolve(from: Entry, word: string, source: string, tags: string[], openId?: string) {
    const aspect = tags.find((tag) => ['imperfective', 'perfective'].includes(tag));
    const motion = tags.find((tag) => ['unidirectional', 'multidirectional'].includes(tag));
    const aspectPair = aspect || tags.includes('partner');
    // General lists mix distant cognates, "See also" and ordinary associations.
    // Only consider an untyped reference when it can confirm a motion pair.
    const general = !aspectPair && !motion && !tags.some((tag) => derivationTags.has(tag));
    if (general && !hasDirection(from)) return;
    const found = openId ? ids.get(openId) : names.get(key(word));
    if (!found?.length) return;
    const type: RelationType = aspectPair ? 'aspect' : motion || general ? 'motion' : 'related';
    const rule = russianCounterparts.find((r) => r.type === type);
    let targets = found;
    if (!openId && spelling(word).includes('\u0301')) {
      targets = found.filter(
        (t) => !spelling(t.headword).includes('\u0301') || spelling(t.headword) === spelling(word),
      );
    }
    if (rule) targets = targets.filter((t) => allows(rule, t.pos) && allows(rule, from.pos));
    const target = targets[0];
    if (general) {
      if (
        targets.length !== 1 ||
        !target ||
        !hasDirection(target) ||
        from.motion === target.motion ||
        !from.aspect ||
        from.aspect !== target.aspect
      )
        return;
    }
    if (targets.length === 1 && target?.id === from.id) return;
    if (
      !target ||
      targets.length !== 1 ||
      (aspect && target.aspect && aspect !== target.aspect) ||
      (motion && target.motion && motion !== target.motion) ||
      (type === 'aspect' && from.aspect && from.aspect === target.aspect) ||
      (type === 'motion' && from.motion && from.motion === target.motion)
    ) {
      reviews.set(from.id + ':' + type + ':' + word, {
        lemma_id: from.id,
        spelling: word,
        type,
        source,
      });
      return;
    }
    const [a, b] = from.id < target.id ? [from.id, target.id] : [target.id, from.id];
    const pair = a + ':' + b;
    if (type === 'related' && (links.has(pair + 'aspect') || links.has(pair + 'motion'))) return;
    if (type !== 'related') links.delete(pair + 'related');
    links.set(pair + type, { a, b, type, source });
  }
  for (const entry of entries) {
    for (const { word, tags, kind, roman } of entry.related ?? []) {
      // Older snapshots retained romanization only on the general related terms.
      if (word) resolve(entry, word, 'kaikki', kind === 'related' || roman ? [] : (tags ?? []));
    }
    for (const partner of entry.supplement?.partner?.split(';') ?? []) {
      if (partner.trim()) resolve(entry, partner.trim(), 'openrussian', ['partner']);
    }
    if (!hasDirection(entry)) continue;
    for (const [kind, id] of entry.supplement?.related ?? []) {
      const target = ids.get(id)?.[0];
      if (kind === 'related' && target) resolve(entry, target.headword, 'openrussian', [], id);
    }
  }
  return { links: [...links.values()], reviews: [...reviews.values()] };
}

export async function importRussianRelations(tx: Pick<DB, 'execute'>) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ru'),hashtext('kaikki-russian'))`);
  const entries = await tx.execute<Entry>(sql`
    SELECT l.id,l.headword,l.pos,l.aspect,l.motion,
      CASE WHEN l.source_id NOT LIKE 'openrussian:%' THEN e.entry->'related' END related,
      CASE WHEN l.source_id LIKE 'openrussian:%' THEN e.entry ELSE e.entry->'openrussian' END supplement
    FROM lemmas l LEFT JOIN dictionary_entries e ON l.id=e.lemma_id WHERE l.language='ru' ORDER BY l.id`);
  const { links, reviews } = resolveRussianReferences(entries);
  // Reconcile only imported Russian related words. Manual links, removals and
  // review decisions must survive even when a source stops listing the pair.
  const derived = links.filter((link) => link.type === 'related');
  const pending = reviews.filter((review) => review.type === 'related');
  await tx.execute(sql`DELETE FROM lemma_relations r USING lemmas l
    WHERE l.id=r.a AND l.language='ru' AND r.type='related'
      AND r.source IN ('kaikki','openrussian') AND NOT r.removed AND r.note IS NULL
      AND NOT EXISTS (
        SELECT FROM jsonb_to_recordset(${JSON.stringify(derived)}::jsonb) AS keep(a uuid,b uuid,source text)
        WHERE keep.a=r.a AND keep.b=r.b AND keep.source=r.source
      )`);
  await tx.execute(sql`DELETE FROM lemma_relation_reviews r USING lemmas l
    WHERE l.id=r.lemma_id AND l.language='ru' AND r.type='related'
      AND r.source IN ('kaikki','openrussian') AND NOT r.reviewed
      AND NOT EXISTS (
        SELECT FROM jsonb_to_recordset(${JSON.stringify(pending)}::jsonb) AS keep(lemma_id uuid,spelling text)
        WHERE keep.lemma_id=r.lemma_id AND keep.spelling=r.spelling
      )`);
  // A manual decision, including a removal, always owns its pair on later imports.
  for (let i = 0; i < links.length; i += 5000) {
    await tx.execute(sql`INSERT INTO lemma_relations(a,b,type,source)
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(links.slice(i, i + 5000))}::jsonb)
        AS r(a uuid,b uuid,type text,source text) ON CONFLICT DO NOTHING`);
  }
  await tx.execute(sql`INSERT INTO lemma_relation_reviews(lemma_id,spelling,type,source)
    SELECT * FROM jsonb_to_recordset(${JSON.stringify(reviews)}::jsonb)
      AS r(lemma_id uuid,spelling text,type text,source text) ON CONFLICT DO NOTHING`);
  return { links: links.length, reviews: reviews.length };
}
