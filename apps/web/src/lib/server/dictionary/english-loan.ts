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
