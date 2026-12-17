import { sql, type SQLWrapper } from 'drizzle-orm';
import type { SearchInput } from './search.js';

// The public dictionary and workshop accept prefixes for headwords and whole inflected forms.
export function russianSearch({ query, id, headword }: SearchInput) {
  const spelling = sql`russian_spelling(${query})`;
  const prefix = (column: SQLWrapper) =>
    sql`left(russian_spelling(${column}), length(${spelling}))`;
  // Only an explicit ё needs the slower character-by-character check.
  const matchesPrefix = (column: SQLWrapper) => {
    const starts = sql`starts_with(russian_key(${column}), russian_key(${query}))`;
    return /ё/iu.test(query.normalize('NFC'))
      ? sql`(${starts} AND russian_matches(${query}, ${prefix(column)}))`
      : starts;
  };
  const key = sql`split_part(russian_key(${query}), ' ', 1)`;
  const forms = sql`
    SELECT f.lemma_id, f.surface FROM lemma_forms f
    WHERE f.quarantined_at IS NULL AND split_part(russian_key(f.surface), ' ', 1)=${key}
    UNION ALL
    SELECT f.lemma_id, f.surface FROM dictionary_pattern_forms f
    WHERE split_part(russian_key(f.surface), ' ', 1)=${key}`;
  const matchingForms = (exact: boolean) => sql`${id} IN (
    SELECT s.lemma_id FROM (${forms}) s
    WHERE ${exact ? sql`russian_spelling(s.surface)=${spelling}` : sql`russian_matches(${query}, s.surface)`}
      AND NOT EXISTS (
        SELECT FROM dictionary_entries e, jsonb_array_elements_text(e.entry->'excluded_forms') x(form)
        WHERE e.lemma_id=s.lemma_id AND russian_spelling(x.form)=russian_spelling(s.surface)
      )
  )`;
  return {
    matches: sql`(${matchesPrefix(headword)}
      OR ${id} IN (SELECT e.lemma_id FROM dictionary_entries e,
        jsonb_array_elements_text(e.entry->'alternative_headwords') alt(surface)
        WHERE e.entry ? 'alternative_headwords' AND ${matchesPrefix(sql`alt.surface`)})
      OR ${matchingForms(false)})`,
    order: sql`CASE
      WHEN russian_spelling(${headword})=${spelling} THEN 0
      WHEN ${matchingForms(true)} THEN 1
      WHEN russian_matches(${query}, ${headword}) THEN 2
      WHEN ${prefix(headword)}=${spelling} THEN 3
      ELSE 4 END`,
  };
}
