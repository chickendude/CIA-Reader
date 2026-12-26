import { sql, type SQL } from 'drizzle-orm';
import { liveTokenMatches } from '../dictionary/live-matches';
import { readingStatuses } from '../reading-status.js';
import { readerFrequencies } from './reader-frequencies';
import { db } from '../db/index.js';

export type BookWordStats = {
  words: number;
  uniqueWords: number;
  seenOnce?: number;
  unresolved: number;
  unparsedWords: number;
  knownWords: number;
  learningWords: number;
  knownHeadwords: number;
  learningHeadwords: number;
  knownPct: number | null;
  learningPct: number | null;
  uniquePct: number | null;
};

// Members maps each displayed card to its texts. Resolve missing words once across
// the page, even when several cards include the same chapter.
export function unparsedWordCounts(userId?: string) {
  return sql`
    WITH chapters AS MATERIALIZED (
      SELECT ch.id,ch.text_id,a.unresolved_words FROM text_chapters ch
      LEFT JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
      WHERE ch.text_id IN (SELECT text_id FROM members)
    ), omitted AS (
      -- Look up tokens only after finding a chapter with ignored spellings.
      -- Without this boundary the planner can scan every token in the library.
      SELECT t.id FROM (
        SELECT ch.id, array_agg(i.surface) AS surfaces
        FROM hindi_review_ignored i JOIN chapters ch ON ch.text_id=i.text_id GROUP BY ch.id
      ) ignored CROSS JOIN LATERAL (
        SELECT id FROM text_tokens WHERE chapter_id=ignored.id AND is_word
          AND surface=ANY(ignored.surfaces) OFFSET 0
      ) t
      UNION SELECT token_id FROM (${liveTokenMatches(sql`SELECT text_id FROM members`)}) live
      ${userId ? sql`UNION SELECT token_id FROM reader_ignored_tokens WHERE user_id=${userId}` : sql``}
    ), omitted_words AS MATERIALIZED (
      -- Limit occurrence checks to ignored or newly matched words. UNION above
      -- counts a token only once even when it has multiple matches or ignores.
      SELECT t.chapter_id, t.idx, t.lemma_id FROM omitted JOIN text_tokens t ON t.id=omitted.id
      WHERE t.is_word
    ), deductions AS (
      SELECT ch.id, count(*) AS n FROM omitted_words t JOIN chapters ch ON ch.id=t.chapter_id
      WHERE CASE WHEN ch.unresolved_words IS NULL THEN t.lemma_id IS NULL ELSE NOT EXISTS (
        SELECT FROM hindi_occurrences o WHERE o.chapter_id=t.chapter_id
          AND o.start_idx<=t.idx AND o.end_idx>t.idx
      ) END
      GROUP BY ch.id
    )
    -- Chapters with a saved analysis already have a count. Only older
    -- chapters need a lookup in the frequency table.
    SELECT m.id, greatest(0, sum(coalesce(ch.unresolved_words, (
      SELECT occurrences FROM chapter_word_frequencies WHERE chapter_id=ch.id AND lemma_id IS NULL
    ), 0) - coalesce(d.n, 0)))::int AS n
    FROM members m JOIN chapters ch ON ch.text_id=m.text_id
    LEFT JOIN deductions d ON d.id=ch.id GROUP BY m.id
  `;
}

// The entries relation contains one frequency per book and dictionary entry, including unresolved words.
export function scoreBookEntries(userId?: string) {
  return sql`
    SELECT e.id, sum(e.n)::int AS words, count(e.lemma_id)::int AS "uniqueWords",
      count(e.lemma_id) FILTER (WHERE e.n=1)::int AS "seenOnce",
      coalesce(sum(e.n) FILTER (WHERE e.lemma_id IS NULL), 0)::int AS unresolved,
      coalesce(sum(e.n) FILTER (WHERE k.status = 'known'), 0)::int AS "knownWords",
      coalesce(sum(e.n) FILTER (WHERE k.status = 'learning'), 0)::int AS "learningWords",
      count(*) FILTER (WHERE k.status = 'known')::int AS "knownHeadwords",
      count(*) FILTER (WHERE k.status = 'learning')::int AS "learningHeadwords",
      CASE WHEN ${userId ?? null}::uuid IS NOT NULL THEN
        coalesce(sum(e.n) FILTER (WHERE k.status = 'known'), 0) / sum(e.n) END AS reading_ratio,
      CASE WHEN ${userId ?? null}::uuid IS NOT NULL THEN
        coalesce(sum(e.n) FILTER (WHERE k.status IN ('known', 'learning')), 0) / sum(e.n) END AS learning_ratio,
      CASE WHEN ${userId ?? null}::uuid IS NOT NULL THEN
        count(*) FILTER (WHERE k.status = 'known')::numeric / nullif(count(e.lemma_id), 0) END AS unique_ratio
    FROM entries e LEFT JOIN (${readingStatuses(userId)}) k ON k.lemma_id = e.lemma_id
    GROUP BY e.id
  `;
}

export async function libraryBookStats(textIds: string[], collectionIds: string[], userId?: string): Promise<Record<string, BookWordStats>> {
  if (!textIds.length && !collectionIds.length) return {};
  const members = [];
  if (textIds.length) members.push(sql`
    SELECT id, id AS text_id FROM texts WHERE id IN (${sql.join(textIds.map(id => sql`${id}`), sql`, `)})
  `);
  if (collectionIds.length) members.push(sql`
    SELECT collection_id AS id, text_id FROM collection_items
    WHERE collection_id IN (${sql.join(collectionIds.map(id => sql`${id}`), sql`, `)})
  `);
  return memberStats(sql.join(members, sql` UNION ALL `), userId);
}

// Group by dictionary entry before counting unique words or calculating coverage.
// A repeated word contributes all its occurrences and one distinct entry.
export async function groupWordStats(groups: string[][], userId?: string) {
  if (!groups.some(ids => ids.length)) return {};
  const members = groups.map((ids, index) => sql`
    SELECT ${index}::int AS id, unnest(${sql.param(ids)}::uuid[]) AS text_id
  `);
  return memberStats(sql.join(members, sql` UNION ALL `), userId, true);
}

async function memberStats(members: SQL, userId?: string, includeSeenOnce = false): Promise<Record<string, BookWordStats>> {
  const rows = await db.execute<BookWordStats & { id: string }>(sql`
    WITH members AS (${members}), entries AS (
      SELECT m.id, f.lemma_id, sum(f.occurrences) AS n FROM members m
      JOIN ${readerFrequencies('book', userId)} f ON f.text_id = m.text_id GROUP BY m.id, f.lemma_id
    ), scores AS (${scoreBookEntries(userId)}), unparsed AS (${unparsedWordCounts(userId)})
    SELECT id, words, "uniqueWords", ${includeSeenOnce ? sql`"seenOnce",` : sql``} unresolved,
      coalesce(unparsed.n, 0) AS "unparsedWords",
      "knownWords", "learningWords", "knownHeadwords", "learningHeadwords", round(100 * reading_ratio, 1)::float8 AS "knownPct",
      round(100 * learning_ratio, 1)::float8 AS "learningPct", round(100 * unique_ratio, 1)::float8 AS "uniquePct"
    FROM scores LEFT JOIN unparsed USING (id)
  `);
  return Object.fromEntries(rows.map(({ id, ...stats }) => [id, stats]));
}
