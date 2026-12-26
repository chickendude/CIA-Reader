import type { LanguageCode } from '@ciareader/shared-types';
import { assumedKnownWords } from './book-comparison.js';
import { englishLoan } from '../dictionary/english-loan.js';
import { readingStatuses } from '../reading-status.js';
import { studyFrequencies } from './study-frequencies.js';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db/index.js';
import type { AnkiCard } from '../anki.js';
import { eligibleForDeck, studyDeckPlan, type DeckOptions, type StudyBand, type StudyEntry } from '$lib/library/study-deck.js';

type DeckRow = StudyEntry & { id: string | null; word: string | null; pos: string | null; definition: string | null };

export type KnownBook = { id: string; coverage: number };

export async function officialDeckRows(
  book: { id: string; language: LanguageCode }, userId?: string, knownBook?: KnownBook, appearances?: SQL,
) {
  const books = sql`SELECT id FROM texts WHERE id = ${book.id} AND visibility = 'official' AND language = ${book.language}`;
  return deckRowsForBooks(book, books, userId, knownBook, appearances);
}

type StudySource = { id: string | null; language: LanguageCode };

export function libraryDeckRows(
  source: StudySource & { textIds: string[] }, userId?: string, knownBook?: KnownBook,
) {
  // The selection contains authorized text IDs in reading order, across every page.
  const books = sql`SELECT id FROM unnest(${sql.param(source.textIds)}::uuid[]) AS members(id)`;
  return deckRowsForBooks(source, books, userId, knownBook);
}

async function deckRowsForBooks(
  book: StudySource, books: SQL, userId?: string, knownBook?: KnownBook, appearances?: SQL,
) {
  const deckRows = db.execute<DeckRow>(sql`
    WITH matches AS (${studyFrequencies(books, book.language, userId)}), frequencies AS (
      SELECT lemma_id, sum(occurrences)::float8 AS frequency, sum(matches)::int AS matches
      FROM matches GROUP BY lemma_id
    )
    SELECT l.id, l.headword AS word, l.pos, l.gloss_default AS definition, f.frequency, f.matches,
      CASE WHEN l.id IS NULL THEN 'unresolved' ELSE coalesce(k.status::text, 'unknown') END AS status,
      coalesce(l.pos = 'PROPN', false) AS proper,
      ${englishLoan(sql`h.entry`, sql`'loan:' || h.lemma_id`)} AS loan
    FROM frequencies f LEFT JOIN lemmas l ON l.id = f.lemma_id
    LEFT JOIN (${readingStatuses(userId)}) k ON k.lemma_id = l.id
    LEFT JOIN hindi_entries h ON h.lemma_id = l.id
    ${appearances ? sql`LEFT JOIN (${appearances}) appearance ON appearance.lemma_id=f.lemma_id` : sql``}
    ORDER BY f.frequency DESC, ${appearances ? sql`appearance.position,` : sql``} l.headword, l.pos, l.id
  `);
  if (!knownBook) return deckRows;
  const [rows, known] = await Promise.all([deckRows, assumedKnownWords(book, knownBook.id, knownBook.coverage, userId)]);
  for (const row of rows) {
    if (row.id && known.has(row.id) && row.status !== 'ignored') row.status = 'known';
  }
  return rows;
}

export function studyBands(rows: StudyEntry[]): StudyBand[] {
  const bands = new Map<string, StudyBand>();
  for (const { frequency, matches, status, proper, loan } of rows) {
    const key = [frequency, matches, status, proper, loan].join(':');
    const band = bands.get(key);
    if (band) band.entries++;
    else bands.set(key, { frequency, matches, status, proper, loan, entries: 1 });
  }
  return [...bands.values()];
}

export function studyCards(rows: DeckRow[], options: DeckOptions): AnkiCard[] {
  const plan = studyDeckPlan(studyBands(rows), options);
  return rows.filter(row => eligibleForDeck(row, options)).slice(0, plan.count).map(row => ({
    id: row.id!, word: row.word!, pos: row.pos!, definition: row.definition ?? '',
    frequency: row.matches, minedSentence: null, samples: [],
  }));
}
