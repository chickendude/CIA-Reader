import { sql } from 'drizzle-orm';
import { hindiEnglishLoanIds } from './dictionary/english-loan.js';

export function assumesEnglishLoansKnown(userId: string) {
  return sql<boolean>`EXISTS (
    SELECT FROM user_languages WHERE user_id=${userId} AND language='hi' AND english_loans_as_known
  )`;
}

export function assumedKnownLoans(userId: string) {
  return sql`SELECT lemma_id FROM (${hindiEnglishLoanIds}) loans WHERE ${assumesEnglishLoansKnown(userId)}`;
}

// Keep assumptions out of the saved vocabulary. Even an explicit "unknown"
// takes precedence, so readers can study individual loans while this is on.
export function readingStatuses(userId?: string) {
  if (!userId) return sql`SELECT lemma_id, status FROM user_known_lemmas WHERE false`;
  return sql`
    SELECT lemma_id, status FROM user_known_lemmas WHERE user_id=${userId}
    UNION ALL
    SELECT loan.lemma_id, 'known'::known_lemma_status FROM (${assumedKnownLoans(userId)}) loan
    WHERE NOT EXISTS (
      SELECT FROM user_known_lemmas saved WHERE saved.user_id=${userId} AND saved.lemma_id=loan.lemma_id
    )
  `;
}
