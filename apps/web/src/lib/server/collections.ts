/**
 * Collections service.
 *
 * Models a collection as an ordered group of texts that share a
 * language. Owner-or-admin manages membership; readers list their
 * own collections + the official catalog.
 *
 * Pure DB-side service — UI lives in routes/collections, /library,
 * and the reader's prev/next-text strip.
 */
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import { db, schema } from './db/index.js';
import type {
  Collection,
  CollectionItem,
  CollectionShare,
  Text,
  TextChapter,
  User,
} from './db/schema.js';
import type { LanguageCode } from '@ciareader/shared-types';
import { romanizeTitle } from './collection-titles.js';
import { bookAuthor, resolveAuthor } from './texts/authors.js';
import type { Author, Media, MediaType } from '../library/media.js';
import type { EpubImage } from './texts/epub.js';
import { chapterBookTransaction, type Transaction, type WritePages } from './texts/epub-images.js';
import { enqueueNlpJob } from './texts/jobs.js';
import { prependTitleToBody, type ChapterDraft } from './texts/chunking.js';
import { estimatedComprehensionForCollections } from './learning-stats.js';

export class CollectionError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 404 = 400,
  ) {
    super(message);
    this.name = 'CollectionError';
  }
}

export type CreateCollectionInput = {
  mediaType?: MediaType;
  author?: Author;
  ownerId: string;
  language: LanguageCode;
  kind?: Collection['kind'];
  title: string;
  englishTitle?: string | null;
  romanizedTitle?: string | null;
  description?: string | null;
  coverUrl?: string | null;
};

export async function createCollection(
  input: CreateCollectionInput,
): Promise<Collection> {
  const title = input.title.trim();
  if (!title) throw new CollectionError('title required');
  const romanizedTitle = input.romanizedTitle?.trim() || await romanizeTitle(input.language, title);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.collections)
      .values({
        ownerId: input.ownerId,
        language: input.language,
        mediaType: input.mediaType,
        authorNameId: await resolveAuthor(tx, input.language, input.mediaType, input.author),
        kind: input.kind ?? 'chapter_book',
        title,
        englishTitle: input.englishTitle?.trim() || null,
        romanizedTitle: romanizedTitle === title ? null : romanizedTitle,
        description: input.description?.trim() || null,
        coverUrl: input.coverUrl?.trim() || null,
      })
      .returning();
    if (!row) throw new CollectionError('insert returned no row');
    return row as Collection;
  });
}

// Updating the collection locks it until the upload commits. Concurrent
// uploads then see the previous file's last position before appending.
export async function prepareCollectionAppend(
  tx: Pick<typeof db, 'update' | 'select'>,
  collectionId: string,
  ownerId: string,
  language: LanguageCode,
) {
  const [collection] = await tx
    .update(schema.collections)
    .set({ updatedAt: new Date() })
    .where(and(
      eq(schema.collections.id, collectionId),
      eq(schema.collections.ownerId, ownerId),
      eq(schema.collections.language, language),
    ))
    .returning();
  if (!collection) throw new CollectionError('Collection unavailable for this language.', 404);
  const [row] = await tx
    .select({ position: sql<number>`COALESCE(MAX(position), -1)::int + 1` })
    .from(schema.collectionItems)
    .where(eq(schema.collectionItems.collectionId, collectionId));
  return { collection, position: row!.position };
}

export type CreateChapterBookInput = {
  romanizedTitle?: string | null;
  mediaType?: MediaType;
  author?: Author;
  collectionId?: string;
  ownerId: string;
  language: LanguageCode;
  title: string;
  /** `'epub'` or `'zip'` — surfaced on each child `texts` row so the
   *  library / admin views can tell where a chapter book came from. */
  sourceType: 'epub' | 'zip';
  // Each draft becomes one collection item. Indices start at zero
  // within this file, even when appending to an existing collection.
  chapters: Array<ChapterDraft & { section?: string | null; images?: EpubImage[] }>;
  now?: Date;
};

export type ChapterBookCreated = {
  collection: Collection;
  texts: Text[];
  items: CollectionItem[];
};

/**
 * Create a chapter book or append the archive to an owned collection.
 * Save chapters, their membership and NLP jobs together so a bad chapter
 * rolls back this file without affecting earlier uploads.
 */
