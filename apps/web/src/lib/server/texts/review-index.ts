import { russianOrdinalSuffixes } from './russian-ordinals';
import { createHash } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { liveTokenMatches } from '../dictionary/live-matches';
import { db, type DB } from '../db/index.js';
import { addSurface, countSurfaces, russianFrequencies, type Frequencies, type ReviewCounts } from './review-counts';
import { visibleReviewSpans, type ReviewConnection } from './review-phrases';
import { currentChoiceStatus } from './context-choices.js';

import { reviewFilters, type ReviewFilter, type ReviewStatus } from '$lib/dictionary/review-status';

type ReviewOccurrence = {
  id: string; chapter_id: string; chapter_idx: number; idx: number; start: number; stop: number;
  surface: string; status: ReviewStatus; ids: string[] | null;
};

async function loadReviewIndex(connection: ReviewConnection, textId: string, chapterIds: string[], userId: string) {
  const rows = await connection.execute<ReviewOccurrence | {
    id: string; chapter_id: string; start: number; status: null;
  }>(sql`
    WITH chapters AS MATERIALIZED (
      SELECT id,idx,md5(body) AS body_hash,
        EXISTS (SELECT FROM hindi_chapter_analyses a WHERE a.chapter_id=ch.id) AS analyzed
      FROM text_chapters ch
      WHERE ${inArray(sql`id`, chapterIds)}
    ), ordinal_suffixes AS MATERIALIZED (${russianOrdinalSuffixes()}), tokens AS MATERIALIZED (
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
    ), merges AS MATERIALIZED (
      SELECT a.chapter_id,m.first,m.surface,m.joined,t.start,t.start+char_length(m.surface) AS stop
      FROM chapters ch JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
      CROSS JOIN LATERAL jsonb_to_recordset(a.stats->'syllable_merges') m(first int,surface text,joined text)
      JOIN tokens t ON t.chapter_id=ch.id AND t.idx=m.first
    ), saved AS MATERIALIZED (
      SELECT c.chapter_id,c.source_start AS start,c.source_end AS stop,
        ${currentChoiceStatus(sql`coalesce(s.ids,'[]')`, sql`ch.body_hash`)} AS status
      FROM chapters ch JOIN hindi_context_choices c ON c.chapter_id=ch.id
      LEFT JOIN spans s ON s.chapter_id=c.chapter_id AND s.start=c.source_start AND s.stop=c.source_end
      -- Keep the fragments' review history for undo, but review only the joined word.
      WHERE NOT EXISTS (SELECT FROM merges m WHERE m.joined IS NOT NULL AND m.chapter_id=c.chapter_id
        AND c.source_start>=m.start AND c.source_start<m.stop)
      UNION ALL
      SELECT chapter_id,start,stop,'confirmed' FROM merges WHERE joined IS NOT NULL
    ), decisions AS MATERIALIZED (
      SELECT DISTINCT ON (chapter_id,start,stop) chapter_id,start,stop,status FROM saved WHERE status IS NOT NULL
      ORDER BY chapter_id,start,stop,array_position(
        ARRAY['confirmed','ai_suggested','needs_review','uncertain','none_fit','unconfirmed'],status)
    ), compound_tokens AS (
      -- Include the neighboring words so the reader can check hyphen boundaries.
      SELECT o.chapter_id,part.idx,bool_or(part.idx BETWEEN o.start_idx AND o.end_idx-1) AS covered
      FROM chapters ch JOIN hindi_occurrences o ON o.chapter_id=ch.id
      CROSS JOIN LATERAL generate_series(o.start_idx-2,o.end_idx+1) part(idx)
      WHERE o.end_idx>o.start_idx+1 GROUP BY o.chapter_id,part.idx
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
            AND (t.chapter_id,t.idx) NOT IN (SELECT chapter_id,idx FROM compound_tokens WHERE covered)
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
    WHERE c.status IS NOT NULL AND (c.chapter_id,c.idx) NOT IN (SELECT * FROM ordinal_suffixes)
    UNION ALL
    SELECT t.id,t.chapter_id,t.chapter_idx,t.idx,t.start,NULL,NULL,NULL,NULL
    FROM compound_tokens p JOIN tokens t USING (chapter_id,idx)`);
  const ends = await visibleReviewSpans(connection, userId, rows.filter(r => r.status === null));
  return rows.filter((r): r is ReviewOccurrence => r.status !== null &&
    (r.status === 'confirmed' || !ends.has(r.id) || ends.get(r.id) === r.stop));
}

