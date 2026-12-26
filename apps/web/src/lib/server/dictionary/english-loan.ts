import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { dictionaryEntries, lemmas } from '../db/schema.js';

// Reviewed entries take precedence over the original import's loan markers.
export function englishLoan(entry: SQLWrapper, importKey: SQL) {
  return sql<boolean>`coalesce((${entry}->>'english_loan')::boolean,
    exists(select 1 from hindi_reference_cache where key = ${importKey}))`;
}

export const englishLoanColumn = englishLoan(dictionaryEntries.entry, sql`
  (case when ${lemmas.language} = 'hi' then '' else ${lemmas.language}::text || ':' end)
  || 'loan:' || ${dictionaryEntries.lemmaId}`);

// For coverage, use the partial index for reviewed loans and look up only
// imported IDs without a review. Some old cache keys still hold external IDs.
export const hindiEnglishLoanIds = sql`
  SELECT lemma_id FROM hindi_entries WHERE (entry->>'english_loan')::boolean
  UNION ALL
  SELECT h.lemma_id FROM hindi_reference_cache c
  JOIN hindi_entries h ON h.lemma_id = substring(c.key FROM '^loan:([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$')::uuid
  WHERE c.key LIKE 'loan:%' AND h.entry->>'english_loan' IS NULL
`;
