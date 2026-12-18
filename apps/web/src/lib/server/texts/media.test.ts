// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import type { DB } from '../db/index';
import * as schema from '../db/schema';
import { mediaFilter } from '../../library/media';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('./bulk-reprocess.js', () => ({ queueReprocessTexts: enqueue }));

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('../db/index.js', async () => ({
  get db() {
    return state.db;
  },
  schema: await import('../db/schema.js'),
}));

import { catalogChoices, saveCatalogMedia, transcript } from './media';
import { listOfficialBooks, listPersonalCatalog, listPersonalLibrary, listSeries } from './library';

it('uses the media type and series together and trims a title search', () => {
  const url = new URL('https://example.com/official?media=movie&series=Orbit&q=+Return+');
  expect(mediaFilter(url)).toEqual({ mediaType: 'movie', series: 'Orbit', query: 'Return' });
  url.searchParams.set('media', 'invalid');
  expect(mediaFilter(url)).toEqual({ query: 'Return' });
});

it('reads subtitles without timestamps or cue metadata, preserving multiline dialogue', () => {
  expect(transcript('a.SRT', '1\r\n00:00:00,000 --> 00:00:01,000\r\n<i>Она</i>\r\nидёт.')).toBe(
    'Она идёт.',
  );
  expect(
    transcript(
      'b.vtt',
      'WEBVTT\n\nNOTE Test\nhello\n\nid\n00:01.000 --> 00:02.000 align:start\n<v Аня>Привет &amp; пока!\n\n00:03.500 --> 00:04.000\nДа.',
    ),
  ).toBe('Привет & пока!\nДа.');
  expect(transcript('c.txt', '1\r\n2')).toBe('1\n2');
  expect(() => transcript('bad.srt', 'invalid')).toThrow();
  expect(() => transcript('bad.mp3', 'invalid')).toThrow();
});

it('rejects catalog edits from non-admins before reading the batch', async () => {
  for (const role of ['user', 'curator'] as const) {
    const actor = { role, id: randomUUID() };
    await expect(saveCatalogMedia(actor, new FormData())).rejects.toMatchObject({ status: 403 });
    await expect(catalogChoices(actor, 'ru')).rejects.toMatchObject({ status: 403 });
  }
});