export async function createChapterBookCollection(
  input: CreateChapterBookInput,
): Promise<ChapterBookCreated> {
  const flushes: Array<() => Promise<void>> = [];
  const romanizedTitle = input.collectionId ? null : await romanizeTitle(input.language, input.title.trim());
  const result = await chapterBookTransaction((tx, writePages) =>
    insertChapterBook(tx, writePages, { ...input, romanizedTitle }, { flushes }),
  );
  // Workers use a separate connection and can only read committed chapters.
  for (const flush of flushes) await flush();
  return result;
}

// Series imports insert the whole batch in one transaction and queue jobs together.
export async function insertChapterBook(
  tx: Transaction,
  writePages: WritePages,
  input: CreateChapterBookInput,
  options: { flushes: Array<() => Promise<void>>; catalog?: never }
    | { catalog: Media & { official: boolean; authorNameId?: string | null }; flushes?: never },
): Promise<ChapterBookCreated> {
  const { catalog } = options;
  const official = catalog?.official ?? false;
  const title = input.title.trim();
  if (!title) throw new CollectionError('title required');
  if (input.chapters.length === 0) {
    throw new CollectionError('chapter book must have at least one chapter');
  }
  const now = input.now ?? new Date();

  const authorNameId = catalog?.authorNameId ?? await resolveAuthor(tx, input.language, input.mediaType, input.author);
  let collection: Collection;
  let startPosition = 0;
  if (input.collectionId) {
    ({ collection, position: startPosition } = await prepareCollectionAppend(
      tx, input.collectionId, input.ownerId, input.language,
    ));
  } else {
    const [created] = await tx
      .insert(schema.collections)
      .values({
        ownerId: official ? null : input.ownerId,
        language: input.language,
        mediaType: input.mediaType,
        authorNameId,
        ...(catalog && { seriesTitle: catalog.seriesTitle, season: catalog.season, seriesPosition: catalog.seriesPosition }),
        kind: 'chapter_book',
        title,
        romanizedTitle: input.romanizedTitle,
        visibility: official ? 'official' : 'private',
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) throw new CollectionError('collection insert returned no row');
    collection = created;
  }

  const createdTexts: Text[] = [];
  const createdItems: CollectionItem[] = [];

  for (const draft of input.chapters) {
    // A single item uses the title entered on the form. Longer archives
    // keep chapter names and use the file title to group flat chapters.
    const chapterTitle = input.collectionId && input.chapters.length === 1
      ? title
      : draft.title?.trim() || 'Untitled';
    const [text] = (await tx
      .insert(schema.texts)
      .values({
        ownerId: official ? null : input.ownerId,
        language: input.language,
        mediaType: input.mediaType,
        authorNameId: collection.kind === 'chapter_book' ? null : authorNameId,
        title: chapterTitle,
        sourceType: input.sourceType,
        staffOnly: official,
        status: draft.images?.length ? 'ready' : 'pending',
        visibility: official ? 'official' : 'private',
        createdAt: now,
        updatedAt: now,
      })
      .returning()) as Text[];
    if (!text) throw new CollectionError('text insert returned no row');

    let chapterId: string | undefined;
    if (draft.images?.length) {
      await writePages(text.id, draft.images, chapterTitle, now);
    } else {
      // Include the title in the text that the reader can tokenize.
      const { body: bodyWithTitle, tokenCount: tokenCountWithTitle } =
        prependTitleToBody(chapterTitle, draft.body);
      const [chapterRow] = (await tx
        .insert(schema.textChapters)
        .values({
          textId: text.id,
          idx: 0,
          title: chapterTitle,
          body: bodyWithTitle,
          tokenCount: tokenCountWithTitle,
          createdAt: now,
        })
        .returning()) as TextChapter[];
      if (!chapterRow) {
        throw new CollectionError('chapter insert returned no row');
      }

      chapterId = chapterRow.id;
    }

    const [item] = (await tx
      .insert(schema.collectionItems)
      .values({
        collectionId: collection.id,
        textId: text.id,
        position: startPosition + draft.idx,
        sectionTitle: draft.section ?? (input.collectionId && input.chapters.length > 1 ? title : null),
        createdAt: now,
      })
      .returning()) as CollectionItem[];
    if (!item) throw new CollectionError('item insert returned no row');

    if (chapterId && options.flushes) {
      const job = await enqueueNlpJob({ textId: text.id, chapterIds: [chapterId], now, tx });
      if (job.flush) options.flushes.push(job.flush);
    }
    createdTexts.push(text);
    createdItems.push(item);
  }

  return {
    collection,
    texts: createdTexts,
    items: createdItems,
  };
}

async function loadCollection(id: string): Promise<Collection | null> {
  const [row] = (await db
    .select()
    .from(schema.collections)
    .where(eq(schema.collections.id, id))
    .limit(1)) as Collection[];
  return row ?? null;
}

function canManage(
  c: Collection,
  actor: Pick<User, 'id' | 'role'>,
): boolean {
  return actor.role === 'admin' || c.ownerId === actor.id;
}

export type UpdateCollectionInput = {
  collectionId: string;
  actor: Pick<User, 'id' | 'role'>;
  patch: Partial<{
    title: string;
    englishTitle: string | null;
    romanizedTitle: string | null;
    description: string | null;
    coverUrl: string | null;
    kind: Collection['kind'];
    visibility: Collection['visibility'];
  }>;
};

export async function updateCollection(
  input: UpdateCollectionInput,
): Promise<Collection> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, input.actor)) {
    throw new CollectionError('only the owner can update', 403);
  }
  // Promotion to official is admin-only; mirrors text-visibility
  // policy.
  if (
    input.patch.visibility === 'official' &&
    input.actor.role !== 'admin'
  ) {
    throw new CollectionError(
      'only admins can mark a collection official',
      403,
    );
  }
  if (c.visibility === 'official' && input.actor.role !== 'admin') {
    throw new CollectionError(
      'only admins can change visibility on an official collection',
      403,
    );
  }

  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.patch.title !== undefined) set.title = input.patch.title.trim();
  if (input.patch.englishTitle !== undefined) set.englishTitle = input.patch.englishTitle?.trim() || null;
  const title = input.patch.title?.trim() ?? c.title;
  if (input.patch.romanizedTitle !== undefined || title !== c.title) {
    const reading = input.patch.romanizedTitle?.trim() || await romanizeTitle(c.language, title);
    set.romanizedTitle = reading === title ? null : reading;
  }
  if (input.patch.description !== undefined)
    set.description = input.patch.description?.trim() || null;
  if (input.patch.coverUrl !== undefined)
    set.coverUrl = input.patch.coverUrl?.trim() || null;
  if (input.patch.kind !== undefined) set.kind = input.patch.kind;
  if (input.patch.visibility !== undefined)
    set.visibility = input.patch.visibility;
  if ((input.patch.kind && input.patch.kind !== 'chapter_book') ||
      (input.patch.visibility && input.patch.visibility !== 'official')) {
    set.seriesTitle = null;
    set.seriesPosition = null;
    set.season = null;
  }

  const [updated] = await db
    .update(schema.collections)
    .set(set)
    .where(eq(schema.collections.id, input.collectionId))
    .returning();
  if (!updated) throw new CollectionError('update returned no row');
  return updated as Collection;
}

