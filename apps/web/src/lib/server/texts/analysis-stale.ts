import { sql, type SQL } from 'drizzle-orm';

// Books processed before Russian context review still have ordinary token counts.
// Offer reprocessing until all nonempty chapters have a current analysis.
export function analysisStale(textIds: SQL) {
  return sql<boolean>`EXISTS (
    SELECT FROM texts book JOIN text_chapters ch ON ch.text_id=book.id
    JOIN hindi_dictionary_state d ON d.language=book.language::text
    LEFT JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
    WHERE book.id IN (${textIds}) AND ch.body<>'' AND a.revision IS DISTINCT FROM d.revision
  )`;
}
