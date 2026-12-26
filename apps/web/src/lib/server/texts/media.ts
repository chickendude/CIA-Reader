import { error } from '@sveltejs/kit';
import { isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { maxRomanizedTitle } from '../../library/romanize-title.js';
import { romanizeTitles } from '../collection-titles.js';
import { authorSchema, resolveAuthor } from './authors.js';
import { isPrint, maxBatch, maxBatchBytes, mediaTypes, supportsSeasons, type CatalogChoice } from '../../library/media.js';
import { db, schema } from '../db/index.js';
import type { User } from '../db/schema.js';
import { NOT_A_CHAPTER_BOOK_MEMBER, catalogTitles, type CatalogScope } from './official-catalog.js';
import { insertChapterBook } from '../collections.js';
import { chapterBookTransaction } from './epub-images.js';
import { queueReprocessTexts } from './bulk-reprocess.js';
import { splitIntoChapters } from './chunking.js';
import {
  insertTextWithChapters,
  prepareEpub,
  EpubParseError,
  type ChapterDraftWithSection,
  validateInput,
  MAX_PASTE_BYTES,
  MAX_TXT_BYTES,
  TextValidationError,
} from './upload.js';

const alternateTitle = (max: number) => z.string().trim().max(max).refine((s) => !s.includes('\0')).optional();
const row = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('catalog'), id: z.string().uuid(), collection: z.boolean(),
    title: z.string().trim().min(1).max(200).optional(),
    englishTitle: alternateTitle(200), romanizedTitle: alternateTitle(maxRomanizedTitle),
  }),
  z.object({ kind: z.literal('pdf'), id: z.string().uuid(), title: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal('file'), title: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal('paste'), title: z.string().trim().min(1).max(200) }),
]);

const batch = z.object({
  language: z.string().refine(isSupportedLanguage),
  mediaType: z.enum(mediaTypes),
  author: authorSchema.nullish(),
  seriesTitle: z.string().trim().min(1).max(200).nullable(),
  season: z.number().int().positive().max(2147483647).nullable().default(null),
  positions: z.array(z.number().int().positive().max(2147483647)).max(maxBatch).optional(),
  start: z
    .number()
    .int()
    .min(1)
    .max(2147483647 - maxBatch),
  items: z.array(row).min(1).max(maxBatch),
});

export function requireCatalogAdmin(actor: Pick<User, 'role'>) {
  if (actor.role !== 'admin') error(403, 'Only admins can organize the official catalog.');
}

type Actor = Pick<User, 'id' | 'role'>;
type Target = 'personal' | 'official';

function catalogScope(actor: Actor, target: Target): CatalogScope {
  if (target === 'personal') return { ownerId: actor.id };
  requireCatalogAdmin(actor);
  return 'official';
}

function choices(language: LanguageCode, scope: CatalogScope) {
  return sql`SELECT id, title, "chapterCount" IS NOT NULL AS collection,
    "mediaType", "seriesTitle", "seriesPosition", season
    FROM (${catalogTitles(scope, language)}) titles
    ${scope !== 'official' ? sql`WHERE visibility <> 'official'` : sql``} ORDER BY title, id`;
}

export async function catalogChoices(actor: Actor, language: LanguageCode, target: Target = 'official') {
  const scope = catalogScope(actor, target);
  return [...(await db.execute<CatalogChoice>(choices(language, scope)))];
}