export type CollectionActor = {
  collectionId: string;
  actor: Pick<User, 'id' | 'role'>;
};

/**
 * Delete a collection. For `chapter_book` collections, also cascades
 * to the member texts — those rows only exist as chapters of the
 * book, so a "delete book" gesture should clean them up too.
 *
 * For `course` and `anthology` kinds the member texts are
 * independent (curators just group them), so we leave the texts
 * alone and only break the collection-item links.
 *
 * Wrapped in a transaction so a chapter_book delete is all-or-
 * nothing: either every chapter goes with the book, or none do.
 */
export async function deleteCollection(input: CollectionActor): Promise<void> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  const staffBook = input.actor.role === 'staff' && c.kind === 'chapter_book' && c.visibility === 'official';
  if (!staffBook && !canManage(c, input.actor)) {
    throw new CollectionError('only the owner can delete', 403);
  }

  if (c.kind === 'chapter_book') {
    await db.transaction(async (tx) => {
      if (staffBook) {
        const [book] = await tx.select({ id: schema.collections.id }).from(schema.collections)
          .where(and(eq(schema.collections.id, c.id), eq(schema.collections.visibility, 'official'),
            eq(schema.collections.kind, 'chapter_book'))).for('update');
        if (!book) throw new CollectionError('Official book no longer available', 404);
      }
      // Read the chapter IDs before deleting the collection cascades to its items.
      const items = await tx.select({ textId: schema.collectionItems.textId })
        .from(schema.collectionItems).where(eq(schema.collectionItems.collectionId, c.id));
      const textIds = items.map(r => r.textId);
      await tx
        .delete(schema.collections)
        .where(eq(schema.collections.id, c.id));
      if (textIds.length > 0) {
        await tx
          .delete(schema.texts)
          .where(and(inArray(schema.texts.id, textIds), staffBook ? eq(schema.texts.visibility, 'official') : undefined));
      }
    });
    return;
  }

  await db
    .delete(schema.collections)
    .where(eq(schema.collections.id, input.collectionId));
}

