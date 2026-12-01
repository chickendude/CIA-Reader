import { sql } from 'drizzle-orm';
import { dictionaryEntries } from '../db/schema.js';

export { visibleAlternatives, type StoredHeadwords } from '$lib/dictionary/headwords';

export const alternativeHeadwordColumns = {
  alternatives: sql<string[] | null>`${dictionaryEntries.entry}->'alternative_headwords'`,
  hiddenAlternatives: sql<string[] | null>`${dictionaryEntries.entry}->'hidden_alternative_headwords'`,
};
