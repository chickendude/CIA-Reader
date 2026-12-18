import { sql, type SQL } from 'drizzle-orm';

// Use the same resolved readings as chapter_word_counts for a whole chapter or one ignored token.
export function dictionaryReaderReadings(chapter: SQL, tokenIndex?: SQL) {
  return sql`
    WITH spans AS MATERIALIZED (
      SELECT start_idx, source_start, source_end, array_agg(lemma_id::text ORDER BY lemma_id) AS candidates
      FROM hindi_occurrences WHERE chapter_id=${chapter}
        ${tokenIndex ? sql`AND start_idx=${tokenIndex}` : sql``}
      GROUP BY start_idx, source_start, source_end
    ), selected AS (
      SELECT DISTINCT ON (s.start_idx) s.start_idx, pick.id::uuid AS lemma_id
      FROM spans s JOIN hindi_context_choices c ON c.chapter_id=${chapter}
        AND c.source_start=s.source_start AND c.source_end=s.source_end
      CROSS JOIN LATERAL jsonb_array_elements_text(c.selected_lemma_ids) WITH ORDINALITY pick(id,ord)
      WHERE c.status IN ('confirmed','ai_suggested')
        AND c.metadata->>'chapter_hash'=(SELECT md5(body) FROM text_chapters WHERE id=${chapter})
        AND c.candidate_lemma_ids @> to_jsonb(s.candidates) AND c.candidate_lemma_ids <@ to_jsonb(s.candidates)
        AND pick.id=ANY(s.candidates)
      ORDER BY s.start_idx,s.source_end,c.source_occurrence_id,pick.ord
    ), unambiguous AS (
      SELECT start_idx, min(id)::uuid AS lemma_id FROM spans CROSS JOIN LATERAL unnest(candidates) word(id)
      GROUP BY start_idx HAVING count(DISTINCT id)=1
    )
    SELECT start_idx AS idx, coalesce(s.lemma_id,u.lemma_id) AS lemma_id
    FROM selected s FULL JOIN unambiguous u USING (start_idx)
  `;
}

function ignoredWords(userId: string) {
  return sql`
    SELECT t.chapter_id, ch.text_id,
      CASE WHEN a.chapter_id IS NULL THEN t.lemma_id ELSE reading.lemma_id END AS lemma_id
    FROM reader_ignored_tokens i JOIN text_tokens t ON t.id=i.token_id
    JOIN text_chapters ch ON ch.id=t.chapter_id
    LEFT JOIN hindi_chapter_analyses a ON a.chapter_id=t.chapter_id
    LEFT JOIN LATERAL (${dictionaryReaderReadings(sql`a.chapter_id`, sql`t.idx`)}) reading ON a.chapter_id IS NOT NULL
    WHERE i.user_id=${userId} AND t.is_word
  `;
}

export function readerFrequencies(scope: 'book' | 'chapter', userId?: string | null) {
  const table = sql.identifier(scope + '_word_frequencies');
  if (!userId) return sql`${table}`;
  const key = sql.identifier(scope === 'book' ? 'text_id' : 'chapter_id');
  return sql`(
    SELECT f.${key}, f.lemma_id, (f.occurrences-coalesce(d.n,0))::int AS occurrences
    FROM ${table} f LEFT JOIN (
      SELECT ${key}, lemma_id, count(*) AS n FROM (${ignoredWords(userId)}) ignored GROUP BY ${key},lemma_id
    ) d ON f.${key}=d.${key} AND f.lemma_id IS NOT DISTINCT FROM d.lemma_id
    WHERE f.occurrences>coalesce(d.n,0)
  )`;
}