export type AddItemInput = CollectionActor & {
  textId: string;
  /** Position to insert at; defaults to the end. */
  position?: number;
};

/**
 * Add a text to a collection. The text's language must match the
 * collection's; we check that explicitly so a curator can't end up
 * with a Hindi novel containing a Marathi chapter.
 */
export async function addCollectionItem(
  input: AddItemInput,
): Promise<CollectionItem> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, input.actor)) {
    throw new CollectionError('only the owner can add items', 403);
  }
  const [text] = (await db
    .select({ id: schema.texts.id, language: schema.texts.language })
    .from(schema.texts)
    .where(eq(schema.texts.id, input.textId))
    .limit(1)) as Array<{ id: string; language: string }>;
  if (!text) throw new CollectionError('text not found', 404);
  if (text.language !== c.language) {
    throw new CollectionError(
      `text language (${text.language}) does not match collection (${c.language})`,
    );
  }

  let position = input.position;
  if (position === undefined) {
    const [{ max } = { max: -1 }] = (await db
      .select({ max: sql<number>`COALESCE(MAX(position), -1)::int` })
      .from(schema.collectionItems)
      .where(eq(schema.collectionItems.collectionId, input.collectionId))) as Array<{
      max: number;
    }>;
    position = (max ?? -1) + 1;
  }

  const [row] = await db
    .insert(schema.collectionItems)
    .values({
      collectionId: input.collectionId,
      textId: input.textId,
      position,
    })
    .onConflictDoUpdate({
      target: [
        schema.collectionItems.collectionId,
        schema.collectionItems.textId,
      ],
      set: { position },
    })
    .returning();
  if (!row) throw new CollectionError('insert returned no row');
  return row as CollectionItem;
}

export type RemoveItemInput = CollectionActor & { textId: string };

export async function removeCollectionItem(
  input: RemoveItemInput,
): Promise<void> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, input.actor)) {
    throw new CollectionError('only the owner can remove items', 403);
  }
  await db
    .delete(schema.collectionItems)
    .where(
      and(
        eq(schema.collectionItems.collectionId, input.collectionId),
        eq(schema.collectionItems.textId, input.textId),
      ),
    );
}

export type ReorderInput = CollectionActor & {
  /** Ordered list of textIds in the collection's intended new order.
   *  Must match the collection's existing items exactly (no missing,
   *  no extra) — the service rejects partial reorders so a buggy
   *  client can't silently lose a member. */
  textIds: string[];
};

