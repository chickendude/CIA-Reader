import { error } from '@sveltejs/kit';
import { isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { maxBatch, maxBatchBytes, mediaTypes, type CatalogChoice } from '../../library/media.js';
import { db, schema } from '../db/index.js';
import type { User } from '../db/schema.js';
import { NOT_A_CHAPTER_BOOK_MEMBER, officialCatalog } from './official-catalog.js';
import { queueReprocessTexts } from './bulk-reprocess.js';
import { splitIntoChapters } from './chunking.js';
import {
  insertTextWithChapters,
  validateInput,
  MAX_PASTE_BYTES,
  MAX_TXT_BYTES,
  TextValidationError,
} from './upload.js';

const row = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('catalog'), id: z.string().uuid(), collection: z.boolean() }),
  z.object({ kind: z.literal('file'), title: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal('paste'), title: z.string().trim().min(1).max(200) }),
]);

const batch = z.object({
  language: z.string().refine(isSupportedLanguage),
  mediaType: z.enum(mediaTypes),
  seriesTitle: z.string().trim().min(1).max(200).nullable(),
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

function choices(language: LanguageCode) {
  return sql`SELECT id, title, "chapterCount" IS NOT NULL AS collection,
    "mediaType", "seriesTitle", "seriesPosition"
    FROM (${officialCatalog(language)}) titles ORDER BY title, id`;
}

export async function catalogChoices(actor: Pick<User, 'role'>, language: LanguageCode) {
  requireCatalogAdmin(actor);
  return [...(await db.execute<CatalogChoice>(choices(language)))];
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
  if (!file || typeof file === 'string') error(400, 'Missing transcript file.');
  if (file.size > MAX_TXT_BYTES) error(400, `${file.name} exceeds 10 MB.`);
  let body: string;
  try {
    body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    error(400, `Save ${file.name} as UTF-8 and retry.`);
  }
  return transcript(file.name, body);
}

export async function saveCatalogMedia(actor: Pick<User, 'id' | 'role'>, form: FormData) {
  requireCatalogAdmin(actor);
  let payload: unknown;
  try {
    payload = JSON.parse(String(form.get('batch')));
  } catch {
    error(400, 'Invalid import.');
  }
  const parsed = batch.safeParse(payload);
  if (!parsed.success) error(400, 'Check the language, media type, titles and series order.');
  const { items, language, mediaType, start } = parsed.data;
  if (parsed.data.seriesTitle?.includes('\0')) error(400, 'Invalid series name.');
  const seriesTitle = parsed.data.seriesTitle?.normalize().replace(/\s+/gu, ' ') ?? null;
  if (items.filter((item) => item.kind === 'paste').length > 1)
    error(400, 'Paste one text at a time.');
  const seen = new Set<string>();
  const prepared: Array<
    | Extract<z.infer<typeof row>, { kind: 'catalog' }>
    | {
        kind: 'paste' | 'file';
        title: string;
        chapters: ReturnType<typeof splitIntoChapters>;
      }
  > = [];
  let bytes = 0;
  // Validate every title before creating any rows or dispatching work.
  for (const [index, item] of items.entries()) {
    if (item.kind === 'catalog') {
      if (seen.has(item.id)) error(400, 'A title can only be selected once.');
      seen.add(item.id);
      prepared.push(item);
      continue;
    }
    const source = item.kind === 'file' ? form.get('file' + index) : null;
    const body = item.kind === 'file' ? await readFile(source) : String(form.get('body') ?? '');
    bytes += source && typeof source !== 'string' ? source.size : Buffer.byteLength(body);
    if (bytes > maxBatchBytes) error(400, 'The batch exceeds 50 MB.');
    if ((item.title + body).includes('\0')) error(400, 'Invalid text encoding.');
    try {
      const text = validateInput(
        { language, title: item.title, body },
        item.kind === 'paste' ? MAX_PASTE_BYTES : MAX_TXT_BYTES,
      );
      prepared.push({ kind: item.kind, title: text.title, chapters: splitIntoChapters(text.body) });
    } catch (e) {
      if (e instanceof TextValidationError) error(400, `${item.title}: ${e.message}`);
      throw e;
    }
  }

  const uploads: Parameters<typeof queueReprocessTexts>[0] = [];
  const now = new Date();
  await db.transaction(async (tx) => {
    // Serialize catalog edits per language. Two admins may append to the
    // same series from different pages at the same time.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(78413, hashtext(${language}))`);
    if (seriesTitle) {
      const occupied = await tx.execute<{ id: string; position: number }>(sql`
        SELECT id, "seriesPosition" AS position FROM (${officialCatalog(language)}) published
        WHERE "mediaType" = ${mediaType} AND lower("seriesTitle") = lower(${seriesTitle})
          AND "seriesPosition" BETWEEN ${start} AND ${start + items.length - 1}`);
      const conflict = occupied.find((item) => !seen.has(item.id));
      if (conflict)
        error(
          409,
          `Position ${conflict.position} is already in use. Choose another starting number.`,
        );
    }
    for (const [index, item] of prepared.entries()) {
      const media = { mediaType, seriesTitle, seriesPosition: seriesTitle ? start + index : null };
      if (item.kind === 'catalog') {
        const table = item.collection ? schema.collections : schema.texts;
        const rows = await tx
          .update(table)
          .set({ ...media, updatedAt: now })
          .where(
            and(
              eq(table.id, item.id),
              eq(table.language, language),
              eq(table.visibility, 'official'),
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
          { tx, media },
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
  return { count: items.length, mediaType, seriesTitle, language };
}
