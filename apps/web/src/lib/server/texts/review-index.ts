import { inArray, sql } from 'drizzle-orm';
import { liveTokenMatches } from '../dictionary/live-matches';
import { db, type DB } from '../db/index.js';
import { currentChoiceStatus } from './context-choices.js';

import type { ReviewFilter, ReviewStatus } from '$lib/dictionary/review-status';

type ReviewOccurrence = {
  id: string; chapter_id: string; chapter_idx: number; idx: number; start: number; stop: number;
  surface: string; status: ReviewStatus; ids: string[] | null;
};

async function loadReviewIndex(connection: Pick<DB, 'execute'>, textId: string, chapterIds: string[]) {
  // Review each word or phrase at its exact span. A longer phrase
  // starting at the same word is a separate occurrence.
  return connection.execute<ReviewOccurrence>(sql`
    WITH chapters AS MATERIALIZED (
      SELECT id,idx,md5(body) AS body_hash,
        EXISTS (SELECT FROM hindi_chapter_analyses a WHERE a.chapter_id=ch.id) AS analyzed
      FROM text_chapters ch
      WHERE ${inArray(sql`id`, chapterIds)}
    ), tokens AS MATERIALIZED (
      SELECT ch.id AS chapter_id,ch.idx AS chapter_idx,ch.analyzed,t.* FROM chapters ch
      CROSS JOIN LATERAL (
        SELECT t.id,t.idx,t.surface,t.is_word,t.is_oov,
          CASE WHEN NOT ch.analyzed THEN t.lemma_id END AS lemma_id,
          CASE WHEN NOT ch.analyzed THEN t.lemma_candidates END AS lemma_candidates,
          (sum(char_length(t.surface)) OVER (ORDER BY t.idx ROWS UNBOUNDED PRECEDING)
            - char_length(t.surface))::int AS start
        FROM text_tokens t WHERE t.chapter_id=ch.id
      ) t
    ), readings AS (
      SELECT o.chapter_id,o.source_start AS start,o.source_end AS stop,o.lemma_id
      FROM hindi_occurrences o JOIN chapters ch ON ch.id=o.chapter_id
      UNION ALL
      SELECT t.chapter_id,t.start,t.start+char_length(t.surface),l.id
      FROM tokens t CROSS JOIN LATERAL (
        SELECT t.lemma_id AS id UNION SELECT (c->>'lemmaId')::uuid FROM jsonb_array_elements(t.lemma_candidates) c
      ) candidate JOIN lemmas l ON l.id=candidate.id
      WHERE t.is_word AND NOT t.analyzed
    ), entry_groups AS MATERIALIZED (
      -- Extract the group once per dictionary entry before sorting occurrences.
      SELECT lemma_id,coalesce(entry->>'group_id',external_id) AS group_id FROM dictionary_entries
      WHERE lemma_id IN (SELECT lemma_id FROM readings)
    ), spans AS MATERIALIZED (
      SELECT r.chapter_id,r.start,r.stop,jsonb_agg(DISTINCT r.lemma_id) AS ids,
        count(DISTINCT coalesce(h.group_id,r.lemma_id::text)) AS choices
      FROM readings r LEFT JOIN entry_groups h ON h.lemma_id=r.lemma_id
      GROUP BY r.chapter_id,r.start,r.stop
    ), saved AS MATERIALIZED (
      SELECT c.chapter_id,c.source_start AS start,c.source_end AS stop,
        ${currentChoiceStatus(sql`coalesce(s.ids,'[]')`, sql`ch.body_hash`)} AS status
      FROM chapters ch JOIN hindi_context_choices c ON c.chapter_id=ch.id
      LEFT JOIN spans s ON s.chapter_id=c.chapter_id AND s.start=c.source_start AND s.stop=c.source_end
    ), decisions AS MATERIALIZED (
      SELECT DISTINCT ON (chapter_id,start,stop) chapter_id,start,stop,status FROM saved WHERE status IS NOT NULL
      ORDER BY chapter_id,start,stop,array_position(
        ARRAY['confirmed','ai_suggested','needs_review','uncertain','none_fit','unconfirmed'],status)
    ), merges AS (
      SELECT a.chapter_id,m.first,m.surface FROM chapters ch JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
      CROSS JOIN LATERAL jsonb_to_recordset(a.stats->'syllable_merges') m(first int,surface text)
    ), compound_tokens AS (
      SELECT DISTINCT o.chapter_id, part.idx FROM chapters ch JOIN hindi_occurrences o ON o.chapter_id=ch.id
      CROSS JOIN LATERAL generate_series(o.start_idx,o.end_idx-1) part(idx)
      WHERE o.end_idx>o.start_idx+1
    ), locations AS (
      SELECT chapter_id,start,stop FROM decisions
      UNION SELECT chapter_id,start,stop FROM spans WHERE choices>1
      UNION SELECT t.chapter_id,t.start,t.start+char_length(coalesce(m.surface,t.surface)) FROM tokens t
        LEFT JOIN merges m ON m.chapter_id=t.chapter_id AND m.first=t.idx WHERE t.is_word
          AND NOT EXISTS (SELECT FROM spans s WHERE s.chapter_id=t.chapter_id AND s.start=t.start
            AND s.stop=t.start+char_length(coalesce(m.surface,t.surface)))
    ), live AS MATERIALIZED (${liveTokenMatches(sql`SELECT ${textId}::uuid`, sql`SELECT id FROM chapters`)}), classified AS MATERIALIZED (
      SELECT t.id,t.idx,t.chapter_id,t.chapter_idx,p.start,p.stop,t.surface,s.ids,
        CASE WHEN d.status IS NOT NULL AND d.status<>'unconfirmed' THEN d.status
          WHEN s.choices>1 THEN 'unconfirmed'
          WHEN s.ids IS NULL AND t.is_word AND p.stop=p.start+char_length(t.surface)
            AND (t.chapter_id,t.idx) NOT IN (SELECT chapter_id,idx FROM compound_tokens)
            AND i.surface IS NULL AND t.id NOT IN (SELECT token_id FROM live)
            AND (t.is_oov OR t.analyzed)
            THEN 'unparsed' END AS status
      FROM locations p JOIN tokens t USING (chapter_id,start)
      LEFT JOIN spans s USING (chapter_id,start,stop)
      LEFT JOIN decisions d USING (chapter_id,start,stop)
      LEFT JOIN hindi_review_ignored i ON i.text_id=${textId} AND i.surface=t.surface
    )
    SELECT c.id,c.chapter_id,c.chapter_idx,c.idx,c.start,c.stop,c.status,c.ids,
      CASE WHEN c.stop=c.start+char_length(c.surface) THEN c.surface
        ELSE substr(ch.body,c.start+1,c.stop-c.start) END AS surface
    FROM classified c JOIN text_chapters ch ON ch.id=c.chapter_id
    WHERE c.status IS NOT NULL`);
}