export async function reorderCollection(
  input: ReorderInput,
): Promise<CollectionItem[]> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, input.actor)) {
    throw new CollectionError('only the owner can reorder', 403);
  }
  const existing = (await db
    .select()
    .from(schema.collectionItems)
    .where(eq(schema.collectionItems.collectionId, input.collectionId))) as CollectionItem[];
  const existingIds = new Set(existing.map((r) => r.textId));
  const submitted = new Set(input.textIds);
  if (existingIds.size !== submitted.size) {
    throw new CollectionError(
      `reorder must include every member (got ${submitted.size}, have ${existingIds.size})`,
    );
  }
  for (const id of existingIds) {
    if (!submitted.has(id)) {
      throw new CollectionError(`reorder missing text ${id}`);
    }
  }

  // Rewrite positions in one batch. Drizzle doesn't expose
  // multi-row UPDATE in a single SQL statement nicely; we issue N
  // updates wrapped in a transaction.
  await db.transaction(async (tx) => {
    let i = 0;
    for (const textId of input.textIds) {
      await tx
        .update(schema.collectionItems)
        .set({ position: i })
        .where(
          and(
            eq(schema.collectionItems.collectionId, input.collectionId),
            eq(schema.collectionItems.textId, textId),
          ),
        );
      i += 1;
    }
  });

  return (await db
    .select()
    .from(schema.collectionItems)
    .where(eq(schema.collectionItems.collectionId, input.collectionId))
    .orderBy(asc(schema.collectionItems.position))) as CollectionItem[];
}

export type CollectionListItem = {
  author?: Author | null;
  collection: Collection;
  textCount: number;
  /** The chapter-text to open when the book is tapped: the one read most
   *  recently, else the first chapter. Null only for an empty book. */
  openTextId?: string | null;
  /** Estimated comprehension for the owner (0–100 int) aggregated over
   *  every text in the collection, or null when none of its texts have
   *  tokens yet (worker hasn't run) so the UI shows a dash, not 0%. */
  estimatedComprehensionPct?: number | null;
  /** Aggregate reading progress across the book's chapter-texts, 0–100,
   *  token-weighted to match the reader's bar. */
  progressPct: number;
};

export async function listOwnedCollectionSummaries(
  userId: string,
) {
  return (await db
    .select({
      collection: schema.collections,
      author: bookAuthor(sql`collections.author_name_id`),
      textCount: sql<number>`COUNT(${schema.collectionItems.textId})::int`,
    })
    .from(schema.collections)
    .leftJoin(
      schema.collectionItems,
      eq(schema.collectionItems.collectionId, schema.collections.id),
    )
    .where(eq(schema.collections.ownerId, userId))
    .groupBy(schema.collections.id)
    .orderBy(desc(schema.collections.updatedAt))) as Array<{
    collection: Collection;
    author: Author | null;
    textCount: number;
  }>;
}

export async function collectionReadingPositions(userId: string, collectionIds: string[]) {
  type Chapter = { textId: string; position: number; tokens: number; updatedAt: Date | null; pctRead: number };
  const positions = new Map<string, { openTextId: string; progressPct: number; averagePct: number }>();
  if (!collectionIds.length) return positions;

  const items = await db.select({
    collectionId: schema.collectionItems.collectionId,
    textId: schema.collectionItems.textId,
    position: schema.collectionItems.position,
    tokens: sql<number>`COALESCE((SELECT SUM(${schema.textChapters.tokenCount}) FROM ${schema.textChapters}
      WHERE ${schema.textChapters.textId} = ${schema.collectionItems.textId}), 0)::int`,
    updatedAt: schema.userTextProgress.updatedAt,
    pctRead: sql<number>`COALESCE(${schema.userTextProgress.pctRead}, 0)`,
  }).from(schema.collectionItems)
    .leftJoin(schema.userTextProgress, and(
      eq(schema.userTextProgress.textId, schema.collectionItems.textId),
      eq(schema.userTextProgress.userId, userId),
    ))
    .where(inArray(schema.collectionItems.collectionId, collectionIds))
    .orderBy(asc(schema.collectionItems.position));

  const byCollection = new Map<string, Chapter[]>();
  for (const item of items) {
    const chapters = byCollection.get(item.collectionId);
    if (chapters) chapters.push(item);
    else byCollection.set(item.collectionId, [item]);
  }
  for (const [id, chapters] of byCollection) {
    let resume: Chapter | undefined;
    for (const chapter of chapters) {
      if (chapter.updatedAt && (!resume?.updatedAt || chapter.updatedAt > resume.updatedAt)) resume = chapter;
    }
    positions.set(id, {
      openTextId: (resume ?? chapters[0]!).textId,
      progressPct: bookProgressPct(chapters, resume),
      // Courses and anthologies track completion of each text independently.
      averagePct: Math.round(chapters.reduce((sum, chapter) => sum + chapter.pctRead, 0) / chapters.length),
    });
  }
  return positions;
}

