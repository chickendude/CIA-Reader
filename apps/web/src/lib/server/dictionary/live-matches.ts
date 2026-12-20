import { sql, type SQL } from 'drizzle-orm';

// The input supplies the language and original spelling of words missed by a saved parse.
// Keep the original spelling so callers can join matches back to individual occurrences.
export function liveDictionaryMatches(words: SQL) {
  // Separate the lookup keys so PostgreSQL can use equality joins and the
  // spelling indexes instead of comparing every word to every alternative.
  const candidates = (matches: (column: SQL) => SQL) => sql`
    SELECT w.*, l.id, l.headword AS saved FROM wanted w JOIN lemmas l ON l.language=w.language AND ${matches(sql`l.headword`)}
    UNION ALL
    -- Keep this lookup per spelling. Flattening it into a merge join can scan
    -- the entire forms index for a page of books.
    SELECT w.*, f.lemma_id, f.surface FROM wanted w CROSS JOIN LATERAL (
      SELECT f.lemma_id, f.surface FROM lemma_forms f
      WHERE f.quarantined_at IS NULL AND ${matches(sql`f.surface`)}
      OFFSET 0
    ) f
    UNION ALL
    SELECT w.*, f.lemma_id, f.surface FROM wanted w JOIN dictionary_pattern_forms f ON ${matches(sql`f.surface`)}
    UNION ALL
    SELECT w.*, h.lemma_id, alt.surface FROM dictionary_entries h
    CROSS JOIN LATERAL jsonb_array_elements_text(h.entry->'alternative_headwords') alt(surface)
    JOIN wanted w ON ${matches(sql`alt.surface`)}
    WHERE jsonb_typeof(h.entry->'alternative_headwords') = 'array' AND h.entry->'alternative_headwords' <> '[]'::jsonb
  `;
  return sql`
    WITH wanted AS MATERIALIZED (
      SELECT DISTINCT language, surface, CASE WHEN language='hi'
        THEN normalize(translate(surface, U&'\\200C\\200D\\FEFF', ''))
        ELSE normalize(trim(regexp_replace(surface, '[[:space:]]+', ' ', 'g'))) END AS spelling
      FROM (${words}) input
    ), candidates AS (
      ${candidates(column => sql`w.language <> 'ru' AND lower(normalize(${column})) = lower(w.spelling)
        AND (w.language <> 'hi' OR ${column} = w.spelling)`)}
      UNION ALL
      ${candidates(column => sql`w.language = 'ru' AND split_part(russian_key(${column}), ' ', 1) = split_part(russian_key(w.spelling), ' ', 1)
        AND russian_matches(w.spelling, ${column})`)}
    )
    SELECT w.language,w.surface,w.id,
      bool_or(w.language <> 'ru' OR russian_spelling(w.saved)=russian_spelling(w.spelling)) AS exact
    FROM candidates w LEFT JOIN dictionary_entries h ON h.lemma_id=w.id
    JOIN lemmas l ON l.id=w.id AND l.language=w.language
    WHERE (h.lemma_id IS NOT NULL OR w.language='ru')
      AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(h.entry->'excluded_forms') x(form)
        WHERE CASE WHEN w.language='ru' THEN russian_spelling(x.form)=russian_spelling(w.saved)
          ELSE lower(normalize(x.form))=lower(w.spelling) AND (w.language<>'hi' OR x.form=w.spelling) END)
    GROUP BY w.language,w.surface,w.id
  `;
}

// Only consult the current dictionary for tokens the reader would look up again.
export function liveTokenMatches(textIds: SQL, chapterIds?: SQL) {
  return sql`
    WITH missing AS MATERIALIZED (
      SELECT t.id,t.surface,b.language FROM texts b JOIN text_chapters ch ON ch.text_id=b.id
      LEFT JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
      JOIN text_tokens t ON t.chapter_id=ch.id
      WHERE b.id IN (${textIds}) ${chapterIds ? sql`AND ch.id IN (${chapterIds})` : sql``}
        AND t.is_word AND t.is_oov AND t.lemma_id IS NULL
        AND (a.chapter_id IS NULL OR a.revision IS DISTINCT FROM (SELECT revision FROM hindi_dictionary_state WHERE language=b.language::text))
    )
    SELECT t.id AS token_id,m.id AS lemma_id FROM missing t
    JOIN (${liveDictionaryMatches(sql`SELECT language,surface FROM missing`)}) m USING (language,surface)
  `;
}