type ChapterState = { id: string; idx: number; revision: string | null };
type ReviewIndex = {
  version: string;
  chapters: Map<string, ChapterState>;
  rows: Promise<ReviewOccurrence[]>;
  ready?: ReviewOccurrence[];
};
const indexes = new Map<string, ReviewIndex>();
const statusOrder: Record<ReviewStatus, number> = {
  needs_review: 0, uncertain: 1, none_fit: 2, unconfirmed: 3, unparsed: 4, ai_suggested: 5, confirmed: 6,
};

async function reviewIndex(connection: Pick<DB, 'execute'>, textId: string) {
  const [state] = await connection.execute<{ version: string; chapters: ChapterState[] }>(sql`
    SELECT jsonb_build_array(
      (SELECT d.revision FROM hindi_dictionary_state d JOIN texts t ON t.language::text=d.language WHERE t.id=${textId}),
      (SELECT jsonb_agg(surface ORDER BY surface) FROM hindi_review_ignored WHERE text_id=${textId})
    )::text AS version,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'idx',idx,'revision',hindi_review_revision))
      FROM text_chapters WHERE text_id=${textId}),'[]') AS chapters`);
  const { version, chapters } = state!;
  const cached = indexes.get(textId);
  const reusable = new Set<string>();
  if (cached?.version === version) {
    for (const chapter of chapters) {
      const old = cached.chapters.get(chapter.id);
      if (old?.idx === chapter.idx && old.revision === chapter.revision) reusable.add(chapter.id);
    }
  }
  indexes.delete(textId);
  if (cached?.version === version && reusable.size === chapters.length && reusable.size === cached.chapters.size) {
    indexes.set(textId, cached);
    return cached.rows;
  }
  // A review edit changes one chapter. Keep finished rows from the other chapters,
  // while the request's database snapshot supplies all missing or changed rows.
  if (!cached?.ready) reusable.clear();
  const kept = cached?.ready?.filter(row => reusable.has(row.chapter_id)) ?? [];
  const changed = chapters.filter(chapter => !reusable.has(chapter.id)).map(chapter => chapter.id);
  const fresh = changed.length ? loadReviewIndex(connection, textId, changed) : Promise.resolve([]);
  const rows = fresh.then(result => kept.concat(result).sort((a, b) =>
    statusOrder[a.status] - statusOrder[b.status] || a.chapter_idx - b.chapter_idx || a.idx - b.idx || a.stop - b.stop));
  const index: ReviewIndex = { version, chapters: new Map(chapters.map(ch => [ch.id, ch])), rows };
  indexes.set(textId, index);
  if (indexes.size > 3) indexes.delete(indexes.keys().next().value!);
  try {
    index.ready = await rows;
    if (index.ready.length > 100_000 && indexes.get(textId) === index) indexes.delete(textId);
    return index.ready;
  } catch (error) {
    if (indexes.get(textId) === index) indexes.delete(textId);
    throw error;
  }
}

