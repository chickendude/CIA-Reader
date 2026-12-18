import { russianOrdinalSuffixes } from './russian-ordinals';
import { sql } from 'drizzle-orm';
import type { ReviewFilter, ReviewStatus } from '$lib/dictionary/review-status';
import type { DB } from '../db';

export type ReviewCounts = Partial<Record<ReviewFilter, number>>;
export type Frequencies = Map<ReviewStatus, Map<string, number>>;

export function addSurface(words: Frequencies, status: ReviewStatus, surface: string) {
  let group = words.get(status);
  if (!group) {
    group = new Map();
    words.set(status, group);
  }
  const key = surface.toLowerCase();
  group.set(key, (group.get(key) ?? 0) + 1);
}

export function countSurfaces(words: Frequencies, needle: string, counts: ReviewCounts) {
  let extra = 0;
  for (const [status, group] of words) {
    let n = 0;
    for (const [surface, occurrences] of group) {
      if (!needle || surface.includes(needle)) n += occurrences;
    }
    if (status === 'unconfirmed' || status === 'none_fit') extra += n;
    counts[status] = (counts[status] ?? 0) + n;
  }
  counts.uncertain = (counts.uncertain ?? 0) + extra;
  counts.attention = (counts.needs_review ?? 0) + (counts.unparsed ?? 0);
}

// A fresh Russian parse already marks every word outside a dictionary span.
// Without decisions or ignores the only other review rows are spans with
// multiple entry groups. Read their offsets instead of loading every candidate.
export async function russianFrequencies(tx: Pick<DB, 'execute'>, ids: string[]) {
  const result = new Map<string, Frequencies>();
  if (!ids.length) return result;
  const chapters = await tx.execute<{
    text_id: string; body: string; spans: [number, number, number, number][] | null; missing: string[] | null;
  }>(sql`
    WITH chapters AS MATERIALIZED (
      SELECT id,text_id FROM text_chapters WHERE text_id=ANY(${sql.param(ids)}::uuid[])
    ), ordinal_suffixes AS MATERIALIZED (${russianOrdinalSuffixes()}), groups AS MATERIALIZED (
      SELECT lemma_id,coalesce(entry->>'group_id',external_id) AS group_id FROM dictionary_entries
    ), competing AS (
      SELECT o.chapter_id,o.source_start,o.source_end,
        (min(coalesce(g.group_id,o.lemma_id::text)) <> max(coalesce(g.group_id,o.lemma_id::text)))::int AS ambiguous,
        bool_or(o.end_idx>o.start_idx+1)::int AS phrase
      FROM hindi_occurrences o JOIN chapters ch ON ch.id=o.chapter_id
      LEFT JOIN groups g ON g.lemma_id=o.lemma_id
      WHERE (o.chapter_id,o.start_idx) NOT IN (SELECT * FROM ordinal_suffixes)
      GROUP BY o.chapter_id,o.source_start,o.source_end
    ), ambiguous AS (
      SELECT chapter_id,array_agg(ARRAY[source_start,source_end,ambiguous,phrase]
        ORDER BY source_start,source_end DESC) AS spans
      FROM competing WHERE ambiguous=1 OR phrase=1 GROUP BY chapter_id
    ), unparsed AS (
      SELECT t.chapter_id,array_agg(t.surface) AS missing FROM text_tokens t
      JOIN chapters ch ON ch.id=t.chapter_id
      WHERE t.is_word AND t.is_oov AND t.lemma_id IS NULL
        AND (t.chapter_id,t.idx) NOT IN (SELECT * FROM ordinal_suffixes) GROUP BY t.chapter_id
    )
    SELECT ch.text_id,ch.body,a.spans,u.missing FROM chapters c JOIN text_chapters ch ON ch.id=c.id
    LEFT JOIN ambiguous a ON a.chapter_id=c.id LEFT JOIN unparsed u ON u.chapter_id=c.id
  `);
  for (const chapter of chapters) {
    const words = result.get(chapter.text_id) ?? new Map();
    // Source offsets count Unicode code points, including characters outside the BMP.
    const body = Array.from(chapter.body);
    // With no edits or decisions the reader takes the longest phrase at each
    // position, then resumes at its end. Even an unambiguous phrase hides words.
    let next = 0;
    for (const [start, end, ambiguous, phrase] of chapter.spans ?? []) {
      if (start < next) continue;
      if (phrase) next = end;
      if (ambiguous) addSurface(words, 'unconfirmed', body.slice(start, end).join(''));
    }
    for (const word of chapter.missing ?? []) addSurface(words, 'unparsed', word);
    result.set(chapter.text_id, words);
  }
  return result;
}
