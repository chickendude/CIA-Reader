import { NOT_A_CHAPTER_BOOK_MEMBER } from './official-catalog.js';
import { analysisStale } from './analysis-stale';
import { randomUUID } from 'node:crypto';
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
  const [copy] = userId ? await db.select({ textId: schema.officialTextCopies.textId }).from(schema.officialTextCopies)
    .where(and(eq(schema.officialTextCopies.sourceTextId, textId), eq(schema.officialTextCopies.userId, userId))).limit(1) : [];
  const { ownerId, ...metadata } = text;
  return { ...metadata, words: stats?.words ?? 0, uniqueWords: stats?.uniqueWords ?? 0,
    unresolved: stats?.unresolved ?? 0, unparsedWords: stats?.unparsedWords ?? 0, knownPct: stats?.knownPct ?? null,
    knownWords: stats?.knownWords ?? 0, learningWords: stats?.learningWords ?? 0,
    knownHeadwords: stats?.knownHeadwords ?? 0, learningHeadwords: stats?.learningHeadwords ?? 0,
    learningPct: stats?.learningPct ?? null, uniquePct: stats?.uniquePct ?? null,
    chapters: Number(chapters?.chapters ?? 0), analysisStale: Boolean(stale?.stale),
    personalTextId: copy?.textId ?? (userId && ownerId === userId ? textId : null) };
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

/** Idempotent staff import; copied analyses and selections remain independent of the catalog. */
export async function importOfficialBook(textId: string, userId: string): Promise<string> {
  if (!(await isStaffMember(userId))) throw new OfficialBookError('Staff access required', 403);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${textId}),hashtext(${userId}))`);
    const [existing] = await tx.select().from(schema.officialTextCopies)
      .where(and(eq(schema.officialTextCopies.sourceTextId, textId), eq(schema.officialTextCopies.userId, userId))).limit(1);
    if (existing) return existing.textId;
    const [source] = await tx.select().from(schema.texts)
      .where(and(eq(schema.texts.id, textId), eq(schema.texts.visibility, 'official'))).limit(1).for('share');
    if (!source) throw new OfficialBookError('Book not found', 404);
    if (source.ownerId === userId) return source.id;
    if (source.status !== 'ready' || source.sourceType === 'pdf') throw new OfficialBookError('This book is not ready to import', 400);
    const copyId = randomUUID();
    await tx.insert(schema.texts).values({ id: copyId, ownerId: userId, language: source.language,
      mediaType: source.mediaType, seriesTitle: source.seriesTitle, seriesPosition: source.seriesPosition,
      title: source.title, sourceType: source.sourceType, status: 'ready', visibility: 'private', staffOnly: source.staffOnly });
    const chapters = await tx.select().from(schema.textChapters).where(eq(schema.textChapters.textId, textId));
    for (const chapter of chapters) {
      const chapterId = randomUUID();
      await tx.insert(schema.textChapters).values({ id: chapterId, textId: copyId, idx: chapter.idx,
        title: chapter.title, body: chapter.body, tokenCount: chapter.tokenCount, dictionarySplits: chapter.dictionarySplits });
      await tx.execute(sql`INSERT INTO text_tokens(chapter_id,idx,surface,lemma_id,lemma_candidates,features,
          is_ambiguous,is_oov,is_word,sentence_idx,romanization,number_forms,bbox)
        SELECT ${chapterId},idx,surface,lemma_id,lemma_candidates,features,is_ambiguous,is_oov,is_word,
          sentence_idx,romanization,number_forms,bbox FROM text_tokens WHERE chapter_id=${chapter.id}`);
      await tx.execute(sql`INSERT INTO hindi_occurrences
        SELECT ${chapterId},start_idx,end_idx,lemma_id,source_start,source_end,rules
        FROM hindi_occurrences WHERE chapter_id=${chapter.id}`);
      await tx.execute(sql`INSERT INTO hindi_chapter_analyses
        SELECT ${chapterId},revision,parser_version,source_words,unresolved_words,stats
        FROM hindi_chapter_analyses WHERE chapter_id=${chapter.id}`);
      await tx.execute(sql`INSERT INTO hindi_context_choices
        SELECT ${chapterId},source_occurrence_id,source_start,source_end,selected_lemma_ids,candidate_lemma_ids,
          origin,status,metadata FROM hindi_context_choices WHERE chapter_id=${chapter.id}`);
      await tx.execute(sql`INSERT INTO phrase_chapter_spans(phrase_id,chapter_id,start_token_idx,end_token_idx)
        SELECT phrase_id,${chapterId},start_token_idx,end_token_idx FROM phrase_chapter_spans WHERE chapter_id=${chapter.id}`);
    }
    await tx.insert(schema.officialTextCopies).values({ sourceTextId: textId, userId, textId: copyId });
    return copyId;
  });
}

// Lock the original before reading its copies. Imports hold a shared lock on
// the same row until the new copy and its link have both been saved.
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