function hasAiAlternatives(row: ReviewOccurrence) {
  return (row.status === 'unconfirmed' || row.status === 'needs_review') && (row.ids?.length ?? 0) > 1;
}

export async function bookAttention(textId: string, userId: string, query: string, offset: number | 'ai', filter: ReviewFilter) {
  // A concurrent edit must not put new occurrences under an older version.
  const [index, ignored] = await db.transaction(async tx => Promise.all([
    reviewIndex(tx, textId),
    tx.execute<{ token_id: string }>(sql`SELECT i.token_id FROM reader_ignored_tokens i
      JOIN text_tokens t ON t.id=i.token_id JOIN text_chapters c ON c.id=t.chapter_id
      WHERE i.user_id=${userId} AND c.text_id=${textId}`),
  ]), {
    isolationLevel: 'repeatable read', accessMode: 'read only',
  });
  const needle = query.toLowerCase();
  const ignoredIds = new Set(ignored.map(row => row.token_id));
  const counts: Partial<Record<ReviewFilter, number>> & { attention: number } = { attention: 0 };
  const matches: ReviewOccurrence[] = [];
  for (const row of index) {
    if (ignoredIds.has(row.id)) continue;
    if (needle && !row.surface.toLowerCase().includes(needle)) continue;
    const filters: ReviewFilter[] = [row.status];
    // Competing entry groups are uncertain even before the first review.
    if (row.status === 'unconfirmed' || row.status === 'none_fit') filters.push('uncertain');
    if (row.status === 'needs_review' || row.status === 'unparsed') filters.push('attention');
    for (const key of filters) counts[key] = (counts[key] ?? 0) + 1;
    if (filters.includes(filter)) matches.push(row);
  }
  const total = matches.length;
  if (offset === 'ai') {
    const rows = matches.filter(hasAiAlternatives);
    return { counts, total, offset: 0, rows, hasAiAlternatives: rows.length > 0 };
  }
  offset = Math.min(offset, Math.max(0, Math.ceil(total / 20) - 1) * 20);
  return { counts, total, offset, rows: matches.slice(offset, offset + 20), hasAiAlternatives: matches.some(hasAiAlternatives) };
}
