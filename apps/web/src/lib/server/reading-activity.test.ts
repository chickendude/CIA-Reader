// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import type { DB } from './db/index.js';
import * as schema from './db/schema.js';
import { dailyActivity, readingReport, recordReading } from './reading-activity.js';

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('./db/index.js', async () => ({
  get db() { return state.db; },
  schema: await import('./db/schema.js'),
}));

it('validates time, zone and token bounds before writing activity', () => {
  const entry = {
    start: Date.now() - 15_000, end: Date.now(),
    timeZone: 'Asia/Kolkata', textId: randomUUID(),
    passages: [{ chapterIdx: 0, first: 0, last: 10 }],
  };
  expect(readingReport.safeParse(entry).success).toBe(true);
  for (const bad of [
    { timeZone: 'invalid' }, { end: entry.start }, { start: entry.end - 120_001 },
    { passages: [{ ...entry.passages[0], first: 11 }] },
    { passages: [{ ...entry.passages[0], last: 1e10 }] },
  ]) expect(readingReport.safeParse({ ...entry, ...bad }).success).toBe(false);
});

const url = process.env.READING_TEST_DATABASE_URL;
it.skipIf(!url)('deduplicates overlapping reads, splits midnight and preserves vocabulary changes', async () => {
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      state.db = tx as unknown as DB;
      const userId = randomUUID();
      const textId = randomUUID();
      const chapterId = randomUUID();
      const lemmaId = randomUUID();
      await tx.insert(schema.users).values({ id: userId, email: userId + '@example.invalid' });
      await tx.insert(schema.texts).values({
        id: textId, ownerId: userId, title: 'Reading', language: 'hi', sourceType: 'txt', status: 'ready',
      });
      await tx.insert(schema.textChapters).values({ id: chapterId, textId, idx: 0, body: 'एक एक एक' });
      await tx.insert(schema.textTokens).values(['एक', ' ', 'एक', ' ', 'एक'].map((surface, idx) =>
        ({ chapterId, idx, surface, isWord: surface !== ' ' })));
      const timeZone = 'Asia/Kolkata';
      const midnight = Date.parse('2026-02-02T00:00:00+05:30');
      const entry = {
        textId, timeZone, start: midnight - 2000, end: midnight + 8000,
        passages: [{ chapterIdx: 0, first: 0, last: 2 }],
      };
      await expect(recordReading(randomUUID(), entry)).rejects.toThrow('Text not found');
      await recordReading(userId, entry);
      await recordReading(userId, entry);
      await recordReading(userId, {
        ...entry, start: midnight + 6000, end: midnight + 10000,
        passages: [{ chapterIdx: 0, first: 2, last: 4 }],
      });
      await tx.delete(schema.texts).where(eq(schema.texts.id, textId));
      expect(await dailyActivity(userId, 'hi', timeZone)).toEqual([
        { day: '2026-02-02', words: 3, milliseconds: 10000, change: 0 },
        { day: '2026-02-01', words: 0, milliseconds: 2000, change: 0 },
      ]);
      expect(await dailyActivity(userId, 'mr', timeZone)).toEqual([]);
      expect(await dailyActivity(randomUUID(), 'hi', timeZone)).toEqual([]);

      await tx.insert(schema.lemmas).values({
        id: lemmaId, language: 'mr', headword: 'एक', pos: 'NUM', script: 'Deva', source: 'curator',
      });
      await tx.insert(schema.userKnownLemmas).values({ userId, lemmaId, status: 'known' });
      const setStatus = (status: 'learning' | 'known') => tx.update(schema.userKnownLemmas)
        .set({ status }).where(eq(schema.userKnownLemmas.lemmaId, lemmaId));
      const change = async () => (await dailyActivity(userId, 'mr', timeZone))[0]?.change;
      await setStatus('known');
      expect(await change()).toBe(1);
      await setStatus('learning');
      expect(await change()).toBe(0);
      await setStatus('known');
      await tx.delete(schema.lemmas).where(eq(schema.lemmas.id, lemmaId));
      expect(await change()).toBe(0);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});
