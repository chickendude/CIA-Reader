import { resolveAuthor } from './authors.js';
import type { Author, Media, MediaType } from '../../library/media.js';
import { and, eq, ne } from 'drizzle-orm';

import { db, schema } from '../db/index.js';
import type { LanguageCode } from '@ciareader/shared-types';
import {
  isSupportedLanguage,
  LANGUAGES,
  SUPPORTED_LANGUAGE_CODES,
} from '@ciareader/shared-types';
import type { Collection, Text, TextChapter, User } from '../db/schema.js';
import {
  splitIntoChapters,
  estimateTokenCount,
  prependTitleToBody,
  type ChapterDraft,
} from './chunking.js';
import { chapterBookTransaction } from './epub-images.js';
import { parseEpub, EpubParseError, type EpubImage } from './epub.js';
import { parseChapterZip, ZipParseError } from './zip.js';
import { enqueueNlpJob } from './jobs.js';
import { createChapterBookCollection, prepareCollectionAppend } from '../collections.js';

export { EpubParseError, ZipParseError };

export class TextValidationError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 404 = 400,
  ) {
    super(message);
    this.name = 'TextValidationError';
  }
}

/**
 * Thrown when an EPUB's `<dc:language>` is one of our supported codes
 * but doesn't match the language the user selected at upload time.
 * The form/API layer surfaces the message so the user can fix the
 * dropdown without re-picking the file.
 */
export class EpubLanguageMismatchError extends TextValidationError {
  constructor(
    public readonly declaredLanguage: LanguageCode,
    public readonly selectedLanguage: string,
  ) {
    const declaredName = LANGUAGES[declaredLanguage].displayName;
    const selectedName = LANGUAGES[selectedLanguage as LanguageCode]?.displayName
      ?? selectedLanguage;
    super(
      `This EPUB declares its language as ${declaredName} (${declaredLanguage}),` +
        ` but you selected ${selectedName}. Re-select the language or upload a different file.`,
    );
    this.name = 'EpubLanguageMismatchError';
  }
}

/** Hard cap on a single pasted body. 1 MB of UTF-8 is comfortably
 * bigger than a typical short story but small enough that we don't
 * accidentally accept a whole novel pasted into the textarea (use the
 * `.txt` drop-zone for that). */
export const MAX_PASTE_BYTES = 1_000_000;

/** Hard cap on a `.txt` upload. 10MB is enough for any
 * realistic novel + a generous margin — at ~3 bytes/codepoint for
 * Devanagari that's ~3M codepoints, well past anything a user would
 * realistically read in one go. */
export const MAX_TXT_BYTES = 10_000_000;

/** Hard cap on the raw EPUB archive size. 50MB covers anything
 * with reasonable images; bigger files almost always indicate
 * embedded video / audio that we can't use anyway. */
export const MAX_EPUB_BYTES = 50_000_000;

/** Hard cap on a chapter-book ZIP upload. Same envelope as EPUB —
 * a few MB of `.txt` files compress trivially, but we don't want the
 * surface area for someone to bury a multi-gig archive in the form. */
export const MAX_ZIP_BYTES = 50_000_000;

/** Hard cap on the visible title; the library card and `<title>` tag
 * both render this without truncation. */
export const MAX_TITLE_LEN = 200;
export const MIN_TITLE_LEN = 1;

export type SourceType = 'paste' | 'txt' | 'epub' | 'zip';

type UploadMetadata = {
  language: string;
  title: string;
  author?: Author;
  mediaType?: MediaType;
};

export type CreatePastedTextInput = UploadMetadata & {
  collectionId?: string;
  body: string;
};

export type CreateTxtTextInput = CreatePastedTextInput;

export type CreatedText = {
  text: Text;
  /** First chapter (idx=0) — convenient for the typical "redirect to
   * the reader" caller. The full chapter list is on `chapters`. */
  chapter: TextChapter;
  chapters: TextChapter[];
};

// Re-export so callers don't have to know about the chunking module.
export { estimateTokenCount };