export async function listCollectionsForUser(userId: string): Promise<CollectionListItem[]> {
  const rows = await listOwnedCollectionSummaries(userId);
  const ids = rows.map(row => row.collection.id);
  const [positions, comprehension] = await Promise.all([
    collectionReadingPositions(userId, ids),
    estimatedComprehensionForCollections(userId, ids),
  ]);
  return rows.map(row => ({
    ...row,
    openTextId: positions.get(row.collection.id)?.openTextId ?? null,
    estimatedComprehensionPct: comprehension.get(row.collection.id) ?? null,
    progressPct: positions.get(row.collection.id)?.progressPct ?? 0,
  }));
}

/** Token-weighted whole-book progress (0–100), mirroring the reader's bar.
 *  [lr] is the resume chapter: its position + within-chapter pct_read. */
export function bookProgressPct(
  chapters: Array<{ position: number; tokens: number }>,
  lr: { position: number; pctRead: number } | undefined,
): number {
  if (!lr || chapters.length === 0) return 0;
  const fraction = lr.pctRead / 100;
  const totalTokens = chapters.reduce((s, c) => s + c.tokens, 0);
  if (totalTokens > 0) {
    const before = chapters
      .filter((c) => c.position < lr.position)
      .reduce((s, c) => s + c.tokens, 0);
    const current = chapters.find((c) => c.position === lr.position)?.tokens ?? 0;
    return Math.min(100, Math.round(((before + fraction * current) / totalTokens) * 100));
  }
  return Math.min(100, Math.round(((lr.position + fraction) / chapters.length) * 100));
}

export async function listOfficialCollections(
  language?: LanguageCode,
): Promise<CollectionListItem[]> {
  const conditions = [eq(schema.collections.visibility, 'official')];
  if (language) conditions.push(eq(schema.collections.language, language));
  const rows = (await db
    .select({
      collection: schema.collections,
      author: bookAuthor(sql`collections.author_name_id`),
      textCount: sql<number>`COUNT(${schema.collectionItems.textId})::int`,
    })
    .from(schema.collections)
    .leftJoin(
      schema.collectionItems,
      eq(schema.collectionItems.collectionId, schema.collections.id),
    )
    .where(and(...conditions))
    .groupBy(schema.collections.id)
    .orderBy(desc(schema.collections.updatedAt))) as Array<{
    collection: Collection;
    author: Author | null;
    textCount: number;
  }>;
  return rows.map((r) => ({ ...r, progressPct: 0 }));
}

export type CollectionDetail = {
  collection: Collection;
  items: Array<{
    position: number;
    /** Parent-section title from the source TOC (Part heading, etc.).
     *  `null` for flat collections + manually-curated ones. */
    sectionTitle: string | null;
    text: Text;
    /** Total tokens across the chapter-text's chapters (for word counts /
     *  book-progress weighting). */
    wordCount: number;
  }>;
};

export async function loadCollectionDetail(
  collectionId: string,
): Promise<CollectionDetail | null> {
  const c = await loadCollection(collectionId);
  if (!c) return null;
  const rows = (await db
    .select({
      position: schema.collectionItems.position,
      sectionTitle: schema.collectionItems.sectionTitle,
      text: schema.texts,
      wordCount: sql<number>`COALESCE((SELECT SUM(${schema.textChapters.tokenCount}) FROM ${schema.textChapters} WHERE ${schema.textChapters.textId} = ${schema.texts.id}), 0)::int`,
    })
    .from(schema.collectionItems)
    .innerJoin(
      schema.texts,
      eq(schema.texts.id, schema.collectionItems.textId),
    )
    .where(eq(schema.collectionItems.collectionId, collectionId))
    .orderBy(asc(schema.collectionItems.position))) as Array<{
    position: number;
    sectionTitle: string | null;
    text: Text;
    wordCount: number;
  }>;
  return { collection: c, items: rows };
}

// ---------------------------------------------------------------
// Collection shares
// ---------------------------------------------------------------

export type CollectionShareInput = {
  collectionId: string;
  recipientUserId: string;
  actor: Pick<User, 'id' | 'role'>;
};