const url = process.env.MEDIA_TEST_DATABASE_URL;
it.skipIf(!url)(
  'publishes a series atomically and keeps standalone works, chapters and private titles separate',
  async () => {
    if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
      throw new Error('Use a local test database');
    const client = postgres(url, { max: 1 });
    const rollback = new Error('rollback fixture');
    try {
      await expect(
        drizzle(client, { schema }).transaction(async (tx) => {
          state.db = tx as unknown as DB;
          const id = randomUUID();
          const actor = { id, role: 'admin' as const };
          await tx
            .insert(schema.users)
            .values({ id, email: id + '@example.invalid', role: 'admin' });
          const series = 'Orbit ' + randomUUID();
          const title = randomUUID();
          const defaults = {
            language: 'ru' as const,
            ownerId: id,
            title,
            visibility: 'official' as const,
          };
          const [book] = await tx
            .insert(schema.collections)
            .values({ ...defaults, englishTitle: 'Stories ' + title, romanizedTitle: 'Skazki ' + title })
            .returning();
          const personal = await listPersonalLibrary(actor, { query: 'stories ' + title });
          expect(personal.cards).toMatchObject([{ id: book!.id, romanizedTitle: 'Skazki ' + title }]);
          const [chapter, hidden] = await tx
            .insert(schema.texts)
            .values([
              { ...defaults, sourceType: 'txt' },
              { ...defaults, sourceType: 'txt', visibility: 'private' },
            ])
            .returning();
          await tx
            .insert(schema.collectionItems)
            .values({ collectionId: book!.id, textId: chapter!.id, position: 1 });
          const catalog = (id: string, collection = false) => ({ kind: 'catalog', id, collection });
          const save = (
            items: unknown[],
            mediaType = 'podcast',
            start = 1,
            seriesTitle: string | null = series,
          ) => {
            const form = new FormData();
            form.set(
              'batch',
              JSON.stringify({ language: 'ru', mediaType, start, seriesTitle, items }),
            );
            form.set('body', 'Мы читаем.');
            form.set('file0', new File(['00:01.000 --> 00:03.000\nУтро.'], 'one.vtt'));
            return saveCatalogMedia(actor, form);
          };
          const paste = { kind: 'paste', title: 'Second ' + title };
          await expect(save([paste, catalog(hidden!.id)])).rejects.toMatchObject({ status: 409 });
          await expect(save([catalog(chapter!.id)])).rejects.toMatchObject({ status: 409 });
          await expect(
            save([
              { kind: 'file', title: 'Valid' },
              { kind: 'file', title: 'Missing' },
            ]),
          ).rejects.toMatchObject({ status: 400 });
          expect(enqueue).not.toHaveBeenCalled();
          const choices = await catalogChoices(actor, 'ru');
          expect(choices.filter((t) => t.title.includes(title)).map((t) => t.id)).toEqual([
            book!.id,
          ]);
          await save([{ kind: 'file', title: 'First ' + title }, paste]);
          expect(enqueue).toHaveBeenCalledTimes(1);
          expect(enqueue.mock.calls[0]?.[0]).toHaveLength(2);
          await expect(save([paste])).rejects.toMatchObject({ status: 409 });
          await save([catalog(book!.id, true)], 'book');
          await save([{ ...paste, title: 'Single ' + title }], 'movie', 1, null);
          const filter = { language: 'ru' as const, sort: 'recent' as const, limit: 10, offset: 0 };
          const books = await listOfficialBooks({ ...filter, query: 'skazki ' + title });
          expect(books.cards).toMatchObject([{ id: book!.id, englishTitle: 'Stories ' + title }]);
          const groups = await listSeries({ ...filter, query: series });
          expect(groups.totalCount).toBe(2);
          const found = await listSeries({ ...filter, query: paste.title });
          expect(found.cards).toMatchObject([
            { count: 2, mediaType: 'podcast', titles: ['First ' + title, paste.title] },
          ]);
          const items = await listOfficialBooks({
            ...filter,
            mediaType: 'podcast',
            series,
            limit: 1,
            offset: 1,
          });
          expect(items.totalCount).toBe(2);
          expect(items.cards).toMatchObject([{ title: paste.title, seriesPosition: 2 }]);
          const [entry] = await tx
            .select()
            .from(schema.texts)
            .where(eq(schema.texts.id, items.cards[0]!.id));
          expect(entry).toMatchObject({ visibility: 'official', staffOnly: true, ownerId: null });
          const movies = await listOfficialBooks({ ...filter, mediaType: 'movie', query: title });
          expect(movies.cards).toMatchObject([{ title: 'Single ' + title, seriesTitle: null }]);
          await save([catalog(entry!.id)], 'podcast', 1, null);
          expect(
            (await listSeries({ ...filter, query: series, mediaType: 'podcast' })).cards[0]?.count,
          ).toBe(1);
          const reader = { id: randomUUID(), role: 'user' as const };
          await tx.insert(schema.users).values({ ...reader, email: reader.id + '@example.invalid' });
          const personalBatch = (items: unknown[]) => {
            const form = new FormData();
            form.set('batch', JSON.stringify({
              language: 'ru', mediaType: 'podcast', start: 1, seriesTitle: series, items,
            }));
            form.set('body', 'Мы читаем.');
            return form;
          };
          await expect(saveCatalogMedia(reader, personalBatch([catalog(hidden!.id)]), 'personal'))
            .rejects.toMatchObject({ status: 409 });
          await expect(saveCatalogMedia(actor, personalBatch([catalog(book!.id, true)]), 'personal'))
            .rejects.toMatchObject({ status: 409 });
          await saveCatalogMedia(reader, personalBatch([paste]), 'personal');
          const owned = await listPersonalCatalog(reader.id, { ...filter, sort: 'reading', query: series });
          expect(owned.cards).toMatchObject([
            { title: paste.title, visibility: 'private', mediaType: 'podcast', seriesPosition: 1 },
          ]);
          expect((await listPersonalCatalog(reader.id, { ...filter, mediaType: 'movie' })).totalCount).toBe(0);
          expect((await listSeries(filter, { ownerId: reader.id })).cards).toMatchObject([
            { seriesTitle: series, count: 1, titles: [paste.title] },
          ]);
          expect(await catalogChoices(reader, 'ru', 'personal')).toMatchObject([{ id: owned.cards[0]!.id }]);
          expect((await listOfficialBooks({ ...filter, query: paste.title })).totalCount).toBe(1);
          const [privateRow] = await tx.select().from(schema.texts).where(eq(schema.texts.id, owned.cards[0]!.id));
          expect(privateRow).toMatchObject({ ownerId: reader.id, staffOnly: false, visibility: 'private' });
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await client.end();
    }
  },
  30000,
);
