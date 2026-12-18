import { inArray, sql } from 'drizzle-orm';
import type { ReviewLanguage } from '$lib/dictionary/context-review';
import type { MergeSelection, MergeToken, WordMerge } from '$lib/dictionary/word-merge';
import { hindiSyllableRuns, matchHindiMerges } from '$lib/dictionary/hindi-syllables';
import type { DB } from '../db/index';
import { hindiMergeEntries } from './hindi-syllables.js';
import { findRussianMerges, russianMergeSpan } from './russian-merges.js';

// Check both new selections and saved merges against the current dictionary.
export async function matchWordMerges(
  connection: Pick<DB, 'execute'>,
  language: ReviewLanguage,
  tokens: MergeToken[],
  selections: MergeSelection[],
  lock = false,
): Promise<WordMerge[]> {
  switch (language) {
    case 'hi': {
      const ids = selections.map(m => m.lemmaId);
      const entries = await hindiMergeEntries(connection, inArray(sql`l.id`, ids), lock);
      return matchHindiMerges(hindiSyllableRuns(tokens), entries);
    }
    case 'ru':
      return findRussianMerges(connection, selections.flatMap(m => russianMergeSpan(tokens, m.first, m.last) ?? []));
  }
}