export async function grantCollectionShare(
  input: CollectionShareInput,
): Promise<CollectionShare> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, input.actor)) {
    throw new CollectionError('only the owner can share', 403);
  }
  if (c.ownerId === input.recipientUserId) {
    throw new CollectionError('cannot share a collection with its owner');
  }
  const [recipient] = (await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, input.recipientUserId))
    .limit(1)) as Array<{ id: string }>;
  if (!recipient) throw new CollectionError('recipient not found', 404);

  const now = new Date();
  const [row] = await db
    .insert(schema.collectionShares)
    .values({
      collectionId: input.collectionId,
      sharedWithUserId: input.recipientUserId,
      grantedById: input.actor.id,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: [
        schema.collectionShares.collectionId,
        schema.collectionShares.sharedWithUserId,
      ],
      set: { grantedById: input.actor.id },
    })
    .returning();
  if (!row) throw new CollectionError('insert returned no row');

  // Promote private → shared so canReadText accepts the recipient.
  if (c.visibility === 'private') {
    await db
      .update(schema.collections)
      .set({ visibility: 'shared', updatedAt: now })
      .where(eq(schema.collections.id, input.collectionId));
  }
  return row as CollectionShare;
}

export async function revokeCollectionShare(
  input: CollectionShareInput,
): Promise<void> {
  const c = await loadCollection(input.collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, input.actor)) {
    throw new CollectionError('only the owner can revoke', 403);
  }
  await db
    .delete(schema.collectionShares)
    .where(
      and(
        eq(schema.collectionShares.collectionId, input.collectionId),
        eq(schema.collectionShares.sharedWithUserId, input.recipientUserId),
      ),
    );
}

export async function listCollectionShares(
  collectionId: string,
  actor: Pick<User, 'id' | 'role'>,
): Promise<CollectionShare[]> {
  const c = await loadCollection(collectionId);
  if (!c) throw new CollectionError('collection not found', 404);
  if (!canManage(c, actor)) {
    throw new CollectionError('only the owner can list shares', 403);
  }
  return (await db
    .select()
    .from(schema.collectionShares)
    .where(
      eq(schema.collectionShares.collectionId, collectionId),
    )) as CollectionShare[];
}

/**
 * share row decorated with the recipient's email + display
 * name. The bare `CollectionShare` only carries `sharedWithUserId`
 * which isn't human-readable; the manage-shares UI (and the GET
 * /shares JSON endpoint) call this so the owner sees who actually
 * has access. Recipients that have since been deleted come through
 * with `recipient: null`.
 */
export type CollectionShareWithRecipient = CollectionShare & {
  recipient: {
    id: string;
    email: string;
    displayName: string | null;
  } | null;
};

export async function listCollectionSharesWithRecipients(
  collectionId: string,
  actor: Pick<User, 'id' | 'role'>,
): Promise<CollectionShareWithRecipient[]> {
  const shares = await listCollectionShares(collectionId, actor);
  if (shares.length === 0) return [];
  const ids = shares.map((s) => s.sharedWithUserId);
  const recipients = (await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      displayName: schema.users.displayName,
    })
    .from(schema.users)
    .where(inArray(schema.users.id, ids))) as Array<{
    id: string;
    email: string;
    displayName: string | null;
  }>;
  const byId = new Map(recipients.map((r) => [r.id, r]));
  return shares.map((s) => ({
    ...s,
    recipient: byId.get(s.sharedWithUserId) ?? null,
  }));
}

/**
 * does this viewer have a share row for this collection?
 * Used by the collection detail page (`/collections/:id`) to grant
 * non-owners view access. Cheap lookup against the
 * `(collectionId, sharedWithUserId)` unique index.
 */
export async function viewerHasCollectionShare(
  viewerId: string,
  collectionId: string,
): Promise<boolean> {
  const [row] = (await db
    .select({ collectionId: schema.collectionShares.collectionId })
    .from(schema.collectionShares)
    .where(
      and(
        eq(schema.collectionShares.collectionId, collectionId),
        eq(schema.collectionShares.sharedWithUserId, viewerId),
      ),
    )
    .limit(1)) as Array<{ collectionId: string }>;
  return Boolean(row);
}

/**
 * Used by canReadText: does the viewer have access to `textId` via
 * a collection share? The text is shared if it's a member of any
 * collection the viewer has been granted access to.
 */