type ChapterState = { id: string; idx: number; revision: string };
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

type ReviewState = { text_id: string; version: string; chapters: ChapterState[]; simple: boolean; ignored: string[] };

async function reviewStates(connection: Pick<DB, 'execute'>, textIds: string[], query: string, savedOnly: boolean, userId: string) {
  // A rare word or a saved decision can skip most episodes before we load any
  // tokens. Keep the whole matching text so its index also serves later filters.
  return connection.execute<ReviewState>(sql`
    WITH edits AS (
      SELECT ch.text_id,jsonb_agg(e ORDER BY e.token_id,e.kind) AS version,
        array_agg(e.token_id ORDER BY e.token_id) FILTER (WHERE e.kind='ignored') AS ignored
      FROM (
        SELECT token_id,'ignored' AS kind,NULL::uuid AS lemma FROM reader_ignored_tokens WHERE user_id=${userId}
        UNION ALL
        SELECT token_id,type::text,chosen_lemma_id FROM token_corrections WHERE user_id=${userId}
      ) e JOIN text_tokens t ON t.id=e.token_id JOIN text_chapters ch ON ch.id=t.chapter_id
      WHERE ch.text_id=ANY(${sql.param(textIds)}::uuid[]) GROUP BY ch.text_id
    )
    SELECT b.id AS text_id,coalesce(e.ignored,'{}') AS ignored,
      e.version IS NULL AND b.language='ru' AND bool_and(
      ch.dictionary_splits='[]' AND a.parser_version='dictionary-ru' AND a.revision=d.revision AND a.chapter_id IS NOT NULL
      AND coalesce(a.stats->'syllable_merges','[]')='[]'
      AND NOT EXISTS (SELECT FROM hindi_context_choices c WHERE c.chapter_id=ch.id)
    ) AND NOT EXISTS (SELECT FROM hindi_review_ignored WHERE text_id=b.id) AS simple,
    jsonb_build_array(d.revision,e.version,
      (SELECT jsonb_agg(surface ORDER BY surface) FROM hindi_review_ignored WHERE text_id=b.id)
    )::text AS version,
    jsonb_agg(jsonb_build_object('id',ch.id,'idx',ch.idx,'revision',
      jsonb_build_array(ch.hindi_review_revision,ch.dictionary_splits)::text) ORDER BY ch.idx) AS chapters
    FROM texts b JOIN text_chapters ch ON ch.text_id=b.id
    LEFT JOIN edits e ON e.text_id=b.id
    LEFT JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
    LEFT JOIN hindi_dictionary_state d ON d.language=b.language::text
    WHERE b.id=ANY(${sql.param(textIds)}::uuid[])
    GROUP BY b.id,d.revision,e.ignored,e.version
    HAVING true
      ${query ? sql`AND bool_or(strpos(lower(ch.body),lower(${query}))>0)` : sql``}
      ${savedOnly ? sql`AND bool_or(EXISTS (SELECT FROM hindi_context_choices c WHERE c.chapter_id=ch.id)
        OR coalesce(a.stats->'syllable_merges','[]')<>'[]')` : sql``}`);
}

