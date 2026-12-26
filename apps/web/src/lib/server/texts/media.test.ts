// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import type { DB } from '../db/index';
import * as schema from '../db/schema';
import { mediaFilter } from '../../library/media';

const enqueue = vi.hoisted(() => vi.fn());
vi.mock('./bulk-reprocess.js', async (original) => ({
  ...await original<typeof import('./bulk-reprocess.js')>(), queueReprocessTexts: enqueue,
}));

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('../db/index.js', async () => ({
  get db() {
    return state.db;
  },
  schema: await import('../db/schema.js'),
}));

import { importOfficialBook, importOfficialSeries, removeLibrarySave } from './official';
import { libraryDetails, librarySelection } from './library-details';
import { reprocessSeries, seriesRequest } from './series-reprocess';
import { libraryDeckRows, studyCards } from './study-deck';
import { studyDeckPlan } from '../../library/study-deck';
import { authorChoices, resolveAuthor } from './authors';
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

it('rejects missing, duplicate or invalid episode positions before importing files', async () => {
  const actor = { id: randomUUID(), role: 'admin' as const };
  const items = ['First', 'Second'].map(title => ({ kind: 'file', title }));
  for (const positions of [[1], [1, 1], [1, 2, 3], [1, 0], [1, 2.5]]) {
    const form = new FormData();
    form.set('batch', JSON.stringify({
      language: 'hi', mediaType: 'cartoon', seriesTitle: 'Cartoon', season: 1, start: 1, positions, items,
    }));
    form.set('file0', new File(['एक कहानी'], 'first.txt'));
    form.set('file1', new File(['एक कहानी'], 'second.txt'));
    await expect(saveCatalogMedia(actor, form)).rejects.toMatchObject({ status: 400 });
  }
});

it('rejects catalog edits from non-admins before reading the batch', async () => {
  for (const role of ['user', 'curator'] as const) {
    const actor = { role, id: randomUUID() };
    await expect(saveCatalogMedia(actor, new FormData())).rejects.toMatchObject({ status: 403 });
    await expect(catalogChoices(actor, 'ru')).rejects.toMatchObject({ status: 403 });
  }
});

