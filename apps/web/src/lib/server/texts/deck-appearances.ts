import { sql, type SQL } from 'drizzle-orm';
import { dictionaryReaderReadings } from './reader-frequencies.js';

// The chapter query supplies id and book_order, including collection order for reader exports.
export function deckAppearances(chapters: SQL, userId: string, readings: 'reader' | 'study') {
  const visibleToken = sql`NOT EXISTS (
    SELECT FROM reader_ignored_tokens i WHERE i.token_id=t.id AND i.user_id=${userId}
  )`;
  const dictionaryWords = readings === 'reader'
    ? dictionaryReaderReadings(sql`a.chapter_id`)
    : sql`SELECT r.idx, entry.id::uuid AS lemma_id FROM hindi_study_readings(a.chapter_id) r
        CROSS JOIN LATERAL jsonb_array_elements_text(r.entries) entry(id)`;
  // Compare chapter and token together since token indices restart in each chapter.
  return sql`WITH chapters AS (${chapters}), words AS (
      SELECT c.book_order, t.idx, t.lemma_id
      FROM chapters c JOIN text_tokens t ON t.chapter_id=c.id
      WHERE t.is_word AND ${visibleToken}
        AND NOT EXISTS (SELECT FROM hindi_chapter_analyses a WHERE a.chapter_id=c.id)
      UNION ALL
      SELECT c.book_order, r.idx, r.lemma_id
      FROM chapters c JOIN hindi_chapter_analyses a ON a.chapter_id=c.id
      CROSS JOIN LATERAL (${dictionaryWords}) r
      JOIN text_tokens t ON t.chapter_id=c.id AND t.idx=r.idx
      WHERE ${visibleToken}
    )
    SELECT lemma_id, min(ARRAY[book_order, idx]) AS position
    FROM words GROUP BY lemma_id`;
}