// A common word can occur in hundreds of episodes without ever being
// ambiguous. Only build a full index if a matching span has competing
// readings, a saved decision, or no dictionary analysis to consult.
async function mayBeUncertain(connection: Pick<DB, 'execute'>, textId: string, query: string) {
  const [result] = await connection.execute<{ possible: boolean }>(sql`
    WITH chapters AS MATERIALIZED (
      SELECT id, string_to_array(lower(body), lower(${query})) AS parts,
        char_length(${query}) AS width FROM text_chapters WHERE text_id=${textId}
    ), hits AS (
      SELECT ch.id, range_agg(int4range(hit.start, hit.start+ch.width)) AS ranges
      FROM chapters ch CROSS JOIN LATERAL (
        SELECT (sum(char_length(part)+ch.width) OVER (ORDER BY ord)-ch.width)::int AS start
        FROM unnest(ch.parts) WITH ORDINALITY p(part,ord) WHERE ord<cardinality(ch.parts)
      ) hit GROUP BY ch.id
    )
    SELECT EXISTS (
      SELECT FROM hits h
      WHERE NOT EXISTS (SELECT FROM hindi_chapter_analyses a WHERE a.chapter_id=h.id)
        OR EXISTS (SELECT FROM hindi_context_choices c WHERE c.chapter_id=h.id)
        OR EXISTS (
          SELECT FROM hindi_occurrences o WHERE o.chapter_id=h.id
            AND int4range(o.source_start,o.source_end) && h.ranges
          GROUP BY o.source_start,o.source_end HAVING count(*)>1
        )
    ) AS possible`);
  return result?.possible;
}