function normalizeBody(body: string): string {
  // NFC is the canonical form for Indic scripts in our DB; doing it once
  // at write time means every downstream reader (tokenizer, search,
  // diff) compares apples to apples. Internal CR / CRLF are flattened
  // to LF so the chunker's paragraph regex doesn't need to special-
  // case line-ending styles.
  return body.normalize('NFC').replace(/\r\n?/g, '\n');
}

function normalizeTitle(title: string): string {
  // Collapse internal whitespace so "Chapter   1" doesn't silently
  // become a different title from "Chapter 1" depending on copy-paste.
  return title.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function validateInput(
  input: CreatePastedTextInput,
  byteCap: number,
): { language: LanguageCode; title: string; body: string } {
  if (!isSupportedLanguage(input.language)) {
    throw new TextValidationError(
      `Unsupported language '${input.language}' (expected one of: ${SUPPORTED_LANGUAGE_CODES.join(', ')})`,
    );
  }
  const title = normalizeTitle(input.title ?? '');
  if (title.length < MIN_TITLE_LEN) {
    throw new TextValidationError('title is required');
  }
  if (title.length > MAX_TITLE_LEN) {
    throw new TextValidationError(`title exceeds ${MAX_TITLE_LEN} characters`);
  }
  const body = normalizeBody(input.body ?? '');
  if (body.trim().length === 0) {
    throw new TextValidationError('body cannot be empty');
  }
  // UTF-8 byte length, not char length — the cap is about bytes
  // flowing over the wire and into a Postgres TEXT column, not
  // codepoints.
  const bodyBytes = new TextEncoder().encode(body).byteLength;
  if (bodyBytes > byteCap) {
    throw new TextValidationError(
      `body exceeds ${byteCap.toLocaleString()} bytes`,
    );
  }
  return { language: input.language as LanguageCode, title, body };
}

/**
 * Internal helper shared by every creator. Inserts the `texts` row +
 * one `text_chapters` row per draft and returns them all. Splitting
 * the body into chapter drafts is the caller's responsibility — paste
 * and `.txt` go through the same `splitIntoChapters`; EPUB
 * will pass already-structured chapters straight in.
 */
export async function insertTextWithChapters(
  owner: Pick<User, 'id'>,
  args: {
    collectionId?: string;
    mediaType?: MediaType;
    author?: Author;
    sourceType: SourceType;
    language: LanguageCode;
    title: string;
    chapters: Array<{
      idx: number;
      title: string | null;
      body: string;
      tokenCount: number;
    }>;
    now: Date;
  },
  catalog?: { tx: Pick<typeof db, 'insert'>; media: Media & { authorNameId?: string | null }; target: 'official' | 'personal' },
): Promise<CreatedText> {
  async function insertRows(conn: Pick<typeof db, 'insert'>, authorNameId?: string | null): Promise<CreatedText> {
    const official = catalog?.target === 'official';
    const [text] = await conn
      .insert(schema.texts)
      .values({
        ownerId: official ? null : owner.id,
        language: args.language,
        title: args.title,
        sourceType: args.sourceType,
        status: 'pending',
        visibility: official ? 'official' : 'private',
        staffOnly: official,
        ...(catalog?.media ?? { mediaType: args.mediaType, authorNameId }),
        createdAt: args.now,
        updatedAt: args.now,
      })
      .returning();
    if (!text) throw new Error('Failed to insert text row');

    const chapterRows = await conn
      .insert(schema.textChapters)
      .values(
        args.chapters.map((c) => ({
          textId: text.id,
          idx: c.idx,
          title: c.title,
          body: c.body,
          tokenCount: c.tokenCount,
          createdAt: args.now,
        })),
      )
      .returning();
    if (chapterRows.length === 0) throw new Error('Failed to insert chapter rows');

    // Database drivers can return inserted chapters out of order.
    chapterRows.sort((a, b) => a.idx - b.idx);

    return { text, chapter: chapterRows[0]!, chapters: chapterRows };
  }

  // The catalog importer queues the entire batch once its transaction commits.
  if (catalog) return insertRows(catalog.tx);

  const result = await db.transaction(async (tx) => {
    const destination = args.collectionId
      ? await prepareCollectionAppend(tx, args.collectionId, owner.id, args.language)
      : null;
    const authorNameId = await resolveAuthor(tx, args.language, args.mediaType, args.author);
    const created = await insertRows(tx, authorNameId);
    if (destination) {
      await tx.insert(schema.collectionItems).values({
        collectionId: destination.collection.id,
        textId: created.text.id,
        position: destination.position,
      });
    }
    const { flush } = await enqueueNlpJob({
      textId: created.text.id,
      chapterIds: created.chapters.map((c) => c.id),
      now: args.now,
      tx,
    });
    return { created, flush };
  });

  // The worker reads through another connection and needs committed rows.
  await result.flush?.();
  return result.created;
}

/**
 * Create a pasted text. The body is run through the chapter chunker
 * just like a `.txt` upload would be — short bodies stay one chapter,
 * longer ones (or ones with explicit `\f` / `---` delimiters) split
 * automatically.
 */
export async function createPastedText(
  owner: Pick<User, 'id'>,
  input: CreatePastedTextInput,
  now: Date = new Date(),
): Promise<CreatedText> {
  const { language, title, body } = validateInput(input, MAX_PASTE_BYTES);
  const drafts = splitIntoChapters(body);
  return insertTextWithChapters(owner, {
    sourceType: 'paste',
    collectionId: input.collectionId,
    mediaType: input.mediaType,
    author: input.author,
    language,
    title,
    chapters: drafts,
    now,
  });
}

/**
 * Create a text from a `.txt` upload. The body is treated as
 * plain UTF-8 and run through the chunker — explicit `\f` / `---`
 * delimiters from the original file are honored, otherwise the
 * paragraph-boundary auto-splitter fires above the threshold.
 */
export async function createTxtText(
  owner: Pick<User, 'id'>,
  input: CreateTxtTextInput,
  now: Date = new Date(),
): Promise<CreatedText> {
  const { language, title, body } = validateInput(input, MAX_TXT_BYTES);
  const drafts = splitIntoChapters(body);
  return insertTextWithChapters(owner, {
    sourceType: 'txt',
    collectionId: input.collectionId,
    mediaType: input.mediaType,
    author: input.author,
    language,
    title,
    chapters: drafts,
    now,
  });
}

/** Hard cap on the number of pages in one PDF upload. A page is one
 *  `text_chapters` row + one image; 2000 covers any realistic book while
 *  bounding the up-front row insert and the per-page upload loop. */
export const MAX_PDF_PAGES = 2000;

export type CreatePdfTextInput = UploadMetadata & {
  /** Number of pages — the browser reads this from the PDF (pdf.js) and
   *  uploads page images one by one afterward. */
  pageCount: number;
};

/**
 * Create the shell of a PDF text: a `texts` row (sourceType 'pdf') plus
 * one empty `text_chapters` row per page. Unlike the paste/txt/epub
 * paths this does NOT enqueue an NLP job — PDF pages are rasterized in
 * the browser and processed one at a time by the per-page ingest
 * endpoint (`processPdfPage`), which fills each chapter's body + image
 * and flips the text to `ready` when the last page lands. We still
 * insert an `nlp_jobs` row (status pending) so the status helpers have a
 * job to update and the admin/monitoring views see the run.
 */
export async function createPdfText(
  owner: Pick<User, 'id'>,
  input: CreatePdfTextInput,
  now: Date = new Date(),
): Promise<CreatedText> {
  if (!isSupportedLanguage(input.language)) {
    throw new TextValidationError(
      `Unsupported language '${input.language}' (expected one of: ${SUPPORTED_LANGUAGE_CODES.join(', ')})`,
    );
  }
  const language = input.language as LanguageCode;
  const title = normalizeTitle(input.title ?? '');
  if (title.length < MIN_TITLE_LEN) {
    throw new TextValidationError('title is required');
  }
  if (title.length > MAX_TITLE_LEN) {
    throw new TextValidationError(`title exceeds ${MAX_TITLE_LEN} characters`);
  }
  const pageCount = input.pageCount;
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new TextValidationError('pageCount must be a positive integer');
  }
  if (pageCount > MAX_PDF_PAGES) {
    throw new TextValidationError(`PDF exceeds ${MAX_PDF_PAGES} pages`);
  }

  return db.transaction(async (tx) => {
    const [text] = await tx
      .insert(schema.texts)
      .values({
        ownerId: owner.id,
        language,
        title,
        mediaType: input.mediaType,
        authorNameId: await resolveAuthor(tx, language, input.mediaType, input.author),
        sourceType: 'pdf',
        status: 'pending',
        visibility: 'private',
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!text) throw new Error('Failed to insert text row');

    const chapterRows = (await tx
      .insert(schema.textChapters)
      .values(
        Array.from({ length: pageCount }, (_unused, i) => ({
          textId: (text as Text).id,
          idx: i,
          title: null,
          // Body + image fill in as each page is OCR'd; placeholder for now.
          body: '',
          tokenCount: 0,
          createdAt: now,
        })),
      )
      .returning()) as TextChapter[];
    if (chapterRows.length === 0) throw new Error('Failed to insert chapter rows');
    chapterRows.sort((a, b) => a.idx - b.idx);

    // Audit-trail job row, inserted directly (NOT via enqueueNlpJob, which
    // would dispatch the in-process text worker against empty page bodies).
    await tx
      .insert(schema.nlpJobs)
      .values({ textId: (text as Text).id, status: 'pending', createdAt: now });

    return {
      text: text as Text,
      chapter: chapterRows[0]!,
      chapters: chapterRows,
    };
  });
}

export type CreateChapterBookFromEpubInput = UploadMetadata & {
  collectionId?: string;
  /** Raw EPUB archive bytes. */
  epubBytes: ArrayBuffer | Uint8Array;
};

export type CreateChapterBookFromZipInput = UploadMetadata & {
  collectionId?: string;
  /** Raw ZIP archive bytes. */
  zipBytes: ArrayBuffer | Uint8Array;
};

// Only standalone, single-chapter imports go directly to the reader.
export type ChapterBookResult =
  | { kind: 'text'; text: Text; chapter: TextChapter; chapters: TextChapter[] }
  | {
      kind: 'collection';
      collection: Collection;
      texts: Text[];
    };

/**
 * A `ChapterDraft` extended with the parent-section heading from
 * the source nav doc. Carried through `buildChapterDrafts` into
 * `createChapterBookCollection`, which writes it to the
 * `collection_items.section_title` column for grouped rendering on
 * the collection detail page.
 */
export type ChapterDraftWithSection = ChapterDraft & {
  images?: EpubImage[];
  section: string | null;
};

/**
 * Run each parsed chapter through the auto-splitter and produce
 * contiguous `ChapterDraft`s. A short chapter passes through as one
 * draft; an enormous chapter (>50k tokens — basically never in
 * real publishing) gets split at paragraph boundaries with the title
 * suffixed `"(cont. N)"` so the order remains obvious in the reader.
 *
 * Shared by the EPUB and ZIP paths; the only thing that differs
 * between them is where the per-chapter title/body pairs come from.
 * The optional `section` per input chapter — only set by the EPUB
 * path when the nav doc nests this chapter under a parent heading —
 * propagates onto every sub-chunk so a "(cont. 1)" split inherits
 * its parent's part membership.
 */
function buildChapterDrafts(
  chapters: Array<{ title: string | null; body: string; section?: string | null; images?: EpubImage[] }>,
): ChapterDraftWithSection[] {
  const drafts: ChapterDraftWithSection[] = [];
  let nextIdx = 0;
  for (const c of chapters) {
    const body = c.body.normalize('NFC').replace(/\r\n?/g, '\n');
    const subChapters = splitIntoChapters(body);
    const section = c.section ?? null;
    for (let i = 0; i < subChapters.length; i += 1) {
      const sub = subChapters[i]!;
      // First sub-chapter inherits the source's title; further sub-
      // splits get a derived "(cont. N)" suffix or fall back to the
      // chunker's title.
      let derivedTitle: string | null;
      if (i === 0) derivedTitle = c.title;
      else if (c.title) derivedTitle = `${c.title} (cont. ${i})`;
      else derivedTitle = sub.title;
      drafts.push({
        idx: nextIdx,
        title: derivedTitle,
        ...(c.images?.length ? { images: c.images } : {}),
        body: sub.body,
        tokenCount: sub.tokenCount,
        section,
      });
      nextIdx += 1;
    }
  }
  return drafts;
}

/**
 * Convert a single-chapter `ChapterDraft` into a plain pasted text.
 * Used by the EPUB/ZIP fallback when only one chapter came out of
 * the file — there's no point spinning up a 1-item collection just
 * to wrap a single text.
 *
 * The chapter title is prepended to the body so its words are
 * tokenized + lookupable — same contract as multi-chapter
 * chapter-book chapters created via `createChapterBookCollection`.
 * Without this, single-file ZIP / one-spine EPUB titles render as
 * reader chrome only and aren't clickable. `prependTitleToBody` is
 * idempotent, so EPUBs whose `htmlToText` output already starts
 * with the title don't get a duplicated heading.
 */
async function createSingleChapterFallback(
  owner: Pick<User, 'id'>,
  args: {
    mediaType?: MediaType;
    author?: Author;
    sourceType: 'epub' | 'zip';
    language: LanguageCode;
    title: string;
    draft: ChapterDraft;
    now: Date;
  },
): Promise<CreatedText> {
  // Prepend the chapter's own title when present, falling back to
  // the text title (book / file name) — that's what the reader
  // renders in the `<header>` chrome, and matching it lets the
  // `titleInBody` detector suppress the duplicate display.
  const titleForPrefix = args.draft.title?.trim() || args.title;
  const { body, tokenCount } = prependTitleToBody(
    titleForPrefix,
    args.draft.body,
  );
  return insertTextWithChapters(owner, {
    sourceType: args.sourceType,
    mediaType: args.mediaType,
    author: args.author,
    language: args.language,
    title: args.title,
    chapters: [{ ...args.draft, body, tokenCount }],
    now: args.now,
  });
}

// The upload form and the library editor share language checks and chapter order.
export async function prepareEpub(input: CreateChapterBookFromEpubInput) {
  if (!isSupportedLanguage(input.language)) {
    throw new TextValidationError(
      `Unsupported language '${input.language}' (expected one of: ${SUPPORTED_LANGUAGE_CODES.join(', ')})`,
    );
  }
  const language = input.language as LanguageCode;
  const title = normalizeTitle(input.title ?? '');
  if (title.length < MIN_TITLE_LEN) {
    throw new TextValidationError('title is required');
  }
  if (title.length > MAX_TITLE_LEN) {
    throw new TextValidationError(`title exceeds ${MAX_TITLE_LEN} characters`);
  }
  const byteLength = input.epubBytes.byteLength;
  if (byteLength > MAX_EPUB_BYTES) {
    throw new TextValidationError(
      `EPUB exceeds ${MAX_EPUB_BYTES.toLocaleString()} bytes`,
    );
  }
  if (byteLength === 0) {
    throw new TextValidationError('EPUB file is empty');
  }

  const parsed = await parseEpub(input.epubBytes);

  // Language verification (T-EPUB language gate). Only fires when the
  // EPUB actually declares its language — most authoring tools do, but
  // we don't penalize files that don't.
  //
  // When the declared language is itself one we support but differs from
  // the user's pick, that's almost always a forgotten dropdown change
  // (more likely now the dropdown defaults to the library's language), so
  // we surface it. But an *unsupported* declared tag tells us nothing
  // useful: EPUB <dc:language> is frequently wrong for minority languages
  // (a Basque book published in Spain is routinely tagged `es`, a Yiddish
  // book tagged `he`). In that case we trust the user's explicit
  // selection rather than blocking a legitimate upload.
  if (
    parsed.language !== null &&
    parsed.language !== language &&
    isSupportedLanguage(parsed.language)
  ) {
    throw new EpubLanguageMismatchError(parsed.language as LanguageCode, input.language);
  }

  const drafts = buildChapterDrafts(parsed.chapters);
  if (drafts.length === 0) {
    throw new TextValidationError('EPUB has no readable chapters');
  }

  return { title, language, drafts };
}

/**
 * Create a chapter-book collection from an EPUB.
 *
 * Each imported section becomes its own `texts` row (so each gets its
 * own status, NLP job, progress %, audio binding) inside a
 * `collections` row of kind `chapter_book`. If the EPUB declares
 * `<dc:language>` and it disagrees with the user's selection, the
 * upload is rejected so we don't tokenize a Marathi book under the
 * Hindi pipeline.
 *
 * Without a destination, a single chapter opens directly in the reader.
 */
export async function createChapterBookFromEpub(
  owner: Pick<User, 'id'>,
  input: CreateChapterBookFromEpubInput,
  now: Date = new Date(),
): Promise<ChapterBookResult> {
  const { title, language, drafts } = await prepareEpub(input);
  if (drafts.length === 1 && !input.collectionId) {
    const draft = drafts[0]!;
    if (draft.images?.length) {
      const images = draft.images;
      return chapterBookTransaction(async (tx, writePages) => {
        const [text] = await tx.insert(schema.texts).values({
          authorNameId: await resolveAuthor(tx, language, input.mediaType, input.author),
          ownerId: owner.id, language, title, mediaType: input.mediaType, sourceType: 'epub', status: 'ready',
          visibility: 'private', createdAt: now, updatedAt: now,
        }).returning();
        if (!text) throw new Error('Failed to insert illustrated text');
        const chapters = await writePages(text.id, images, draft.title ?? title, now);
        chapters.sort((a, b) => a.idx - b.idx);
        return { kind: 'text', text, chapter: chapters[0]!, chapters };
      });
    }
    const single = await createSingleChapterFallback(owner, {
      mediaType: input.mediaType,
      author: input.author,
      sourceType: 'epub',
      language,
      title,
      draft: drafts[0]!,
      now,
    });
    return {
      kind: 'text',
      text: single.text,
      chapter: single.chapter,
      chapters: single.chapters,
    };
  }

  const created = await createChapterBookCollection({
    collectionId: input.collectionId,
    mediaType: input.mediaType,
    author: input.author,
    ownerId: owner.id,
    language,
    title,
    sourceType: 'epub',
    chapters: drafts,
    now,
  });
  return {
    kind: 'collection',
    collection: created.collection,
    texts: created.texts,
  };
}

/**
 * Create a chapter-book collection from a ZIP of `.txt` files.
 *
 * Layout convention is "flat top-level `.txt` files, lexicographic
 * order" — see `parseChapterZip` for the spec. Filename minus the
 * `.txt` extension is the chapter title. Unlike EPUB there's no
 * declared language tag; we trust the user's dropdown selection.
 *
 * Without a destination, a single chapter opens directly in the reader.
 */
export async function createChapterBookFromZip(
  owner: Pick<User, 'id'>,
  input: CreateChapterBookFromZipInput,
  now: Date = new Date(),
): Promise<ChapterBookResult> {
  if (!isSupportedLanguage(input.language)) {
    throw new TextValidationError(
      `Unsupported language '${input.language}' (expected one of: ${SUPPORTED_LANGUAGE_CODES.join(', ')})`,
    );
  }
  const language = input.language as LanguageCode;
  const title = normalizeTitle(input.title ?? '');
  if (title.length < MIN_TITLE_LEN) {
    throw new TextValidationError('title is required');
  }
  if (title.length > MAX_TITLE_LEN) {
    throw new TextValidationError(`title exceeds ${MAX_TITLE_LEN} characters`);
  }
  const byteLength = input.zipBytes.byteLength;
  if (byteLength > MAX_ZIP_BYTES) {
    throw new TextValidationError(
      `ZIP exceeds ${MAX_ZIP_BYTES.toLocaleString()} bytes`,
    );
  }
  if (byteLength === 0) {
    throw new TextValidationError('ZIP file is empty');
  }

  const parsed = await parseChapterZip(input.zipBytes);
  const drafts = buildChapterDrafts(parsed);
  if (drafts.length === 0) {
    throw new TextValidationError('ZIP has no readable chapters');
  }

  if (drafts.length === 1 && !input.collectionId) {
    const single = await createSingleChapterFallback(owner, {
      mediaType: input.mediaType,
      author: input.author,
      sourceType: 'zip',
      language,
      title,
      draft: drafts[0]!,
      now,
    });
    return {
      kind: 'text',
      text: single.text,
      chapter: single.chapter,
      chapters: single.chapters,
    };
  }

  const created = await createChapterBookCollection({
    collectionId: input.collectionId,
    mediaType: input.mediaType,
    author: input.author,
    ownerId: owner.id,
    language,
    title,
    sourceType: 'zip',
    chapters: drafts,
    now,
  });
  return {
    kind: 'collection',
    collection: created.collection,
    texts: created.texts,
  };
}

/**
 * Read a text + its chapters, gated by the central `canReadText`
 * helper. Returns `null` if the text doesn't exist OR the
 * viewer isn't allowed to read it (deny-by-default). Endpoints map
 * `null` to 404 so we don't leak existence to non-readers.
 *
 * This replaces the old owner-only `getOwnedText`. Public endpoints
 * (e.g. anonymous reads of an official text) pass `viewer = null`.
 */
export async function getReadableText(
  viewer: { id: string } | null,
  textId: string,
): Promise<{ text: Text; chapters: TextChapter[] } | null> {
  const { canReadText } = await import('../auth/can-read.js');
  const [text] = await db
    .select()
    .from(schema.texts)
    .where(eq(schema.texts.id, textId))
    .limit(1);
  if (!text) return null;
  const ok = await canReadText(viewer, text as Text);
  if (!ok) return null;
  const chapters = (await db
    .select()
    .from(schema.textChapters)
    .where(eq(schema.textChapters.textId, (text as Text).id))
    .orderBy(schema.textChapters.idx)) as TextChapter[];
  return { text: text as Text, chapters };
}

/** @deprecated Use getReadableText, which also checks access to shared texts. */
export const getOwnedText = getReadableText;

// A personal deletion must never remove a published original, even if
// someone published it while the confirmation dialog was open.
export async function deleteText(
  textId: string,
  actor: Pick<User, 'id' | 'role'>,
): Promise<void> {
  const [deleted] = await db.delete(schema.texts)
    .where(and(
      eq(schema.texts.id, textId),
      ne(schema.texts.visibility, 'official'),
      actor.role === 'admin' ? undefined : eq(schema.texts.ownerId, actor.id),
    ))
    .returning({ id: schema.texts.id });
  if (!deleted) throw new TextValidationError('Text not found', 404);
}

/**
 * Rename a text. Owner-or-admin only; a non-owner non-admin gets the same
 * `TextValidationError(404)` as a missing text so existence never leaks. The
 * title is trimmed and bounded like the upload paths (required, ≤ MAX_TITLE_LEN).
 */
export async function updateText(
  textId: string,
  actor: Pick<User, 'id' | 'role'>,
  patch: { title?: string },
): Promise<Text> {
  const [row] = await db.select({ ownerId: schema.texts.ownerId, visibility: schema.texts.visibility })
    .from(schema.texts).where(eq(schema.texts.id, textId)).limit(1);
  const canRenameOfficial = actor.role === 'admin' || actor.role === 'staff';
  if (!row || (actor.role !== 'admin' && row.ownerId !== actor.id) ||
      (row.visibility === 'official' && !canRenameOfficial)) {
    throw new TextValidationError('Text not found', 404);
  }

  const updates: { updatedAt: Date; title?: string } = { updatedAt: new Date() };
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new TextValidationError('title is required');
    if (title.length > MAX_TITLE_LEN) {
      throw new TextValidationError(`title exceeds ${MAX_TITLE_LEN} characters`);
    }
    updates.title = title;
  }

  const [updated] = (await db
    .update(schema.texts)
    .set(updates)
    .where(and(eq(schema.texts.id, textId),
      actor.role === 'admin' ? undefined : eq(schema.texts.ownerId, actor.id),
      canRenameOfficial ? undefined : ne(schema.texts.visibility, 'official')))
    .returning()) as Text[];
  if (!updated) throw new TextValidationError('Text not found', 404);
  return updated;
}