export async function viewerHasCollectionShareForText(
  viewerId: string,
  textId: string,
): Promise<boolean> {
  const [row] = (await db
    .select({ collectionId: schema.collectionShares.collectionId })
    .from(schema.collectionShares)
    .innerJoin(
      schema.collectionItems,
      eq(
        schema.collectionItems.collectionId,
        schema.collectionShares.collectionId,
      ),
    )
    .where(
      and(
        eq(schema.collectionShares.sharedWithUserId, viewerId),
        eq(schema.collectionItems.textId, textId),
      ),
    )
    .limit(1)) as Array<{ collectionId: string }>;
  return Boolean(row);
}

// ---------------------------------------------------------------

/**
 * When several visible collections contain the same text, use the most recently updated one for
 * the previous and next links.
 */
/** One chapter (member text) of a collection, shaped for the reader's
 *  chapter-selector TOC + whole-book progress. Each member of a
 *  chapter-book is a single-chapter `texts` row, so `tokenCount` is the
 *  sum of that text's chapter token counts (one chapter in practice). */
export type ReaderCollectionChapter = {
  textId: string;
  position: number;
  title: string;
  tokenCount: number;
};

export type ReaderCollectionContext = {
  collection: Collection;
  position: number;
  prevTextId: string | null;
  nextTextId: string | null;
  totalCount: number;
  /** Every sibling in display order — drives the reader's chapter TOC
   *  dropdown and the whole-book progress math. Cheap to ship inline:
   *  one small row per chapter (id + title + count). */
  chapters: ReaderCollectionChapter[];
};

export async function readerCollectionContext(
  textId: string,
): Promise<ReaderCollectionContext | null> {
  const [hit] = (await db
    .select({
      collection: schema.collections,
      position: schema.collectionItems.position,
    })
    .from(schema.collectionItems)
    .innerJoin(
      schema.collections,
      eq(schema.collections.id, schema.collectionItems.collectionId),
    )
    .where(eq(schema.collectionItems.textId, textId))
    .orderBy(desc(schema.collections.updatedAt))
    .limit(1)) as Array<{ collection: Collection; position: number }>;
  if (!hit) return null;

  // Pull every sibling with its title + summed token count in one
  // grouped query — same COUNT/groupBy idiom as listCollectionsForUser.
  // leftJoin on text_chapters so a member whose chapter rows haven't
  // landed yet still appears (tokenCount 0) rather than dropping out.
  const siblings = (await db
    .select({
      textId: schema.collectionItems.textId,
      position: schema.collectionItems.position,
      title: schema.texts.title,
      tokenCount: sql<number>`COALESCE(SUM(${schema.textChapters.tokenCount}), 0)::int`,
    })
    .from(schema.collectionItems)
    .innerJoin(
      schema.texts,
      eq(schema.texts.id, schema.collectionItems.textId),
    )
    .leftJoin(
      schema.textChapters,
      eq(schema.textChapters.textId, schema.collectionItems.textId),
    )
    .where(eq(schema.collectionItems.collectionId, hit.collection.id))
    .groupBy(
      schema.collectionItems.textId,
      schema.collectionItems.position,
      schema.texts.title,
    )
    .orderBy(asc(schema.collectionItems.position))) as Array<{
    textId: string;
    position: number;
    title: string | null;
    tokenCount: number;
  }>;
  const chapters: ReaderCollectionChapter[] = siblings.map((s) => ({
    textId: s.textId,
    position: s.position,
    // Empty / whitespace titles fall back to 'Untitled', matching the
    // chapter-book creation default.
    title: s.title?.trim() || 'Untitled',
    tokenCount: Math.max(0, s.tokenCount ?? 0),
  }));
  const totalCount = siblings.length;
  const idx = siblings.findIndex((s) => s.position === hit.position);
  return {
    collection: hit.collection,
    position: hit.position,
    prevTextId: idx > 0 ? (siblings[idx - 1]?.textId ?? null) : null,
    nextTextId:
      idx >= 0 && idx < siblings.length - 1
        ? (siblings[idx + 1]?.textId ?? null)
        : null,
    totalCount,
    chapters,
  };
}