async function reviewIndex(connection: ReviewConnection, state: ReviewState, userId: string) {
  const { text_id: textId, version, chapters } = state;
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
  const fresh = changed.length ? loadReviewIndex(connection, textId, changed, userId) : Promise.resolve([]);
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

function filterRows(index: ReviewOccurrence[], ignoredIds: Set<string>, needle: string, filter: ReviewFilter) {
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
  return { counts, matches, hasAiAlternatives: matches.some(hasAiAlternatives) };
}

// Keep only the spellings and counts for subsequent searches. A changed
// chapter revision or ignored token invalidates just that title.
const frequencies = new Map<string, Frequencies>();
let cachedWords = 0;

function remember(key: string, words: Frequencies) {
  if (frequencies.has(key)) return;
  frequencies.set(key, words);
  for (const group of words.values()) cachedWords += group.size;
  while (cachedWords > 500_000 || frequencies.size > 2000) {
    const oldest = frequencies.keys().next().value!;
    for (const group of frequencies.get(oldest)!.values()) cachedWords -= group.size;
    frequencies.delete(oldest);
  }
}

function frequencyKey(state: ReviewState) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

// Searches can overlap the first count. Only share work for identical
// revisions so a decision saved during that count is visible immediately.
const counting = new Map<string, Promise<Frequencies[]>>();

type CountTitle = { state: ReviewState; key: string };

async function loadFrequencies(tx: ReviewConnection, titles: CountTitle[], userId: string) {
  const missing = titles.filter(t => !frequencies.has(t.key) && t.state.simple);
  const parsed = await russianFrequencies(tx, missing.map(t => t.state.text_id));
  const result: Frequencies[] = [];
  for (const { state, key } of titles) {
    let words = frequencies.get(key) ?? parsed.get(state.text_id);
    if (!words) {
      words = new Map();
      const skip = new Set(state.ignored);
      for (const row of await reviewIndex(tx, state, userId)) {
        if (!skip.has(row.id)) addSurface(words, row.status, row.surface);
      }
    }
    remember(key, words);
    result.push(words);
  }
  return result;
}

export async function seriesReviewCounts(ids: string[], userId: string, query: string) {
  const groups = await db.transaction(async tx => {
    const states = await reviewStates(tx, ids, '', false, userId);
    const titles = states.map(state => ({ state, key: frequencyKey(state) }));
    const key = titles.map(t => t.key).sort().join('');
    const pending = counting.get(key);
    if (pending) return pending;
    const task = loadFrequencies(tx, titles, userId).finally(() => counting.delete(key));
    counting.set(key, task);
    return task;
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  const counts: ReviewCounts = {};
  const needle = query.toLowerCase();
  for (const words of groups) countSurfaces(words, needle, counts);
  return counts;
}

async function attentionPage(
  selection: string | string[], userId: string, query: string, offset: number | 'ai', filter: ReviewFilter,
) {
  const ids = typeof selection === 'string' ? [selection] : selection;
  const series = ids.length > 1;
  const savedOnly = series && ['confirmed', 'ai_suggested', 'needs_review', 'none_fit'].includes(filter);
  const needle = query.toLowerCase();
  const checkSpans = series && !!needle && (filter === 'uncertain' || filter === 'unconfirmed');
  return db.transaction(async tx => {
    const states = await reviewStates(tx, ids, series ? query : '', savedOnly, userId);
    const byId = new Map(states.map(s => [s.text_id, s]));
    const counts: Partial<Record<ReviewFilter, number>> = { attention: 0 };
    const rows: (ReviewOccurrence & { textId: string })[] = [];
    const start = offset === 'ai' ? 0 : offset;
    let total = 0;
    let eligible = false;
    let complete = true;

    for (const textId of ids) {
      const state = byId.get(textId);
      if (!state) continue;
      const key = series ? frequencyKey(state) : '';
      const words = frequencies.get(key);
      if (words && offset !== 'ai') {
        const cached: ReviewCounts = {};
        countSurfaces(words, needle, cached);
        const n = cached[filter] ?? 0;
        if (!n || total + n <= start || rows.length === 20) {
          for (const status of reviewFilters) counts[status] = (counts[status] ?? 0) + (cached[status] ?? 0);
          total += n;
          eligible ||= n > 0 && ['uncertain', 'unconfirmed', 'needs_review', 'attention'].includes(filter);
          continue;
        }
      }
      // Once Next is available, stream the rest of the counts separately.
      if (offset !== 'ai' && total > start + 20) {
        complete = false;
        break;
      }
      if (checkSpans && !words && !indexes.has(textId) && !await mayBeUncertain(tx, textId, needle)) continue;
      const index = await reviewIndex(tx, state, userId);
      const skip = new Set(state.ignored);
      const result = filterRows(index, skip, needle, filter);
      if (series && !words) {
        const collected: Frequencies = new Map();
        for (const row of index) if (!skip.has(row.id)) addSurface(collected, row.status, row.surface);
        remember(key, collected);
      }
      const from = Math.max(0, start - total);
      const visible = offset === 'ai' ? result.matches.filter(hasAiAlternatives)
        : result.matches.slice(from, from + 20 - rows.length);
      for (const row of visible) rows.push({ ...row, textId });
      for (const status of reviewFilters) counts[status] = (counts[status] ?? 0) + (result.counts[status] ?? 0);
      total += result.matches.length;
      eligible ||= result.hasAiAlternatives;
    }
    // Counts for a subset of titles would be misleading in the status picker.
    return {
      counts: complete && !savedOnly && !checkSpans ? counts : undefined, total: complete ? total : undefined,
      hasNext: total > start + 20, offset: start, rows,
      hasAiAlternatives: eligible || (!complete && ['uncertain', 'unconfirmed', 'attention'].includes(filter)),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export async function bookAttention(
  selection: string | string[], userId: string, query: string, offset: number | 'ai', filter: ReviewFilter,
) {
  const result = await attentionPage(selection, userId, query, offset, filter);
  if (offset !== 'ai' && offset > 0 && result.total !== undefined && offset >= result.total) {
    return attentionPage(selection, userId, query, Math.max(0, Math.ceil(result.total / 20) - 1) * 20, filter);
  }
  return result;
}
