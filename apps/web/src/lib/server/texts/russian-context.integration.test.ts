// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { RequestEvent } from '@sveltejs/kit';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import type { DB } from '../db/index';
import * as schema from '../db/schema';
import { suggestContext } from '../context-ai';
import { mergeWorkshopWords } from '../dictionary/workshop';
import { workshopQueue } from '../dictionary/workshop-queue';
import { workshopAction } from '../dictionary/workshop-actions';
import { lemmaBookFrequency } from './book-frequency';
import { libraryBookStats } from './book-stats';
import { canVerifyContextChoice, saveContextChoice } from './context-choices';
import { seriesReviewCounts } from './review-index';
import { reviewAiQueue, reviewCatalog, reviewPage, reviewTokenWithAi } from './book-review';
import { persistTokens } from './in-process-dispatcher';
import { setOccurrenceIgnored } from './ignored-occurrences';
import { previewRussianMerge } from './russian-merges';
import { setDictionarySplit } from './dictionary-analysis';
import { confirmWordMerge, undoWordMerge } from './word-merges';
import { studyFrequencies } from './study-frequencies';
import { loadChapterTokens } from './tokens';

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('../context-ai.js', async (original) => ({
  ...await original<typeof import('../context-ai.js')>(),
  suggestContext: vi.fn(),
}));
vi.mock('../db/index.js', async () => ({
  get db() { return state.db; },
  schema: await import('../db/schema.js'),
}));

const url = process.env.DICTIONARY_TEST_DATABASE_URL;

