import { joinDictionaryEntries } from '$lib/components/reader/joined-tokens.js';
import type { ServerToken } from '$lib/components/reader/types';
import type { DB } from '../db';
import { loadChapterTokens } from './tokens';

export type ReviewConnection = Pick<DB, 'select' | 'execute'>;

// An inserted Hindi negation keeps its own reading between two parts of a phrase.
// Review the whole printed span once at its anchor and keep the particle independent.
export function reviewReadings(tokens: ServerToken[]) {
  const readings = new Map<string, ServerToken>();
  for (const token of joinDictionaryEntries(tokens)) {
    const reading = token.phraseReading ?? token;
    if (reading.id === token.id) readings.set(token.id, reading);
  }
  return readings;
}

type Location = { id: string; chapter_id: string; start: number };

// Only load the neighborhoods of dictionary phrases. The reader decides which
// overlaps to join after applying splits, corrections and confirmed choices.
export async function visibleReviewSpans(
  connection: ReviewConnection, viewerId: string, parts: Location[],
) {
  // A null end marks a word consumed by an earlier phrase.
  const ends = new Map<string, number | null>();
  for (const [chapterId, locations] of Map.groupBy(parts, p => p.chapter_id)) {
    const starts = new Map(locations.map(p => [p.id, p.start]));
    const tokens = await loadChapterTokens(chapterId, viewerId, undefined, true, starts, connection);
    if (!tokens) continue;
    const readings = reviewReadings(tokens);
    for (const token of tokens) {
      const reading = readings.get(token.id);
      if (!reading) ends.set(token.id, null);
      else if (token.dictionarySpanEnds) {
        const surface = reading.dictionaryGroup?.separated === false
          ? reading.dictionaryGroup.surface : reading.surface;
        ends.set(token.id, starts.get(token.id)! + [...surface].length);
      }
    }
  }
  return ends;
}