// A cue can start with an identifier. Keep dialogue and drop timings, cue
// settings, speaker markup and WebVTT headers or style blocks.
export function transcript(name: string, source: string) {
  const text = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (/\.txt$/i.test(name)) return text;
  if (!/\.(srt|vtt)$/i.test(name)) error(400, `Unsupported file: ${name}`);
  const timing = /^(?:\d+:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(?:\d+:)?\d{2}:\d{2}[.,]\d{3}/;
  const cues = [];
  for (const block of text.split(/\n[ \t]*\n+/)) {
    const lines = block.trim().split('\n');
    if (/^(NOTE|WEBVTT|STYLE|REGION)(\s|$)/.test(lines[0] ?? '')) continue;
    const index = lines.findIndex((line) => timing.test(line.trim()));
    if (index < 0 || index > 1) error(400, `Invalid subtitle cue in ${name}`);
    const body = lines
      .slice(index + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&nbsp;', ' ')
      .replaceAll('&amp;', '&')
      .trim();
    if (body) cues.push(body);
  }
  return cues.join('\n');
}

async function readFile(file: FormDataEntryValue | null) {
  if (!file || typeof file === 'string') error(400, 'Missing file.');
  if (file.size > MAX_TXT_BYTES) error(400, `${file.name} exceeds 10 MB.`);
  let body: string;
  try {
    body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    error(400, `Save ${file.name} as UTF-8 and retry.`);
  }
  return transcript(file.name, body);
}

export async function saveCatalogMedia(actor: Actor, form: FormData, target: Target = 'official') {
  const scope = catalogScope(actor, target);
  let payload: unknown;
  try {
    payload = JSON.parse(String(form.get('batch')));
  } catch {
    error(400, 'Invalid import.');
  }
  const parsed = batch.safeParse(payload);
  if (!parsed.success) error(400, 'Check the language, media type, titles and series order.');
  const { items, language, mediaType, start, season } = parsed.data;
  if (season !== null && (!parsed.data.seriesTitle || !supportsSeasons(mediaType)))
    error(400, 'Seasons require a TV show or cartoon series.');
  const positions = parsed.data.positions ?? items.map((_, i) => start + i);
  if (parsed.data.positions && (!parsed.data.seriesTitle || !supportsSeasons(mediaType) ||
      items.some(item => item.kind !== 'file' && item.kind !== 'pdf')))
    error(400, 'Episode numbers require a TV show or cartoon file import.');
  if (positions.length !== items.length || new Set(positions).size !== items.length)
    error(400, 'Choose a distinct episode number for each file.');
  if (parsed.data.seriesTitle?.includes('\0')) error(400, 'Invalid series name.');
  const seriesTitle = parsed.data.seriesTitle?.normalize().replace(/\s+/gu, ' ') ?? null;
  if (items.filter((item) => item.kind === 'paste').length > 1)
    error(400, 'Paste one text at a time.');
  const seen = new Set<string>();
  const prepared: Array<
    | Extract<z.infer<typeof row>, { kind: 'catalog' | 'pdf' }>
    | { kind: 'epub'; title: string; chapters: ChapterDraftWithSection[] }
    | {
        kind: 'paste' | 'file';
        title: string;
        chapters: ReturnType<typeof splitIntoChapters>;
      }
  > = [];
  let bytes = 0;
  // Validate every title before creating any rows or dispatching work.
  for (const [index, item] of items.entries()) {
    if ('title' in item && item.title?.includes('\0')) error(400, 'Invalid title.');
    if (item.kind === 'catalog' || item.kind === 'pdf') {
      if (seen.has(item.id)) error(400, 'A title can only be selected once.');
      seen.add(item.id);
      prepared.push(item);
      continue;
    }
    const source = item.kind === 'file' ? form.get('file' + index) : null;
    const paste = item.kind === 'paste' ? String(form.get('body') ?? '') : '';
    bytes += source && typeof source !== 'string' ? source.size : Buffer.byteLength(paste);
    if (bytes > maxBatchBytes) error(400, 'The batch exceeds 50 MB.');
    try {
      if (source && typeof source !== 'string' && /\.epub$/i.test(source.name)) {
        const { title, drafts } = await prepareEpub({
          language, title: item.title, epubBytes: await source.arrayBuffer(),
        });
        prepared.push({ kind: 'epub', title, chapters: drafts });
        continue;
      }
      const body = item.kind === 'file' ? await readFile(source) : paste;
      if (body.includes('\0')) error(400, 'Invalid text encoding.');
      const text = validateInput(
        { language, title: item.title, body },
        item.kind === 'paste' ? MAX_PASTE_BYTES : MAX_TXT_BYTES,
      );
      prepared.push({ kind: item.kind, title: text.title, chapters: splitIntoChapters(text.body) });
    } catch (e) {
      if (e instanceof TextValidationError || e instanceof EpubParseError) error(400, `${item.title}: ${e.message}`);
      throw e;
    }
  }

  const readings = await romanizeTitles(language, prepared.flatMap(item => {
    if (item.kind === 'epub') return [item.title];
    if (item.kind === 'catalog' && item.collection && item.title && !item.romanizedTitle) return [item.title];
    return [];
  }));
  const uploads: Parameters<typeof queueReprocessTexts>[0] = [];
  const now = new Date();
  await chapterBookTransaction(async (tx, writePages) => {
    // Lock a single library and language while assigning series positions.
    const lockKey = scope === 'official' ? language : scope.ownerId + '/' + language;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(78413, hashtext(${lockKey}))`);
    if (seriesTitle) {
      const occupied = await tx.execute<{ id: string; position: number }>(sql`
        SELECT id, "seriesPosition" AS position FROM (${catalogTitles(scope, language)}) titles
        WHERE "mediaType" = ${mediaType} AND lower("seriesTitle") = lower(${seriesTitle})
          AND season IS NOT DISTINCT FROM ${season}
          AND "seriesPosition" = ANY(${sql.param(positions)}::int[])`);
      const conflict = occupied.find((item) => !seen.has(item.id));
      if (conflict)
        error(
          409,
          parsed.data.positions ? `Episode ${conflict.position} is already in this series.`
            : `Position ${conflict.position} is already in use. Choose another starting number.`,
        );
    }
    // Grouping existing books must preserve their individual authors.
    const authorNameId = isPrint(mediaType) && parsed.data.author === undefined
      ? undefined : await resolveAuthor(tx, language, mediaType, parsed.data.author);
    for (const [index, item] of prepared.entries()) {
      const media = { mediaType, authorNameId, seriesTitle, season, seriesPosition: seriesTitle ? positions[index]! : null };
      if (item.kind === 'epub') {
        const book = await insertChapterBook(tx, writePages, {
          ownerId: actor.id, language, mediaType, title: item.title,
          sourceType: 'epub', chapters: item.chapters, now, romanizedTitle: readings.get(item.title),
        }, { catalog: { ...media, official: target === 'official' } }).catch((e) => {
          // Illustrated pages are checked when their image data is written.
          if (e instanceof EpubParseError) error(400, `${item.title}: ${e.message}`);
          throw e;
        });
        for (const text of book.texts) {
          if (text.status === 'pending') uploads.push({ id: text.id, sourceType: text.sourceType });
        }
      } else if (item.kind === 'pdf') {
        // Pages stream to a private PDF first. Only its owner can attach the completed file.
        const t = schema.texts;
        const [saved] = await tx.update(t).set({
          ...media, title: item.title, updatedAt: now,
          ...(target === 'official' && { ownerId: null, visibility: 'official' as const, staffOnly: true }),
        }).where(and(
          eq(t.id, item.id), eq(t.ownerId, actor.id), eq(t.language, language),
          eq(t.sourceType, 'pdf'), eq(t.visibility, 'private'), eq(t.status, 'ready'),
          NOT_A_CHAPTER_BOOK_MEMBER,
        )).returning({ id: t.id });
        if (!saved) error(409, 'PDF is unavailable or still processing.');
      } else if (item.kind === 'catalog') {
        const table = item.collection ? schema.collections : schema.texts;
        const rows = await tx
          .update(table)
          .set({
            ...media,
            ...(item.title !== undefined && { title: item.title }),
            ...(item.collection && item.englishTitle !== undefined && { englishTitle: item.englishTitle || null }),
            ...(item.collection && (item.title || item.romanizedTitle !== undefined) && {
              romanizedTitle: item.romanizedTitle || (item.title && readings.get(item.title)) || null,
            }),
            updatedAt: now,
          })
          .where(
            and(
              eq(table.id, item.id),
              eq(table.language, language),
              scope === 'official'
                ? eq(table.visibility, 'official')
                : and(eq(table.ownerId, scope.ownerId), sql`${table.visibility} <> 'official'`),
              item.collection
                ? eq(schema.collections.kind, 'chapter_book')
                : NOT_A_CHAPTER_BOOK_MEMBER,
            ),
          )
          .returning({ id: table.id });
        if (!rows.length) error(409, 'A title is no longer in this catalog. Refresh and retry.');
      } else {
        const { text } = await insertTextWithChapters(
          actor,
          {
            language,
            title: item.title,
            chapters: item.chapters,
            now,
            sourceType: item.kind === 'paste' ? 'paste' : 'txt',
          },
          { tx, media, target },
        );
        uploads.push({ id: text.id, sourceType: text.sourceType });
      }
    }
    if (uploads.length) {
      await tx.insert(schema.nlpJobs).values(
        uploads.map(({ id }) => ({
          textId: id,
          status: 'pending' as const,
          createdAt: now,
        })),
      );
    }
  });
  // The existing bulk queue limits concurrent NLP work and reads committed chapters.
  if (uploads.length) queueReprocessTexts(uploads);
  return { count: items.length, mediaType, seriesTitle, season, language };
}