it.skipIf(!url)('reviews a chapter book as one title or a single chapter in reading order', async () => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback chapter book fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const actor = { id: randomUUID(), role: 'staff' as const };
      await tx.insert(schema.users).values({ ...actor, email: actor.id + '@example.invalid' });
      const book = randomUUID(), first = randomUUID(), last = randomUUID(), hidden = randomUUID(), single = randomUUID();
      const published = { language: 'ru' as const, visibility: 'official' as const };
      await tx.insert(schema.collections).values({
        ...published, id: book, title: 'The book', kind: 'chapter_book', mediaType: 'nonfiction',
      });
      const text = { ...published, sourceType: 'paste' as const };
      await tx.insert(schema.texts).values([
        { ...text, id: first, title: 'Z first' }, { ...text, id: last, title: 'A last' },
        { ...text, id: single, title: 'Separate' }, { ...text, id: hidden, title: 'Private', visibility: 'private' },
      ]);
      await tx.insert(schema.collectionItems).values([first, hidden, last].map((textId, position) => ({
        collectionId: book, textId, position,
      })));
      const chapters = await tx.insert(schema.textChapters).values([first, last, hidden, single].map(textId => ({
        textId, idx: 0, body: 'пример',
      }))).returning();
      await tx.insert(schema.textTokens).values(chapters.map(c => ({
        chapterId: c.id, idx: 0, surface: c.body, isWord: true, isOov: true,
      })));
      const review = (id: string) => reviewCatalog(actor, 'ru', id, false, 0, '', 'unparsed');
      const catalog = await review(book);
      expect(catalog.titles.find(t => t.id === book)).toMatchObject({
        label: 'The book', mediaType: 'nonfiction', chapters: [{ id: first, label: 'Z first' }, { id: last, label: 'A last' }],
      });
      const titleIds = catalog.titles.map(t => t.id);
      for (const id of [first, last, hidden]) expect(titleIds).not.toContain(id);
      expect(catalog.titles.find(t => t.id === single)).toMatchObject({ label: 'Separate', chapters: [] });
      expect(catalog.result?.occurrences.map(o => o.textId)).toEqual([first, last]);
      expect((await review(last)).result?.occurrences.map(o => o.textId)).toEqual([last]);
      const queue = async (filters: object) => (await workshopAction('ru', {
        locals: { user: actor },
        request: new Request('http://localhost', { method: 'POST', body: JSON.stringify({
          action: 'queue', book: null, kind: 'unresolved', query: 'пример', limit: 10, ...filters,
        }) }),
      } as RequestEvent)).json();
      expect(await queue({ collection: book })).toMatchObject({ rows: [{ count: 2 }] });
      expect(await queue({ media: 'nonfiction' })).toMatchObject({ rows: [{ count: 2 }] });
      expect(await queue({ book: first })).toMatchObject({ rows: [{ count: 1, samples: [{ book: first }] }] });
      expect(await queue({ book: single })).toMatchObject({ rows: [{ count: 1, samples: [{ book: single }] }] });
      await expect(queue({ collection: book, book: single })).rejects.toMatchObject({ status: 400 });
      await expect(queue({ collection: randomUUID() })).rejects.toMatchObject({ status: 404 });
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url).each(['admin', 'staff'] as const)('%s can merge Russian fragments and restore reviews on undo', async (role) => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback split word fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const actor = { id: randomUUID(), role };
      const textId = randomUUID(), chapterId = randomUUID();
      const body = 'про дуло. про дуло. про\nдуло. про ду ло. про. ду. ло.';
      await tx.insert(schema.users).values({ ...actor, email: actor.id + '@example.invalid' });
      const access = role === 'staff'
        ? { visibility: 'official' as const, staffOnly: true, ownerId: null }
        : { ownerId: actor.id };
      await tx.insert(schema.texts).values({ id: textId, ...access, language: 'ru', title: 'Test', sourceType: 'paste' });
      await tx.insert(schema.textChapters).values({ id: chapterId, textId, idx: 0, body });
      expect(await canVerifyContextChoice(chapterId, actor.id)).toBe(true);
      const entries = await tx.insert(schema.lemmas).values([
        { headword: 'про', pos: 'ADP' }, { headword: 'ПРО', pos: 'NOUN' },
        { headword: 'дуло', pos: 'NOUN' }, { headword: 'проду́ть', pos: 'VERB' },
      ].map(e => ({ ...e, language: 'ru' as const, script: 'Cyrl', source: 'curator' as const }))).returning();
      const verb = entries[3]!.id;
      await tx.insert(schema.lemmaForms).values({ lemmaId: verb, surface: 'проду́ло' });
      const [dict] = await tx.select().from(schema.hindiDictionaryState).where(eq(schema.hindiDictionaryState.language, 'ru'));
      const parts = [...body.matchAll(/\p{L}+|\s+|./gu)];
      const tokens = parts.map(([surface], idx) => {
        const candidates = entries.filter(e => e.headword.toLowerCase() === surface).map(e => ({
          dictionary_id: e.id, lemma: e.headword, pos: e.pos, score: 1, features: {},
        }));
        const isWord = /\p{L}/u.test(surface);
        return { idx, surface, candidates, is_word: isWord, is_oov: isWord && !candidates.length,
          is_ambiguous: candidates.length > 1, number_forms: null, romanization: null };
      });
      const parse = () => persistTokens({ chapterId, language: 'ru', tokens, analysis: {
        revision: dict!.revision, parser_version: 'dictionary-ru', stats: { source_words: 12, unresolved_occurrences: 4 },
        occurrences: tokens.flatMap(t => t.candidates.map(c => ({
          start_idx: t.idx, end_idx: t.idx + 1, lemma_id: c.dictionary_id, rules: [],
          source_start: parts[t.idx]!.index!, source_end: parts[t.idx]!.index! + t.surface.length,
        }))),
      } });
      await parse();
      const read = async () => (await loadChapterTokens(chapterId, actor.id, textId))!;
      const before = await read();
      await saveContextChoice(before[0]!.id, [], before[0]!.contextVersion!, actor,
        { model: 'test', outcome: 'none_fit', reason: 'Split prefix' });
      await saveContextChoice(before[2]!.id, [entries[2]!.id], before[2]!.contextVersion!, actor);
      // Flush the pending chapter revision before the first cached review.
      await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      const review = (status: 'confirmed' | 'none_fit' | 'needs_review') =>
        reviewPage(textId, actor, 0, '', status, 'ru');
      expect(await review('none_fit')).toMatchObject({ occurrences: [{ canMergeNext: true }] });
      const preview = (first: number, last: number) => previewRussianMerge(chapterId, first, { last }, actor);
      await expect(previewRussianMerge(chapterId, 0, { last: 2 }, { ...actor, id: randomUUID() })).rejects.toMatchObject({ status: 404 });
      expect(await preview(10, 12)).toBeNull();
      expect(await preview(5, 7)).toMatchObject({ first: 5, last: 7, canExtend: true, matches: [{ lemmaId: verb }] });
      const match = (await preview(0, 2))!.matches.find(m => m.lemmaId === verb)!;
      expect(match).toMatchObject({ surface: 'про дуло', joined: 'продуло', headword: 'проду́ть' });
      await expect(confirmWordMerge(chapterId, { ...match, lemmaId: entries[0]!.id }, actor)).rejects.toMatchObject({ status: 409 });
      await confirmWordMerge(chapterId, match, actor);
      for (const reprocess of [false, true]) {
        if (reprocess) await parse();
        await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
        const after = await read();
        expect(after.map(t => t.surface).join('')).toBe(body);
        expect(after.filter(t => t.isWord)).toHaveLength(11);
        expect(after[0]).toMatchObject({ id: before[0]!.id, surface: match.surface, lemmaId: verb, selectedBy: 'human', bookFrequency: 1 });
        expect(await tx.execute(sql`SELECT occurrences::int AS n FROM hindi_book_study_frequencies
          WHERE text_id=${textId} AND lemma_id=${verb}`)).toMatchObject([{ n: 1 }]);
        expect(after.find(t => t.idx === 5)).toEqual(before[5]);
        expect((await review('needs_review')).total).toBe(0);
        expect((await review('none_fit')).total).toBe(0);
        expect(await review('confirmed')).toMatchObject({ total: 1, occurrences: [
          { heading: match.surface, surface: match.surface, token: { confirmedMerge: { lemmaId: verb } } },
        ] });
      }
      await undoWordMerge(chapterId, match, actor);
      expect((await read()).filter(t => t.isWord)).toHaveLength(12);
      expect(await review('none_fit')).toMatchObject({ total: 1, occurrences: [{ reason: 'Split prefix' }] });
      expect(await review('confirmed')).toMatchObject({ total: 1, occurrences: [{ surface: 'дуло' }] });
      expect(await preview(15, 17)).toMatchObject({ surface: 'про ду', joined: 'проду', matches: [], canExtend: true });
      const full = await preview(15, 19);
      expect(full).toMatchObject({ surface: 'про ду ло', joined: 'продуло', canExtend: true, matches: [{ lemmaId: verb }] });
      const triple = full!.matches[0]!;
      await expect(confirmWordMerge(chapterId, { ...triple, last: 17, surface: 'про ду' }, actor)).rejects.toMatchObject({ status: 409 });
      await confirmWordMerge(chapterId, triple, actor);
      expect(await preview(15, 17)).toBeNull();
      await parse();
      const merged = await read();
      expect(merged.map(t => t.surface).join('')).toBe(body);
      expect(merged.filter(t => t.isWord)).toHaveLength(10);
      expect(merged.find(t => t.idx === 15)).toMatchObject({ surface: 'про ду ло', lemmaId: verb, selectedBy: 'human' });
      await undoWordMerge(chapterId, triple, actor);
      expect((await read()).filter(t => t.isWord)).toHaveLength(12);
      expect(await preview(15, 17)).toMatchObject({ canExtend: true });
      const extend = (after: number) => previewRussianMerge(chapterId, 22, { after }, actor);
      const partial = await extend(22);
      expect(partial).toMatchObject({ surface: 'про. ду', joined: 'проду', last: 25, canExtend: true });
      const dotted = await extend(partial!.last);
      expect(dotted).toMatchObject({ surface: 'про. ду. ло', joined: 'продуло', last: 28, canExtend: false });
      const choice = dotted!.matches[0]!;
      await confirmWordMerge(chapterId, choice, actor);
      await parse();
      const saved = await read();
      expect(saved.map(t => t.surface).join('')).toBe(body);
      expect(saved.find(t => t.idx === 22)).toMatchObject({ surface: choice.surface, lemmaId: verb });
      await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      const confirmed = await review('confirmed');
      expect(confirmed.occurrences.find(row => row.surface === choice.surface)?.context)
        .toMatchObject({ match: 'про. ду. ло', after: '.' });
      await undoWordMerge(chapterId, choice, actor);
      expect((await read()).filter(t => t.isWord)).toHaveLength(12);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url)('retires AI abstentions only where a workshop merge resolves the last alternative', async () => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback Russian merge fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const actor = { id: randomUUID(), role: 'admin' as const };
      const textId = randomUUID(), chapterId = randomUUID();
      const source = randomUUID(), target = randomUUID(), other = randomUUID();
      const entries = [{ id: source, pos: 'PART' }, { id: target, pos: 'INTJ' }, { id: other, pos: 'ADV' }];
      await tx.insert(schema.users).values({ ...actor, email: actor.id + '@example.invalid' });
      await tx.insert(schema.texts).values({ id: textId, ownerId: actor.id, language: 'ru', title: 'Test', sourceType: 'paste' });
      await tx.insert(schema.lemmas).values(entries.map(e => ({
        ...e, headword: 'вот', language: 'ru' as const, script: 'Cyrl', source: 'curator' as const,
      })));
      await tx.insert(schema.dictionaryEntries).values(entries.map(e => ({
        lemmaId: e.id, externalId: e.id, entry: {},
      })));
      const pair = [source, target];
      const cases = [
        { status: 'none_fit', ids: pair },
        { status: 'uncertain', ids: [target, source] },
        { status: 'none_fit', ids: [...pair, other] },
        { status: 'none_fit', ids: [source] },
        { status: 'confirmed', ids: pair },
      ];
      const body = cases.map(() => 'вот').join(' ');
      await tx.insert(schema.textChapters).values({ id: chapterId, textId, idx: 0, body });
      await tx.insert(schema.hindiChapterAnalyses).values({
        chapterId, revision: 1, parserVersion: 'test', sourceWords: cases.length, unresolvedWords: 0, stats: {},
      });
      for (const [i, { status, ids }] of cases.entries()) {
        const start = i * 4, idx = i * 2;
        if (i) await tx.insert(schema.textTokens).values({ chapterId, idx: idx - 1, surface: ' ', isWord: false });
        await tx.insert(schema.textTokens).values({
          chapterId, idx, surface: 'вот', lemmaId: ids[0], isAmbiguous: ids.length > 1,
          lemmaCandidates: ids.map(lemmaId => ({ lemmaId, score: 1, features: {} })),
        });
        await tx.insert(schema.hindiOccurrences).values(ids.map(lemmaId => ({
          chapterId, startIdx: idx, endIdx: idx + 1, sourceStart: start, sourceEnd: start + 3, lemmaId, rules: [],
        })));
        const human = status === 'confirmed';
        await tx.insert(schema.hindiContextChoices).values({
          chapterId, sourceOccurrenceId: String(i), sourceStart: start, sourceEnd: start + 3,
          origin: human ? 'human' : 'ai', status, selectedLemmaIds: human ? [source] : [], candidateLemmaIds: ids,
          metadata: { chapter_hash: createHash('md5').update(body).digest('hex'), context_reviews: [{ reason: 'Original note' }] },
        });
      }
      const page = () => reviewPage(textId, actor, 0, '', 'uncertain', 'ru');
      expect((await page()).total).toBe(4);
      await mergeWorkshopWords('ru', tx, source, target, actor.id);
      expect((await page()).occurrences.map(row => row.sourceEnd)).toEqual([11, 15]);
      expect(await reviewAiQueue(textId, actor, '', 'uncertain')).toEqual([]);
      const rows = await tx.select().from(schema.hindiContextChoices)
        .where(eq(schema.hindiContextChoices.chapterId, chapterId)).orderBy(schema.hindiContextChoices.sourceStart);
      expect(rows.map(row => row.status)).toEqual(['unconfirmed', 'unconfirmed', 'none_fit', 'none_fit', 'confirmed']);
      expect(rows[0]!.metadata.context_reviews).toEqual([{ reason: 'Original note' }]);
      expect(rows[4]!.selectedLemmaIds).toEqual([target]);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url)('keeps Russian context choices, counts and revisions independent', async () => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback Russian context fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const [owner] = await tx.insert(schema.users).values({
        email: randomUUID() + '@example.invalid', role: 'admin',
      }).returning();
      const actor = owner!;
      const series = { seriesTitle: randomUUID(), mediaType: 'podcast' as const,
        ownerId: actor.id, language: 'ru' as const, sourceType: 'paste' as const };
      const [book, earlier, hidden] = await tx.insert(schema.texts).values([
        { ...series, title: 'A later episode', seriesPosition: 2 },
        { ...series, title: 'Earlier episode', seriesPosition: 1 },
        { ...series, title: 'Private', seriesPosition: 3, ownerId: null },
        { ...series, title: 'Official', seriesPosition: 3, visibility: 'official', ownerId: null },
        { ...series, title: 'Other medium', seriesPosition: 3, mediaType: 'movie' },
        { ...series, title: 'Other language', seriesPosition: 3, language: 'hi' },
      ]).returning();
      const textId = book!.id;
      const body = 'Они стали читать. Мост сделан из стали.';
      const [chapter] = await tx.insert(schema.textChapters).values({ textId, idx: 0, body }).returning();
      const chapterId = chapter!.id;
      const revision = async (language: string) => (await tx.select().from(schema.hindiDictionaryState)
        .where(eq(schema.hindiDictionaryState.language, language)))[0]!.revision;
      await tx.insert(schema.hindiDictionaryState).values({ id: 1 }).onConflictDoNothing();
      const hindiBefore = await revision('hi');
      const russianBefore = await revision('ru');
      const entries = await tx.insert(schema.lemmas).values([
        { headword: 'стать', pos: 'VERB', glossDefault: 'to become' },
        { headword: 'сталь', pos: 'NOUN', glossDefault: null },
      ].map(entry => ({
        ...entry, language: 'ru' as const, script: 'Cyrl', source: 'curator' as const,
      }))).returning();
      const verb = entries[0]!.id, noun = entries[1]!.id;
      await tx.insert(schema.lemmaForms).values(entries.map(e => ({ lemmaId: e.id, surface: 'стали' })));
      expect(await revision('hi')).toBe(hindiBefore);
      const current = await revision('ru');
      expect(current).toBeGreaterThan(russianBefore);
      await tx.insert(schema.lemmas).values({
        language: 'hi', script: 'Deva', headword: 'परीक्षण' + randomUUID(), pos: 'NOUN', source: 'curator',
      });
      expect(await revision('hi')).toBeGreaterThan(hindiBefore);
      expect(await revision('ru')).toBe(current);

      // Only the two ambiguous words match this small test dictionary.
      async function parse(readings = entries, target = chapterId) {
        const parts = [...body.matchAll(/\p{L}+|./gu)];
        const tokens = parts.map(([surface], idx) => ({
          idx, surface, is_word: /\p{L}/u.test(surface), is_ambiguous: surface === 'стали' && readings.length > 1,
          is_oov: /\p{L}/u.test(surface) && surface !== 'стали', romanization: null, number_forms: null,
          candidates: surface !== 'стали' ? [] : readings.map(e => ({
            dictionary_id: e.id, lemma: e.headword, pos: e.pos, score: 1, features: {},
          })),
        }));
        await persistTokens({ chapterId: target, language: 'ru', tokens, analysis: {
          revision: await revision('ru'), parser_version: 'dictionary-ru',
          stats: { source_words: 7, unresolved_occurrences: 5 },
          occurrences: tokens.flatMap(t => t.candidates.map(c => ({
            start_idx: t.idx, end_idx: t.idx + 1, lemma_id: c.dictionary_id, rules: [],
            source_start: parts[t.idx]!.index!, source_end: parts[t.idx]!.index! + t.surface.length,
          }))),
        } });
        await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      }
      const read = async () => (await loadChapterTokens(chapterId, actor.id, textId))!
        .filter(t => t.surface === 'стали');
      const study = async () => Object.fromEntries((await tx.execute<{ lemma_id: string; n: number }>(
        sql`SELECT lemma_id, occurrences::float8 n FROM
          (${studyFrequencies(sql`SELECT ${textId}::uuid id`, 'ru', actor.id)}) f WHERE lemma_id IS NOT NULL`,
      )).map(r => [r.lemma_id, r.n]));
      const review = (filter: 'uncertain' | 'confirmed' | 'needs_review' | 'ai_suggested') =>
        reviewPage(textId, actor, 0, 'стали', filter, 'ru');
      const queue = () => reviewAiQueue(textId, actor, 'стали', 'uncertain');
      expect((await review('uncertain')).stale).toBe(true);
      await parse();
      const initial = await review('uncertain');
      expect(initial).toMatchObject({ total: 2, hasAiAlternatives: true, stale: false });
      expect(initial.nextAiChecks).toHaveLength(2);
      expect(await queue()).toEqual(initial.nextAiChecks);

      const [other] = await tx.insert(schema.textChapters).values({ textId: earlier!.id, idx: 0, body }).returning();
      await parse(entries, other!.id);
      const grouped = async () => (await reviewCatalog(actor, 'ru', textId, true, 0, 'стали', 'uncertain')).result!;
      const countSeries = (query = '') => seriesReviewCounts([earlier!.id, textId], actor.id, query);
      expect(await countSeries()).toMatchObject({ uncertain: 4, unconfirmed: 4, unparsed: 10, attention: 10 });
      expect(await countSeries('СТАЛ')).toMatchObject({ uncertain: 4, unparsed: 0 });
      const combined = await grouped();
      expect(combined.total).toBe(4);
      expect(combined.occurrences.map(o => o.textId)).toEqual([earlier!.id, earlier!.id, textId, textId]);
      expect(combined.nextAiChecks).toEqual([
        ...await reviewAiQueue(earlier!.id, actor, 'стали', 'uncertain'), ...initial.nextAiChecks,
      ]);
      const episode = await reviewCatalog(actor, 'ru', earlier!.id, true, 0, 'стали', 'uncertain', textId);
      expect(episode.selection).toMatchObject({ episodeId: textId, textIds: [textId], reprocess: { total: 1 } });
      expect(episode.result).toMatchObject({ total: 2, nextAiChecks: initial.nextAiChecks, attentionCounts: { uncertain: 2 } });
      await expect(reviewCatalog(actor, 'ru', textId, true, 0, '', 'uncertain', hidden!.id))
        .rejects.toMatchObject({ status: 404 });
      await expect(reviewCatalog(actor, 'ru', hidden!.id, true, 0, '', 'uncertain')).rejects.toMatchObject({ status: 404 });
      await expect(reviewCatalog({ ...actor, role: 'user' }, 'ru', textId, true, 0, '', 'uncertain'))
        .rejects.toMatchObject({ status: 403 });
      expect(await workshopQueue(actor.id, textId, 'missing-definition', 'сталь', 10, 0, 'ru'))
        .toMatchObject({ total: 1, rows: [{ count: 2, id: noun }] });
      expect(await reviewPage(textId, actor, 0, '', 'unparsed', 'ru')).toMatchObject({ total: 5 });
      await tx.insert(schema.hindiReviewIgnored).values({ textId, surface: 'Мост' });
      expect(await reviewPage(textId, actor, 0, '', 'unparsed', 'ru')).toMatchObject({ total: 4 });
      expect(await workshopQueue(actor.id, textId, 'ignored', 'Мост', 10, 0, 'ru'))
        .toMatchObject({ total: 1, rows: [{ word: 'Мост' }] });
      const [first, second] = await read();
      expect(first).toMatchObject({ bookFrequency: 0, canVerifyContext: true });
      expect(await study()).toEqual({ [verb]: 1, [noun]: 1 });
      await saveContextChoice(first!.id, [verb], first!.contextVersion!, actor);
      expect(await study()).toEqual({ [verb]: 1.5, [noun]: 0.5 });
      expect((await grouped()).total).toBe(3);
      expect(await countSeries()).toMatchObject({ confirmed: 1, uncertain: 3, unparsed: 9 });
      expect(await countSeries('мост')).toMatchObject({ uncertain: 0, unparsed: 1 });
      const pending = await review('uncertain');
      expect(pending).toMatchObject({ total: 1, occurrences: [{ token: { id: second!.id } }] });
      expect(await queue()).toEqual([initial.nextAiChecks[1]]);
      expect(await reviewTokenWithAi(first!.id, actor, first!.contextVersion)).toBeNull();
      await expect(reviewTokenWithAi(first!.id, actor)).rejects.toMatchObject({ status: 409 });
      expect(suggestContext).not.toHaveBeenCalled();
      const reason = 'The bridge is made of steel.';
      vi.mocked(suggestContext).mockResolvedValueOnce({
        model: 'test', outcome: 'selected', entryIds: [noun], reason,
      });
      await reviewTokenWithAi(second!.id, actor, second!.contextVersion);
      expect(suggestContext).toHaveBeenCalledWith('ru', expect.objectContaining({
        context: 'Они стали читать. Мост сделан из 【стали】.',
      }));
      expect(await queue()).toEqual([]);
      const suggestions = await review('ai_suggested');
      expect(suggestions).toMatchObject({
        total: 1, occurrences: [{ reason, token: { id: second!.id, selectedBy: 'ai', lemmaId: noun } }],
      });
      const suggestion = suggestions.occurrences[0]!;
      await saveContextChoice(second!.id, [noun], suggestion.token.contextVersion!, actor, undefined,
        suggestion.sourceEnd);
      expect((await review('ai_suggested')).total).toBe(0);
      await tx.insert(schema.userKnownLemmas).values([
        { userId: actor.id, lemmaId: noun, status: 'known' },
        { userId: actor.id, lemmaId: verb, status: 'learning' },
      ]);
      await parse();
      expect(await read()).toMatchObject([
        { id: first!.id, lemmaId: verb, status: 'learning', selectedBy: 'human', bookFrequency: 1 },
        { id: second!.id, lemmaId: noun, status: 'known', selectedBy: 'human', bookFrequency: 1 },
      ]);
      expect(await review('confirmed')).toMatchObject({ total: 2 });
      expect((await libraryBookStats([textId], [], actor.id))[textId])
        .toMatchObject({ words: 7, knownWords: 1, learningWords: 1, unresolved: 5 });
      await setOccurrenceIgnored(actor.id, second!.id, true);
      expect(await study()).toEqual({ [verb]: 1 });
      expect(await lemmaBookFrequency(textId, noun, actor.id)).toEqual({ book: 0, text: 0 });
      await setOccurrenceIgnored(actor.id, second!.id, false);
      expect(await study()).toEqual({ [verb]: 1, [noun]: 1 });

      await tx.delete(schema.lemmaForms).where(eq(schema.lemmaForms.lemmaId, noun));
      expect(await review('confirmed')).toMatchObject({ stale: true });
      await expect(reviewTokenWithAi(second!.id, actor)).rejects.toMatchObject({ status: 409 });
      expect(suggestContext).toHaveBeenCalledTimes(1);
      await expect(saveContextChoice(first!.id, [], (await read())[0]!.contextVersion!, actor))
        .rejects.toMatchObject({ status: 409 });
      await parse(entries.slice(0, 1));
      expect(await review('needs_review')).toMatchObject({ total: 2, stale: false });
      // A phrase shares a start with the verb. Changing one decision must not clear the other.
      const [phrase] = await tx.insert(schema.lemmas).values({
        language: 'ru', script: 'Cyrl', headword: 'стать читать', pos: 'VERB', source: 'curator',
      }).returning();
      await parse();
      const start = body.indexOf('стали'), end = body.indexOf('.');
      await tx.insert(schema.hindiOccurrences).values({
        chapterId, startIdx: first!.idx, endIdx: first!.idx + 3, sourceStart: start, sourceEnd: end,
        lemmaId: phrase!.id, rules: [],
      });
      const confirm = async (selected: string[], stop: number) => {
        const [word] = await read();
        await saveContextChoice(word!.id, selected, word!.contextVersion!, actor, undefined, stop);
      };
      await confirm([phrase!.id], end);
      await confirm([], start + 'стали'.length);
      const [saved] = await tx.select().from(schema.hindiContextChoices)
        .where(and(eq(schema.hindiContextChoices.chapterId, chapterId),
          eq(schema.hindiContextChoices.sourceOccurrenceId, `parhiba:${start}:${end}`)));
      expect(saved?.selectedLemmaIds).toEqual([phrase!.id]);
      expect(saved?.metadata.context_reviews).toHaveLength(1);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url)('reviews the displayed Russian phrase once and keeps standalone words independent', async () => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback phrase fixture');
  vi.mocked(suggestContext).mockClear();
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const [owner] = await tx.insert(schema.users).values({
        email: randomUUID() + '@example.invalid', role: 'admin',
      }).returning();
      const actor = owner!;
      const [book] = await tx.insert(schema.texts).values({
        title: 'Podcast', ownerId: actor.id, language: 'ru', sourceType: 'paste',
      }).returning();
      const textId = book!.id;
      const body = 'Да, то есть этот подкаст. Хочу есть.';
      const [chapter] = await tx.insert(schema.textChapters).values({ textId, idx: 0, body }).returning();
      const chapterId = chapter!.id;
      const entries = await tx.insert(schema.lemmas).values([
        ['то', 'PRON'], ['то', 'CCONJ'], ['есть', 'VERB'], ['быть', 'VERB'],
        ['то́ есть', 'ADV'], ['то есть', 'CCONJ'],
      ].map(([headword, pos]) => ({
        headword: headword!, pos: pos!, language: 'ru' as const, script: 'Cyrl', source: 'curator' as const,
      }))).returning();
      const [dictionary] = await tx.select().from(schema.hindiDictionaryState)
        .where(eq(schema.hindiDictionaryState.language, 'ru'));
      const parts = [...body.matchAll(/\p{L}+|./gu)];
      const parse = async (phraseCount: number) => {
        const tokens = parts.map(([surface], idx) => {
          const readings = surface === 'то' ? [0, 1, 4, 5].slice(0, 2 + phraseCount)
            : surface === 'есть' ? [2, 3] : [];
          return {
            idx, surface, is_word: /\p{L}/u.test(surface), is_ambiguous: readings.length > 1,
            is_oov: !readings.length && /\p{L}/u.test(surface), romanization: null, number_forms: null,
            candidates: readings.map(i => ({
              dictionary_id: entries[i]!.id, lemma: entries[i]!.headword, pos: entries[i]!.pos,
              score: 1, features: i >= 4 ? { Compound: 'Yes' } : {} as Record<string, string>,
            })),
          };
        });
        await persistTokens({ chapterId, language: 'ru', tokens, analysis: {
          revision: dictionary!.revision, parser_version: 'dictionary-ru',
          stats: { source_words: 7, unresolved_occurrences: 4 },
          occurrences: tokens.flatMap(t => t.candidates.map(c => ({
            start_idx: t.idx, end_idx: t.idx + (c.features.Compound ? 3 : 1), lemma_id: c.dictionary_id,
            source_start: parts[t.idx]!.index!, rules: [],
            source_end: parts[t.idx]!.index! + (c.features.Compound ? 'то есть' : t.surface).length,
          }))),
        } });
        await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      };
      const page = () => reviewPage(textId, actor, 0, '', 'uncertain', 'ru');
      const queue = () => reviewAiQueue(textId, actor, '', 'uncertain');
      const split = (value: boolean) => setDictionarySplit(chapterId, 3, 5, 'то есть', value, actor);
      await parse(1);
      // Count fresh episodes before opening a page so the fast series query runs.
      expect(await seriesReviewCounts([textId], actor.id, '')).toMatchObject({ uncertain: 1 });
      const initial = await page();
      expect(initial).toMatchObject({ total: 1, occurrences: [{ surface: 'есть', token: { idx: 14 } }] });
      expect(initial.nextAiChecks).toHaveLength(1);
      expect(await queue()).toEqual(initial.nextAiChecks);
      expect(await reviewPage(textId, actor, 0, 'то', 'uncertain', 'ru'))
        .toMatchObject({ total: 0, hasAiAlternatives: false, nextAiChecks: [] });

      await split(true);
      const separated = await page();
      expect(separated.occurrences.map(o => o.surface)).toEqual(['то', 'есть', 'есть']);
      const beforeJoin = await queue();
      expect(beforeJoin).toHaveLength(3);
      await split(false);
      for (const check of beforeJoin.slice(0, 2))
        expect(await reviewTokenWithAi(check.id, actor, check.version)).toBeNull();
      expect(await reviewTokenWithAi(beforeJoin[1]!.id, actor)).toBeNull();
      expect(suggestContext).not.toHaveBeenCalled();

      const inner = separated.occurrences[1]!.token;
      // Ignoring the second word prevents a join. Removing the ignore restores the phrase.
      await setOccurrenceIgnored(actor.id, inner.id, true);
      expect((await page()).occurrences.map(o => o.surface)).toEqual(['то', 'есть']);
      await setOccurrenceIgnored(actor.id, inner.id, false);
      expect(await queue()).toEqual(initial.nextAiChecks);
      await saveContextChoice(inner.id, [], inner.contextVersion!, actor,
        { model: 'test', reason: 'No matching single word', outcome: 'none_fit' });
      expect(await reviewPage(textId, actor, 0, '', 'none_fit', 'ru')).toMatchObject({ total: 0 });
      await split(true);
      expect(await reviewPage(textId, actor, 0, '', 'none_fit', 'ru')).toMatchObject({ total: 1 });
      await split(false);
      await parse(2);
      const ambiguous = await page();
      expect(ambiguous.occurrences.map(o => o.surface)).toEqual(['то есть', 'есть']);
      expect(await queue()).toEqual(ambiguous.nextAiChecks);
      expect(ambiguous.nextAiChecks).toHaveLength(2);
      const check = ambiguous.nextAiChecks[0]!;
      vi.mocked(suggestContext).mockResolvedValueOnce({
        model: 'test', outcome: 'selected', entryIds: [entries[4]!.id], reason: 'Rephrasing.',
      });
      await reviewTokenWithAi(check.id, actor, check.version);
      expect(suggestContext).toHaveBeenCalledTimes(1);
      expect(suggestContext).toHaveBeenCalledWith('ru', expect.objectContaining({
        surface: 'то есть', context: 'Да, 【то есть】 этот подкаст. Хочу есть.',
        candidates: [expect.objectContaining({ id: entries[4]!.id }), expect.objectContaining({ id: entries[5]!.id })],
      }));
      const saved = await tx.select().from(schema.hindiContextChoices)
        .where(eq(schema.hindiContextChoices.chapterId, chapterId)).orderBy(schema.hindiContextChoices.sourceStart);
      expect(saved).toMatchObject([
        { sourceStart: 4, sourceEnd: 11, status: 'ai_suggested' },
        { sourceStart: 7, sourceEnd: 11, status: 'none_fit' },
      ]);
      expect(await queue()).toEqual(initial.nextAiChecks);
      const standalone = initial.nextAiChecks[0]!;
      vi.mocked(suggestContext).mockResolvedValueOnce({
        model: 'test', outcome: 'selected', entryIds: [entries[2]!.id], reason: 'To eat.',
      });
      await reviewTokenWithAi(standalone.id, actor, standalone.version);
      expect(suggestContext).toHaveBeenLastCalledWith('ru', expect.objectContaining({
        surface: 'есть', context: 'Да, то есть этот подкаст. Хочу 【есть】.',
      }));
      expect(await queue()).toEqual([]);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});

