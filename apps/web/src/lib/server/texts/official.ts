import type { LanguageCode } from '@ciareader/shared-types';
import type { MediaType } from '../../library/media.js';
import { bookAuthor } from './authors.js';
import { officialCatalog, NOT_A_CHAPTER_BOOK_MEMBER } from './official-catalog.js';
import { analysisStale } from './analysis-stale';
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { libraryBookStats } from './book-stats.js';
import { isStaffMember } from '../auth/staff.js';
import type { AnkiCard } from '../anki.js';
import type { DeckOptions, DeckScope } from '$lib/library/study-deck.js';
import { deckAppearances } from './deck-appearances.js';
import { officialDeckRows, studyCards, type KnownBook } from './study-deck.js';

export class OfficialBookError extends Error {
  constructor(message: string, public status: 400 | 403 | 404) { super(message); }
}

/** Public metadata only. Source bodies and occurrence contexts never leave this service. */
export async function getOfficialBookMetadata(textId: string) {
  const [text] = await db.select({ id: schema.texts.id, title: schema.texts.title, ownerId: schema.texts.ownerId,
    mediaType: schema.texts.mediaType, seriesTitle: schema.texts.seriesTitle, seriesPosition: schema.texts.seriesPosition,
    season: schema.texts.season, author: bookAuthor(sql`texts.author_name_id`),
    language: schema.texts.language, staffOnly: schema.texts.staffOnly, status: schema.texts.status })
    .from(schema.texts).where(and(eq(schema.texts.id, textId), eq(schema.texts.visibility, 'official'))).limit(1);
  return text ?? null;
}

export async function getOfficialBook(textId: string, userId?: string) {
  const text = await getOfficialBookMetadata(textId);
  if (!text) return null;
  const stats = (await libraryBookStats([textId], [], userId))[textId];
  const [chapters] = await db.execute(sql`
    SELECT count(*)::int AS chapters FROM text_chapters WHERE text_id=${textId}
  `);
  const [stale] = await db.execute(sql`
    SELECT ${analysisStale(sql`${textId}`)} AS stale
  `);
  const [saved] = userId ? await db.select({ textId: schema.librarySaves.textId }).from(schema.librarySaves)
    .where(and(eq(schema.librarySaves.textId, textId), eq(schema.librarySaves.userId, userId))).limit(1) : [];
  const { ownerId, ...metadata } = text;
  return { ...metadata, words: stats?.words ?? 0, uniqueWords: stats?.uniqueWords ?? 0,
    unresolved: stats?.unresolved ?? 0, unparsedWords: stats?.unparsedWords ?? 0, knownPct: stats?.knownPct ?? null,
    knownWords: stats?.knownWords ?? 0, learningWords: stats?.learningWords ?? 0,
    knownHeadwords: stats?.knownHeadwords ?? 0, learningHeadwords: stats?.learningHeadwords ?? 0,
    learningPct: stats?.learningPct ?? null, uniquePct: stats?.uniquePct ?? null,
    chapters: Number(chapters?.chapters ?? 0), analysisStale: Boolean(stale?.stale),
    personalTextId: saved?.textId ?? (userId && ownerId === userId ? textId : null) };
}

export type OfficialDeckScope = DeckScope;

export async function getOfficialBookCards(
  textId: string, userId: string, scope: DeckScope,
  settings: Omit<DeckOptions, 'scope'> = { target: 98, ignoreProper: false, ignoreLoans: false },
  knownBook?: KnownBook,
): Promise<AnkiCard[]> {
  const book = await getOfficialBookMetadata(textId);
  if (!book) throw new OfficialBookError('Book not found', 404);
  const options = { ...settings, scope };
  const chapters = sql`SELECT id, idx AS book_order FROM text_chapters WHERE text_id=${book.id}`;
  const rows = await officialDeckRows(book, userId, knownBook, deckAppearances(chapters, userId, 'study'));
  return studyCards(rows, options);
}

type OfficialSeries = { series: string; language: LanguageCode; mediaType: MediaType };

// Resolve titles and save their IDs in one statement. A save grants neither
// ownership nor permission to read or edit the source.
async function saveOfficialTitles(userId: string, selection: OfficialSeries | { id: string; collection: boolean }) {
  if (!(await isStaffMember(userId))) throw new OfficialBookError('Staff access required', 403);
  const single = 'id' in selection;
  const [result] = await db.execute<{ found: number; added: number }>(sql`
    WITH selected AS (
      SELECT id, "chapterCount" IS NOT NULL AS collection, "isOwner"
      FROM (${officialCatalog(single ? undefined : selection.language, userId)}) catalog
      WHERE ${single ? sql`id=${selection.id} AND ("chapterCount" IS NOT NULL)=${selection.collection}`
        : sql`"mediaType"=${selection.mediaType} AND lower("seriesTitle")=lower(${selection.series})`}
    ), added AS (
      INSERT INTO library_saves (user_id, text_id, collection_id)
      SELECT ${userId}, CASE WHEN NOT collection THEN id END, CASE WHEN collection THEN id END
      FROM selected WHERE NOT "isOwner" ORDER BY id
      ON CONFLICT DO NOTHING RETURNING 1
    )
    SELECT (SELECT count(*)::int FROM selected) AS found, count(*)::int AS added FROM added
  `);
  if (!result?.found) throw new OfficialBookError(single ? 'Book not found' : 'Series not found', 404);
  return result.added;
}

export async function importOfficialBook(textId: string, userId: string, collection = false): Promise<string> {
  await saveOfficialTitles(userId, { id: textId, collection });
  return textId;
}

export async function importOfficialSeries(selection: OfficialSeries, userId: string) {
  return { added: await saveOfficialTitles(userId, selection) };
}

// Old reader bookmarks contain the private ID assigned by the previous importer.
export async function officialSourceForBookmark(textId: string, userId: string) {
  const [source] = await db.execute<{ id: string; staff_only: boolean }>(sql`
    SELECT id, staff_only FROM texts WHERE visibility='official' AND id IN (
      SELECT source_text_id FROM official_text_copies WHERE user_id=${userId} AND text_id=${textId}
      UNION ALL
      SELECT text_id FROM library_saves WHERE user_id=${userId} AND legacy_text_id=${textId}
    )
  `);
  if (source?.staff_only && !(await isStaffMember(userId))) return;
  return source?.id;
}

export async function removeLibrarySave(id: string, userId: string) {
  const [removed] = await db.execute(sql`
    DELETE FROM library_saves WHERE user_id=${userId} AND (text_id=${id} OR collection_id=${id})
    RETURNING user_id
  `);
  if (!removed) throw new OfficialBookError('Title not saved', 404);
}

export async function deleteOfficialBook(textId: string, userId: string): Promise<void> {
  if (!(await isStaffMember(userId))) throw new OfficialBookError('Staff access required', 403);
  await db.transaction(async (tx) => {
    const [source] = await tx.select({ id: schema.texts.id }).from(schema.texts)
      .where(and(eq(schema.texts.id, textId), eq(schema.texts.visibility, 'official'), NOT_A_CHAPTER_BOOK_MEMBER))
      .for('update');
    if (!source) throw new OfficialBookError('Official book not found', 404);

    // Older copies could themselves be published and copied again.
    await tx.execute(sql`
      WITH RECURSIVE books(id) AS (
        SELECT ${source.id}::uuid
        UNION
        SELECT c.text_id FROM official_text_copies c JOIN books b ON b.id = c.source_text_id
      )
      DELETE FROM texts WHERE id IN (SELECT id FROM books)
    `);
  });
}
