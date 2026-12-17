import { error } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import type { LanguageCode } from '@ciareader/shared-types';
import { dictionaryProfile } from '$lib/dictionary/profiles';
import {
  allows,
  type Relation,
  type RelatedWord,
  type RelationReview,
} from '$lib/dictionary/relations';
import type { Draft, Match } from '$lib/dictionary/workshop';
import type { DB } from '../db/index.js';

type Executor = Pick<DB, 'execute'>;

export async function relatedWords(conn: Executor, id: string): Promise<RelatedWord[]> {
  const rows = await conn.execute<Match & Pick<Relation, 'type' | 'note'>>(sql`
    SELECT l.id, l.headword lemma, l.pos, l.gender, l.animacy, l.aspect, l.motion,
      left(coalesce(l.gloss_default,''),160) meaning, r.type, r.note
    FROM lemma_relations r JOIN lemmas l ON l.id=CASE WHEN r.a=${id} THEN r.b ELSE r.a END
    WHERE (r.a=${id} OR r.b=${id}) AND NOT r.removed ORDER BY r.type,l.headword,l.id`);
  return rows.map(({ type, note, ...target }) => ({ type, note, targetId: target.id, target }));
}

export async function pendingReviews(conn: Executor, id: string) {
  return [
    ...(await conn.execute<RelationReview>(sql`
    SELECT type, spelling FROM lemma_relation_reviews WHERE lemma_id=${id} AND NOT reviewed
    ORDER BY spelling,type`)),
  ];
}

export async function reviewQueue(
  conn: Executor,
  language: LanguageCode,
  query: string,
  limit: number,
  offset: number,
) {
  return [
    ...(await conn.execute<Match>(sql`
    SELECT id, headword lemma, pos, gender, animacy, aspect, motion, coalesce(gloss_default,'') meaning
    FROM lemmas l WHERE language=${language}
      AND (russian_key(headword) LIKE '%'||russian_key(${query})||'%' OR gloss_default ILIKE '%'||${query}||'%')
      AND EXISTS (
      SELECT FROM lemma_relation_reviews WHERE lemma_id=l.id AND NOT reviewed
    ) ORDER BY headword,id LIMIT ${limit} OFFSET ${offset}`)),
  ];
}

function key(r: Relation) {
  return r.type + ':' + r.targetId;
}

export async function saveRelations(
  conn: Executor,
  language: LanguageCode,
  id: string,
  draft: Draft,
  before: Relation[],
) {
  const links = draft.relations ?? before;
  const desired = new Map(links.map((r) => [key(r), r]));
  if (desired.size !== links.length) error(400, 'Duplicate relationship');
  const rules = dictionaryProfile(language).relations;
  if (links.length) {
    const ids = links.map((r) => r.targetId);
    const rows = await conn.execute<{ id: string; pos: string }>(sql`
      SELECT id,pos FROM lemmas WHERE language=${language}
        AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
      ORDER BY id FOR SHARE`);
    const positions = new Map(rows.map((r) => [r.id, r.pos]));
    for (const link of links) {
      const pos = positions.get(link.targetId);
      const rule = rules.find((r) => r.type === link.type);
      if (!pos || link.targetId === id || !rule || !allows(rule, draft.pos) || !allows(rule, pos))
        error(400, 'Invalid related entry or part of speech');
    }
  }
  // Keep removals so a later source import cannot recreate the link.
  for (const old of before) {
    const next = desired.get(key(old));
    if (!next) {
      const [a, b] = [id, old.targetId].sort();
      await conn.execute(sql`UPDATE lemma_relations SET removed=true,source='manual',note=NULL
        WHERE a=${a} AND b=${b} AND type=${old.type}`);
    } else if (next.note === old.note) desired.delete(key(old));
  }
  for (const link of desired.values()) {
    const [a, b] = [id, link.targetId].sort();
    await conn.execute(sql`
      INSERT INTO lemma_relations(a,b,type,note,source) VALUES (${a},${b},${link.type},${link.note},'manual')
      ON CONFLICT (a,b,type) DO UPDATE SET note=excluded.note,removed=false,source='manual'`);
  }
  for (const review of draft.reviewed ?? []) {
    await conn.execute(sql`UPDATE lemma_relation_reviews SET reviewed=true
      WHERE lemma_id=${id} AND type=${review.type} AND spelling=${review.spelling}`);
  }
}

export async function moveRelations(conn: Executor, loser: string, winner: string) {
  // The subsequent delete cascades to all originals, including the pair being merged.
  await conn.execute(sql`
    INSERT INTO lemma_relations(a,b,type,note,source,removed)
    SELECT least(${winner}::uuid,other),greatest(${winner}::uuid,other),type,note,source,removed
    FROM (SELECT CASE WHEN a=${loser} THEN b ELSE a END other,type,note,source,removed
      FROM lemma_relations WHERE a=${loser} OR b=${loser}) links
    WHERE other<>${winner} ON CONFLICT (a,b,type) DO UPDATE
      SET source=excluded.source, note=excluded.note, removed=excluded.removed
      WHERE lemma_relations.source<>'manual' AND excluded.source='manual'`);
  await conn.execute(sql`
    INSERT INTO lemma_relation_reviews(lemma_id,type,spelling,source,reviewed)
    SELECT ${winner},type,spelling,source,reviewed FROM lemma_relation_reviews WHERE lemma_id=${loser}
    ON CONFLICT DO NOTHING`);
}