it.skipIf(!url)('joins stored Russian numbers and skips their endings in review, including old AI notes', async () => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback Russian ordinals');
  vi.mocked(suggestContext).mockClear();
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const [owner] = await tx.insert(schema.users).values({
        email: randomUUID() + '@example.invalid', role: 'admin',
      }).returning();
      const actor = owner!;
      const [book] = await tx.insert(schema.texts).values({
        title: 'Years', ownerId: actor.id, language: 'ru', sourceType: 'paste',
      }).returning();
      const textId = book!.id;
      const parts = ['2018', '-', 'й', ' ', '2010', '-', 'м', ' ', '10', ' ', 'м', ' ', '14', '-', 'ти'];
      const body = parts.join('');
      const [chapter] = await tx.insert(schema.textChapters).values({ textId, idx: 0, body }).returning();
      const chapterId = chapter!.id;
      const entries = await tx.insert(schema.lemmas).values(['метр', 'метро'].map(headword => ({
        language: 'ru' as const, headword, script: 'Cyrl', pos: 'NOUN', source: 'curator' as const,
      }))).returning();
      const [dictionary] = await tx.select().from(schema.hindiDictionaryState)
        .where(eq(schema.hindiDictionaryState.language, 'ru'));
      const tokens = parts.map((surface, idx) => ({
        surface, idx, is_word: /[а-я]/u.test(surface), is_oov: surface === 'й' || surface === 'ти',
        is_ambiguous: surface === 'м', romanization: null, number_forms: null,
        candidates: surface === 'м' ? entries.map(e => ({
          dictionary_id: e.id, lemma: e.headword, pos: e.pos, score: 1, features: {},
        })) : [],
      }));
      await persistTokens({ chapterId, language: 'ru', tokens, analysis: {
        revision: dictionary!.revision, parser_version: 'dictionary-ru',
        stats: { source_words: 4, unresolved_occurrences: 2 },
        occurrences: tokens.flatMap(t => t.candidates.map(c => {
          const start = parts.slice(0, t.idx).join('').length;
          return { start_idx: t.idx, end_idx: t.idx + 1, lemma_id: c.dictionary_id,
            source_start: start, source_end: start + 1, rules: [] };
        })),
      } });
      await tx.execute(sql`SET CONSTRAINTS ALL IMMEDIATE`);
      const read = (await loadChapterTokens(chapterId, actor.id))!;
      expect(read.map(t => t.surface)).toEqual(['2018-й', ' ', '2010-м', ' ', '10', ' ', 'м', ' ', '14-ти']);
      expect(read[2]).toMatchObject({ idx: 4, lastTokenIdx: 6, isWord: false });
      expect(read.at(-1)).toMatchObject({ idx: 12, lastTokenIdx: 14, isWord: false });
      const counts = () => seriesReviewCounts([textId], actor.id, '');
      expect(await counts()).toMatchObject({ uncertain: 1, attention: 0 });
      const page = () => reviewPage(textId, actor, 0, '', 'uncertain', 'ru');
      const initial = await page();
      expect(initial).toMatchObject({ total: 1, occurrences: [{ surface: 'м', token: { idx: 10 } }] });
      expect(await reviewAiQueue(textId, actor, '', 'uncertain')).toEqual([{ id: read[6]!.id,
        version: read[6]!.contextVersion }]);
      const stale = (await loadChapterTokens(chapterId, actor.id, undefined, false))![6]!;
      expect(await reviewTokenWithAi(stale.id, actor, stale.contextVersion)).toBeNull();
      expect(suggestContext).not.toHaveBeenCalled();
      await saveContextChoice(stale.id, [], stale.contextVersion!, actor,
        { model: 'test', reason: 'No fitting dictionary entry for the year.', outcome: 'none_fit' });
      expect(await reviewPage(textId, actor, 0, '', 'none_fit', 'ru')).toMatchObject({ total: 0 });
      expect(await counts()).toMatchObject({ uncertain: 1, attention: 0 });
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});
