import { sql } from 'drizzle-orm';
import { dictionaryEntries } from '../db/schema.js';

export const alternativeHeadwordColumns = {
  alternatives: sql<string[] | null>`${dictionaryEntries.entry}->'alternative_headwords'`,
  hiddenAlternatives: sql<string[] | null>`${dictionaryEntries.entry}->'hidden_alternative_headwords'`,
};

export type StoredHeadwords = {
  alternatives?: string[] | null;
  hiddenAlternatives?: string[] | null;
};

export function visibleAlternatives(headword: string, { alternatives, hiddenAlternatives }: StoredHeadwords) {
  const hidden = new Set(hiddenAlternatives);
  return [...new Set(alternatives)].filter((word) => word !== headword && !hidden.has(word));
}