it('rejects partial or client-supplied membership for a series reprocess', () => {
  const series = { series: 'Test', media: 'book', language: 'ru', catalog: 'personal' };
  expect(seriesRequest.safeParse({ ...series, parts: '1-2' }).success).toBe(false);
  expect(seriesRequest.safeParse({ ...series, textIds: [randomUUID()] }).success).toBe(false);
  expect(seriesRequest.safeParse({ ...series, language: undefined }).success).toBe(false);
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
          const print = { ...filter, query: title, mediaType: 'book' as const };
          expect((await listOfficialBooks(print)).cards).toMatchObject([{ id: book!.id }]);
          await save([catalog(book!.id, true)], 'nonfiction');
          expect((await listOfficialBooks(print)).totalCount).toBe(0);
          expect((await listOfficialBooks({ ...print, mediaType: 'nonfiction' })).cards)
            .toMatchObject([{ id: book!.id, mediaType: 'nonfiction' }]);
          const edit = { ...catalog(entry!.id), title: 'New ' + title };
          await expect(save([edit], 'podcast', 1)).rejects.toMatchObject({ status: 409 });
          expect(await catalogChoices(actor, 'ru')).toContainEqual(expect.objectContaining({
            id: entry!.id, title: paste.title, seriesPosition: 2,
          }));
          await save([catalog(entry!.id)], 'podcast', 1, null);
          expect(
            (await listSeries({ ...filter, query: series, mediaType: 'podcast' })).cards[0]?.count,
          ).toBe(1);
          await save([{
            ...catalog(book!.id, true), title: 'Changed ' + title, englishTitle: '', romanizedTitle: '  Romanized  ',
          }], 'show', 3);
          const [changed] = await tx.select().from(schema.collections).where(eq(schema.collections.id, book!.id));
          expect(changed).toMatchObject({
            title: 'Changed ' + title, englishTitle: null, romanizedTitle: 'Romanized',
            mediaType: 'show', seriesTitle: series, seriesPosition: 3,
          });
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

it.skipIf(!url)('combines series coverage and deck frequencies across volumes, chapters and pages', async () => {
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('Use a local test database');
  }
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback series fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const reader = { id: randomUUID(), role: 'user' as const };
      await tx.insert(schema.users).values({ ...reader, email: reader.id + '@example.invalid' });
      const series = 'Series ' + randomUUID();
      const common = { ownerId: reader.id, language: 'eu' as const, seriesTitle: series };
      const [volume] = await tx.insert(schema.collections).values({
        ...common, title: 'Collected', kind: 'chapter_book', seriesPosition: 1,
      }).returning();
      const texts = await tx.insert(schema.texts).values(Array.from({ length: 22 }, (_, i) => ({
        ...common, title: 'Part ' + i, sourceType: 'txt' as const, status: 'ready' as const,
        seriesTitle: i < 2 ? null : series, seriesPosition: i < 2 ? null : i,
      }))).returning();
      await tx.insert(schema.collectionItems).values(texts.slice(0, 2).map((t, position) => ({
        collectionId: volume!.id, textId: t.id, position,
      })));
      const words = await tx.insert(schema.lemmas).values(['etxe', 'ur', 'argi'].map(headword => ({
        headword, language: 'eu' as const, script: 'Latn', pos: 'NOUN', source: 'curator' as const,
      }))).returning();
      await tx.insert(schema.userKnownLemmas).values([
        { userId: reader.id, lemmaId: words[0]!.id, status: 'known' },
        { userId: reader.id, lemmaId: words[1]!.id, status: 'learning' },
      ]);
      // The last volume is on page two. Its repeated word changes coverage on both pages.
      for (const [i, entries] of [[0, [0, 1]], [1, [0, -1]], [21, [0, 0, 0, 2]]] as const) {
        const [ch] = await tx.insert(schema.textChapters).values({
          textId: texts[i]!.id, idx: 0, body: 'sample',
        }).returning();
        await tx.insert(schema.textTokens).values(entries.map((j, idx) => ({
          chapterId: ch!.id, idx, surface: words[j]?.headword ?? 'unparsed', lemmaId: words[j]?.id ?? null,
        })));
      }
      await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      const params = new URLSearchParams({ series, media: 'book', language: 'eu', catalog: 'personal', offset: '20' });
      const expected = { words: 8, uniqueWords: 3, unparsedWords: 1, knownPct: 62.5, learningPct: 75,
        uniquePct: 33.3, knownHeadwords: 1, learningHeadwords: 1, seenOnce: 2 };
      const groups = await listSeries({ language: 'eu', query: 'Collected', limit: 1, offset: 0 }, { ownerId: reader.id });
      expect(groups.cards).toMatchObject([{
        count: 21, stats: expected, reading: { title: 'Part 0', textId: texts[0]!.id },
      }]);
      await tx.insert(schema.userTextProgress).values({ userId: reader.id, textId: texts[1]!.id, pctRead: 30 });
      const resumed = await listSeries({ language: 'eu', series, limit: 1, offset: 0 }, { ownerId: reader.id });
      expect(resumed.cards[0]?.reading).toMatchObject({ title: 'Part 1', textId: texts[1]!.id });
      const page = await libraryDetails(params, reader);
      expect(page.stats).toMatchObject(expected);
      expect(page.parts).toMatchObject([{ position: 21, stats: { words: 4 } }]);
      const selected = await librarySelection(params, reader);
      const rows = await libraryDeckRows(selected, reader.id);
      const all = { scope: 'all' as const, target: 98, ignoreProper: false, ignoreLoans: false };
      expect(studyDeckPlan(page.bands, all).count).toBe(3);
      expect(studyCards(rows, all)).toHaveLength(3);
      const repeated = { ...all, scope: 'target' as const, target: 100, includeStudied: true, minOccurrences: 5 };
      expect(studyDeckPlan(page.bands, repeated).count).toBe(1);
      expect(studyCards(rows, repeated)).toMatchObject([{ word: 'etxe', frequency: 5 }]);
      expect(studyCards(rows, all)[0]).toMatchObject({ word: 'etxe', frequency: 5 });
      expect(studyCards(rows, { ...all, scope: 'unknown' })).toMatchObject([{ word: 'argi' }]);
      params.set('parts', '1-2, 1');
      const filtered = await libraryDetails(params, reader);
      expect(filtered).toMatchObject({
        count: 2, offset: 0, query: { parts: '1-2, 1' },
        reprocess: { total: 22, remaining: 0 },
        stats: { words: 4, uniqueWords: 2, unparsedWords: 1, knownPct: 50, learningPct: 75 },
      });
      expect(filtered.parts.map(p => p.position)).toEqual([1, 2]);
      const subset = await librarySelection(new URLSearchParams(filtered.query), reader);
      const subsetRows = await libraryDeckRows(subset, reader.id);
      expect(studyCards(subsetRows, repeated)).toHaveLength(0);
      const deck = studyCards(subsetRows, all);
      expect(deck).toMatchObject([{ word: 'etxe', frequency: 2 }, { word: 'ur', frequency: 1 }]);
      expect(studyDeckPlan(filtered.bands, all).count).toBe(deck.length);
      params.set('parts', '21, 1-2');
      expect((await libraryDetails(params, reader)).stats).toMatchObject(expected);
      params.set('parts', '1-22');
      await expect(librarySelection(params, reader)).rejects.toMatchObject({ status: 400 });
      params.delete('parts');
      await expect(librarySelection(params, null)).rejects.toMatchObject({ status: 401 });
      await expect(librarySelection(params, { ...reader, id: randomUUID() })).rejects.toMatchObject({ status: 404 });
      params.set('catalog', 'official');
      await expect(librarySelection(params, reader)).rejects.toMatchObject({ status: 404 });
      await tx.update(schema.texts).set({ status: 'failed' }).where(eq(schema.texts.id, texts[0]!.id));
      enqueue.mockImplementationOnce(rows => rows.map((row: { id: string }) => row.id));
      const target = { series, media: 'book', language: 'eu', catalog: 'personal' } as const;
      expect(await reprocessSeries(reader, target)).toEqual({ dispatched: 22 });
      expect(enqueue.mock.lastCall![0].map((row: { id: string }) => row.id)).toEqual(texts.map(t => t.id));
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url)('adds every eligible title in an official series once, including later pages', async () => {
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('Use a local test database');
  }
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback import fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const staff = randomUUID();
      const listener = { id: randomUUID(), role: 'staff' as const };
      const reader = randomUUID();
      await tx.insert(schema.users).values([
        { id: staff, email: staff + '@example.invalid', role: 'staff' },
        { ...listener, email: listener.id + '@example.invalid' },
        { id: reader, email: reader + '@example.invalid', role: 'user' },
      ]);
      const series = 'Stories ' + randomUUID();
      const selection = { series, mediaType: 'show' as const, language: 'ru' as const };
      const common = {
        title: 'Episode', seriesTitle: series, seriesPosition: 1, mediaType: selection.mediaType,
        language: selection.language, visibility: 'official' as const, sourceType: 'txt' as const,
        status: 'ready' as const, ownerId: reader,
      };
      const episodes = await tx.insert(schema.texts).values([
        ...Array.from({ length: 21 }, (_, i) => ({ ...common, seriesPosition: i + 1, title: 'Part ' + (i + 1) })),
        { ...common, seriesPosition: 22, seriesTitle: series.toLowerCase() },
        { ...common, seriesPosition: 23, ownerId: staff },
        { ...common, seriesPosition: 24, sourceType: 'pdf' },
        { ...common, seriesPosition: 25, status: 'processing' },
        { ...common, visibility: 'private' },
        { ...common, mediaType: 'podcast' },
        { ...common, language: 'eu' },
      ]).returning();
      await tx.insert(schema.textChapters).values({ textId: episodes[21]!.id, idx: 0, body: 'Sample' });
      const [collection] = await tx.insert(schema.collections).values({
        title: 'Chapters', ownerId: reader, language: 'ru', visibility: 'official', kind: 'chapter_book',
        mediaType: 'show', seriesTitle: series, seriesPosition: 26,
      }).returning();
      const [chapter] = await tx.insert(schema.texts).values({ ...common, seriesPosition: 27 }).returning();
      await tx.insert(schema.collectionItems).values({ collectionId: collection!.id, textId: chapter!.id, position: 1 });

      const options = { ...selection, limit: 20, offset: 0 };
      const scope = { ownerId: listener.id };
      const saved = await importOfficialBook(episodes[21]!.id, listener.id);
      expect((await listSeries(options, scope)).cards).toMatchObject([{
        count: 26, inLibrary: false, reading: { number: 22, textId: saved },
      }]);
      const titles = await listPersonalCatalog(listener.id, { ...options, sort: 'position' });
      expect(titles.cards).toMatchObject([{ id: saved }]);
      const params = new URLSearchParams({ series, media: 'show', language: 'ru', catalog: 'personal' });
      const details = await librarySelection(params, listener);
      expect(details).toMatchObject({ reprocess: null });
      const target = { series, media: 'show', language: 'ru', catalog: 'official' } as const;
      await expect(reprocessSeries(listener, { ...target, catalog: 'personal' })).rejects.toMatchObject({ status: 404 });
      await expect(reprocessSeries(listener, target)).rejects.toMatchObject({ status: 404 });
      await expect(reprocessSeries({ id: reader, role: 'user' }, target)).rejects.toMatchObject({ status: 404 });
      const review = { language: 'ru', review: saved } as const;
      await expect(reprocessSeries(listener, review)).rejects.toMatchObject({ status: 404 });
      const admin = { ...listener, role: 'admin' as const };
      await expect(reprocessSeries(admin, { ...review, episode: episodes[26]!.id })).rejects.toMatchObject({ status: 404 });
      enqueue.mockImplementationOnce(rows => rows.map((row: { id: string }) => row.id));
      expect(await reprocessSeries(admin, { ...review, episode: collection!.id })).toEqual({ dispatched: 1 });
      expect(enqueue.mock.lastCall![0]).toMatchObject([{ id: chapter!.id }]);
      for (const request of [target, review]) {
        enqueue.mockImplementationOnce(rows => rows.map((row: { id: string }) => row.id));
        expect(await reprocessSeries(admin, request)).toEqual({ dispatched: 25 });
        const queued = enqueue.mock.lastCall![0];
        expect(queued.map((row: { id: string }) => row.id)).toEqual([
          ...episodes.slice(0, 24).map(row => row.id), chapter!.id,
        ]);
        expect(queued[23].sourceType).toBe('pdf');
      }
      expect(details.positions).toEqual(Array.from({ length: 26 }, (_, i) => i + 1));
      expect(details.parts.filter(part => part.inLibrary).map(part => part.id)).toEqual([saved]);
      await tx.insert(schema.userTextProgress).values({ userId: listener.id, textId: saved, pctRead: 100 });
      expect((await listSeries(options, scope)).cards[0]?.reading?.number).toBe(23);
      await removeLibrarySave(saved, listener.id);
      expect((await listSeries(options, scope)).cards).toEqual([]);

      await expect(importOfficialSeries(selection, reader)).rejects.toMatchObject({ status: 403 });
      const first = await importOfficialBook(episodes[0]!.id, staff);
      const cards = async () => (await listSeries({ ...selection, query: 'Part 1', userId: staff, limit: 1, offset: 0 })).cards;
      expect(first).toBe(episodes[0]!.id);
      expect(await cards()).toMatchObject([{ count: 26, inLibrary: false }]);
      expect(await importOfficialSeries(selection, staff)).toEqual({ added: 24 });
      expect(await cards()).toMatchObject([{ inLibrary: true }]);
      expect(await importOfficialSeries(selection, staff)).toEqual({ added: 0 });
      expect(await importOfficialBook(collection!.id, staff, true)).toBe(collection!.id);
      const owned = await tx.select().from(schema.texts).where(eq(schema.texts.ownerId, staff));
      expect(owned).toHaveLength(1);
      const personal = async () => (await listSeries({ ...selection, limit: 1, offset: 0 }, { ownerId: staff })).cards;
      expect(await personal()).toMatchObject([{ count: 26, reading: { number: 1, percent: 0, textId: first } }]);
      await tx.update(schema.texts).set({ title: 'Updated episode' }).where(eq(schema.texts.id, first));
      await tx.insert(schema.userTextProgress).values({ userId: staff, textId: first, pctRead: 37 });
      expect(await personal()).toMatchObject([{ reading: { title: 'Updated episode', percent: 37 } }]);
      expect((await listPersonalLibrary({ id: staff }, {})).cards[0]).toMatchObject({ id: first, isSaved: true });
      await tx.update(schema.userTextProgress).set({ pctRead: 100 }).where(eq(schema.userTextProgress.userId, staff));
      expect(await personal()).toMatchObject([{ reading: { number: 2, percent: 0, textId: episodes[1]!.id } }]);
      await removeLibrarySave(first, staff);
      expect(await cards()).toMatchObject([{ inLibrary: false }]);
      expect(await personal()).toMatchObject([{ count: 26, inLibrary: false }]);
      expect(await importOfficialSeries(selection, staff)).toEqual({ added: 1 });
      const savedProgress = await tx.select().from(schema.userTextProgress).where(eq(schema.userTextProgress.userId, staff));
      expect(savedProgress).toMatchObject([{ textId: first, pctRead: 100 }]);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it('only accepts positive season numbers on TV show and cartoon series', async () => {
  const actor = { id: randomUUID(), role: 'admin' as const };
  const defaults = { language: 'ru', seriesTitle: 'Orbit', mediaType: 'show', season: 1, start: 1 };
  for (const invalid of [{ season: 0 }, { season: 1.5 }, { mediaType: 'book' }, { seriesTitle: null }]) {
    const form = new FormData();
    form.set('batch', JSON.stringify({ ...defaults, ...invalid, items: [{ kind: 'paste', title: 'Pilot' }] }));
    form.set('body', 'Мы читаем.');
    await expect(saveCatalogMedia(actor, form)).rejects.toMatchObject({ status: 400 });
  }
});

it.skipIf(!url)('numbers episodes within each season and scopes vocabulary before paging', async () => {
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('Use a local test database');
  }
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback seasons fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const reader = { id: randomUUID(), role: 'user' as const };
      await tx.insert(schema.users).values({ ...reader, email: reader.id + '@example.invalid' });
      const series = 'Show ' + randomUUID();
      const common = { language: 'eu' as const, seriesTitle: series, mediaType: 'show' as const };
      const episodes = await tx.insert(schema.texts).values(['First', 'Second', 'Special'].map((title, i) => ({
        ...common, title, ownerId: reader.id, seriesPosition: i + 1, sourceType: 'txt' as const, status: 'ready' as const,
      }))).returning();
      const [word] = await tx.insert(schema.lemmas).values({
        language: 'eu', script: 'Latn', headword: 'etxe', pos: 'NOUN', source: 'curator',
      }).returning();
      for (const [i, episode] of episodes.entries()) {
        const [ch] = await tx.insert(schema.textChapters).values({ textId: episode.id, idx: 0, body: 'sample' }).returning();
        await tx.insert(schema.textTokens).values(Array.from({ length: i + 1 }, (_, idx) => ({
          chapterId: ch!.id, idx, surface: word!.headword, lemmaId: word!.id,
        })));
      }
      await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      const assign = (index: number, season: number) => {
        const form = new FormData();
        form.set('batch', JSON.stringify({
          ...common, season, start: 1, items: [{ kind: 'catalog', id: episodes[index]!.id, collection: false }],
        }));
        return saveCatalogMedia(reader, form, 'personal');
      };
      await tx.insert(schema.userTextProgress).values({ userId: reader.id, textId: episodes[0]!.id, pctRead: 100 });
      await assign(1, 2);
      await expect(assign(0, 2)).rejects.toMatchObject({ status: 409 });
      await assign(0, 1);

      const options = { language: common.language, mediaType: common.mediaType, series, limit: 1, offset: 0 };
      const groups = await listSeries(options, { ownerId: reader.id });
      expect(groups).toMatchObject({ totalCount: 1, cards: [{
        count: 3, stats: { words: 6, uniqueWords: 1 }, reading: { season: 2, number: 1, textId: episodes[1]!.id },
      }] });
      const page = await listPersonalCatalog(reader.id, { ...options, season: 2, sort: 'position', query: 'Second' });
      expect(page).toMatchObject({ seasons: [1, 2, null], totalCount: 1, cards: [{ season: 2, seriesPosition: 1 }] });
      const params = new URLSearchParams({ series, media: 'show', language: 'eu', catalog: 'personal' });
      expect((await libraryDetails(params, reader)).parts.map(p => p.title)).toEqual(['First', 'Second', 'Special']);
      params.set('season', 'none');
      expect((await libraryDetails(params, reader)).stats).toMatchObject({ words: 3 });
      params.set('season', '2');
      params.set('parts', '1');
      const details = await libraryDetails(params, reader);
      expect(details).toMatchObject({
        seasons: [1, 2, null], count: 1, seriesCount: 3, stats: { words: 2, uniqueWords: 1 },
        parts: [{ title: 'Second', season: 2, position: 1 }], query: { season: '2', parts: '1' },
      });
      const selected = await librarySelection(new URLSearchParams(details.query), reader);
      expect(await libraryDeckRows(selected, reader.id)).toMatchObject([{ word: 'etxe', frequency: 2 }]);
      for (const season of ['3', '-1', 'bogus']) {
        params.set('season', season);
        await expect(librarySelection(params, reader)).rejects.toMatchObject({ status: 404 });
      }
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url)('reuses a bilingual author across books and languages without exposing private credits', async () => {
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('Use a local test database');
  }
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback authors');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const ownerId = randomUUID();
      await tx.insert(schema.users).values({ id: ownerId, email: ownerId + '@example.invalid' });
      const author = { name: 'Лев Толстой', englishName: 'Leo Tolstoy ' + ownerId };
      const credit = await resolveAuthor(tx, 'ru', 'nonfiction', author);
      const other = await resolveAuthor(tx, 'ru', 'book', {
        name: ' лев   толстой ', englishName: author.englishName.toUpperCase(),
      });
      expect(other).toBe(credit);
      const hindi = await resolveAuthor(tx, 'hi', 'book', { ...author, name: 'लेव तोलस्तोय' });
      expect(hindi).not.toBe(credit);
      const names = await tx.select().from(schema.authorNames).where(sql`id IN (${credit}, ${hindi})`);
      expect(names).toHaveLength(2);
      expect(names[0]!.authorId).toBe(names[1]!.authorId);
      expect(await resolveAuthor(tx, 'ru', 'movie', author)).toBeNull();

      const ru = { ownerId, language: 'ru' as const, authorNameId: credit };
      await tx.insert(schema.collections).values({ ...ru, title: 'Роман' });
      await tx.insert(schema.texts).values({ ...ru, title: 'Статья', sourceType: 'txt', mediaType: 'nonfiction' });
      expect((await authorChoices(ownerId, 'ru')).filter(a => a.englishName === author.englishName)).toEqual([author]);
      expect(await authorChoices(randomUUID(), 'ru')).not.toContainEqual(author);
      expect(await authorChoices(ownerId, 'hi')).toContainEqual({ name: '', englishName: author.englishName });
      await tx.insert(schema.collections).values({ ownerId, language: 'hi', title: 'कहानी', authorNameId: hindi });
      expect((await authorChoices(ownerId, 'hi')).filter(a => a.englishName === author.englishName))
        .toEqual([{ name: 'लेव तोलस्तोय', englishName: author.englishName }]);
      const options = { language: ru.language, limit: 10, offset: 0, sort: 'recent' as const };
      for (const query of [author.name, author.englishName.toLowerCase()]) {
        const results = await listPersonalCatalog(ownerId, { ...options, query });
        expect(results.cards).toMatchObject([{ author }, { author }]);
      }
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});
