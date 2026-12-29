// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { emptyDraft } from '$lib/dictionary/workshop';
import type { DB } from '../db/index';
import * as schema from '../db/schema';
import { draftInputFor, getWorkshopWord, previewDraft, saveDraft, searchWorkshop } from './workshop';
import { listDictionaryLemmas } from './browse';
import { buildDictionaryExport } from './export';
import { liveDictionaryMatches } from './live-matches';
import { getLemmaTranslations } from './lookups';
import { publicDictionaryEntry } from './public-entry';

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('../db/index.js', async () => ({
  get db() { return state.db; },
  schema: await import('../db/schema.js'),
}));

it('validates properties for the selected language and part of speech', () => {
  const hi = draftInputFor('hi');
  const ru = draftInputFor('ru');
  const noun = emptyDraft('घर');
  const verb = emptyDraft('идти́', 'VERB');
  expect(hi.safeParse(noun).success).toBe(true);
  expect(hi.safeParse({ ...noun, gender: 'masculine' }).success).toBe(true);
  expect(hi.safeParse({ ...noun, gender: 'common' }).success).toBe(false);
  expect(hi.safeParse({ ...verb, motion: 'unspecified' }).success).toBe(false);
  expect(ru.safeParse({ ...verb, gender: 'feminine' }).success).toBe(false);
  expect(ru.safeParse({ ...verb, motion: 'unspecified' }).success).toBe(true);
  expect(ru.safeParse({ ...noun, aspect: 'perfective' }).success).toBe(false);
  expect(ru.safeParse({ ...noun, pos: 'PROPN', gender: 'common' }).success).toBe(true);
  expect(ru.safeParse({ ...verb, singularOnly: true }).success).toBe(false);
  expect(hi.safeParse({ ...noun, singularOnly: true }).success).toBe(false);
});

const louvre = {
  ...emptyDraft('Лувр', 'PROPN'),
  gender: 'masculine', animacy: 'inanimate', paradigm: 'ru-noun-m-inanimate-y',
} as const;

it('defaults new Russian proper nouns to singular and keeps explicit forms separate', async () => {
  const draft = draftInputFor('ru').parse({ ...louvre, other: ['Луврский'] });
  const { forms, inventory } = await previewDraft('ru', draft, true);
  expect(inventory?.slots).toHaveLength(6);
  expect(Object.keys(forms)).toEqual(['Лувр', 'Луврский', 'Лувра', 'Лувру', 'Лувром', 'Лувре']);
  const both = await previewDraft('ru', { ...draft, singularOnly: false }, true);
  expect(both.forms).toHaveProperty('Луврами');
  expect(both.inventory?.slots).toHaveLength(12);
});

it('includes family plurals for new surnames unless singular only is selected', async () => {
  const draft = draftInputFor('ru').parse({
    ...emptyDraft('Курпа́тов', 'PROPN'), gender: 'common', animacy: 'animate', paradigm: 'ru-surname-ov',
  });
  const both = await previewDraft('ru', draft, true);
  expect(both.inventory?.slots).toHaveLength(18);
  expect(both.forms['Курпа́товыми']).toEqual(['ru-surname-ov']);
  const singular = await previewDraft('ru', { ...draft, singularOnly: true }, true);
  expect(singular.inventory?.slots).toHaveLength(12);
  expect(singular.forms).not.toHaveProperty('Курпа́товыми');
  expect(singular.forms).toHaveProperty('Курпа́товым');
  expect(singular.forms).toHaveProperty('Курпа́товой');
});

const channel = {
  ...emptyDraft('юту́б-кана́л'),
  gender: 'masculine', animacy: 'inanimate', paradigm: 'ru-noun-m-inanimate-y',
  alternatives: ['YouTube-канал', 'канал на ютубе'],
} as const;

it('declines the head noun in each spelling and keeps each case in the inventory', async () => {
  const draft = draftInputFor('ru').parse(channel);
  const { forms, inventory } = await previewDraft('ru', draft, true);
  const cases = [
    ['Nominative', 'канал', 'каналы'],
    ['Genitive', 'канала', 'каналов'],
    ['Dative', 'каналу', 'каналам'],
    ['Accusative', 'канал', 'каналы'],
    ['Instrumental', 'каналом', 'каналами'],
    ['Prepositional', 'канале', 'каналах'],
  ] as const;
  const spellings = (noun: string) => [
    'юту́б-' + noun.replace('канал', 'кана́л'), 'YouTube-' + noun, noun + ' на ютубе',
  ];
  expect(inventory?.slots).toMatchObject(cases.flatMap(([name, sg, pl]) => [
    { label: name + ' singular', forms: spellings(sg) },
    { label: name + ' plural', forms: spellings(pl) },
  ]));
  expect(Object.keys(forms)).toHaveLength(30);
  expect(new Set(Object.keys(forms))).toEqual(new Set(inventory!.slots.flatMap(slot => slot.forms)));
  const excluded = await previewDraft('ru', { ...draft, excluded: ['ЮТУБ-КАНАЛАМИ'] }, false);
  expect(excluded.forms).not.toHaveProperty('юту́б-кана́лами');
  expect(excluded.forms).toHaveProperty('YouTube-каналами');
  await expect(previewDraft('ru', { ...draft, animacy: 'animate' }, false)).rejects.toMatchObject({ status: 400 });
});

const url = process.env.DICTIONARY_TEST_DATABASE_URL;
it.skipIf(!url)('round trips grammar through the workshop, dictionary, reader and export', async () => {
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
    throw new Error('Use a local test database');
  const client = postgres(url, { max: 1 });
  const rollback = new Error('rollback fixture');
  try {
    await expect(drizzle(client, { schema }).transaction(async (tx) => {
      state.db = tx as unknown as DB;
      const [actor] = await tx.insert(schema.users).values({ email: randomUUID() + '@example.invalid' }).returning();
      const save = (draft: ReturnType<typeof emptyDraft>) =>
        saveDraft(draftInputFor('ru').parse(draft), actor!.id, 'ru');
      const museum = await save({ ...louvre, singularOnly: false });
      const find = async (form: string) => (await searchWorkshop('ru', form, 5)).map(row => row.id);
      expect(await find('Луврами')).toContain(museum);
      await save({ ...(await getWorkshopWord(museum, 'ru')).draft, singularOnly: true });
      expect((await getWorkshopWord(museum, 'ru')).draft.singularOnly).toBe(true);
      expect(await find('Луврами')).not.toContain(museum);
      expect(await find('Лувре')).toContain(museum);

      const surname = await save({
        ...emptyDraft('Курпа́тов', 'PROPN'), gender: 'common', animacy: 'animate', paradigm: 'ru-surname-ov',
      });
      const saved = (await getWorkshopWord(surname, 'ru')).draft;
      expect(saved).toMatchObject({ paradigm: 'ru-surname-ov', singularOnly: false });
      for (const form of ['Курпатове', 'Курпатовой', 'Курпатовыми'])
        expect(await find(form)).toContain(surname);
      await save({ ...saved, singularOnly: true });
      expect(await find('Курпатовыми')).not.toContain(surname);
      expect(await find('Курпатовым')).toContain(surname);

      const read = await save({
        ...emptyDraft('чита́ть', 'VERB'), paradigm: 'ru-verb-first', excluded: ['читай'],
      });
      expect((await getWorkshopWord(read, 'ru')).draft.paradigm).toBe('ru-verb-first');
      expect(await find('читаешь')).toContain(read);
      expect(await find('читай')).not.toContain(read);

      const possessive = await save({
        ...emptyDraft('крокоди́лий', 'ADJ'), paradigm: 'ru-adj-possessive', excluded: ['крокодильею'],
      });
      expect((await getWorkshopWord(possessive, 'ru')).draft.paradigm).toBe('ru-adj-possessive');
      expect(await find('крокодилья')).toContain(possessive);
      expect(await find('крокодильими')).toContain(possessive);
      expect(await find('крокодильею')).not.toContain(possessive);

      const adjective = await save({
        ...emptyDraft('поня́тный', 'ADJ'), paradigm: 'ru-adj-qualitative', other: ['понятнее'],
      });
      const published = await publicDictionaryEntry('ru', adjective);
      expect(published.forms).toContain('поня́тнее');
      expect(published.forms).not.toContain('понятнее');
      const adverb = await save({ ...emptyDraft('поня́тно', 'ADV'), other: ['поня́тнее'] });
      const comparativeMatches = async () => (await tx.execute(sql`
        SELECT id FROM (${liveDictionaryMatches(sql`SELECT 'ru'::language AS language, 'понятнее' AS surface`)}) m
      `)).map(row => row.id);
      expect(await comparativeMatches()).toEqual(expect.arrayContaining([adjective, adverb]));
      const clear = (await getWorkshopWord(adjective, 'ru')).draft;
      expect(clear.paradigm).toBe('ru-adj-qualitative');
      expect(clear.other).toEqual(['понятнее']);
      await save({ ...clear, excluded: ['понятнее'] });
      expect(await comparativeMatches()).not.toContain(adjective);
      expect(await comparativeMatches()).toContain(adverb);
      for (const form of ['понятней', 'понятен', 'понятную', 'понятнейшими'])
        expect(await find(form)).toContain(adjective);

      const channelId = await save(draftInputFor('ru').parse(channel));
      expect((await getWorkshopWord(channelId, 'ru')).draft.paradigm).toBe(channel.paradigm);
      for (const form of ['ютуб-каналами', 'YouTube-каналов', 'канале на ютубе'])
        expect((await searchWorkshop('ru', form, 5)).map(row => row.id)).toContain(channelId);
      const common = { gender: 'common', animacy: 'animate' } as const;
      const id = await save({
        ...emptyDraft('тест-сирота́'), ...common,
        other: ['тест-сироту́', 'тест-лёд'], alternatives: ['тест-ёлка'], excluded: ['ТЕСТ-ЛЁД'],
      });
      const exact = await save(emptyDraft('тест-елка'));
      expect((await getWorkshopWord(id, 'ru')).draft).toMatchObject(common);
      expect((await getLemmaTranslations(id, null)).lemma).toMatchObject(common);
      expect((await searchWorkshop('ru', 'Тест-сироту', 5))[0]).toMatchObject({ id, ...common });
      const browse = async (q: string) =>
        (await listDictionaryLemmas('ru', { q, matchEntryText: true })).lemmas.map(l => l.id);
      expect(await browse('Тест-Елка')).toEqual([exact, id]);
      expect((await searchWorkshop('ru', 'Тест-Елка', 5)).map(row => row.id)).toEqual([exact, id]);
      expect(await browse('тест-ёлка')).toEqual([id]);
      expect(await browse('тест-сирота')).toEqual([id]);
      expect(await browse('тест-лед')).toEqual([]);
      const matches = await tx.execute(sql`
        SELECT id FROM (${liveDictionaryMatches(sql`SELECT 'ru'::language AS language, 'ТЕСТ-ЕЛКА' AS surface`)}) m
        ORDER BY exact DESC`);
      expect(matches.map(row => row.id)).toEqual([exact, id]);

      const verb = await save({ ...emptyDraft('тест-идти́', 'VERB'), aspect: 'imperfective' });
      await tx.insert(schema.translations).values({
        targetId: verb, targetType: 'lemma', source: 'official_dictionary',
        body: 'to go; to walk', targetLanguage: 'en', sourceAttribution: 'Wiktionary',
      });
      expect((await publicDictionaryEntry('ru', verb)).meanings).toEqual([
        { text: 'to go', targetLanguage: 'en' },
        { text: 'to walk', targetLanguage: 'en' },
      ]);
      const { draft } = await getWorkshopWord(verb, 'ru');
      await save({ ...draft, motion: 'unidirectional' });
      const properties = { aspect: 'imperfective', motion: 'unidirectional' };
      expect((await getWorkshopWord(verb, 'ru')).draft).toMatchObject(properties);
      const exported = await buildDictionaryExport('ru');
      expect(exported.lemmas.find(l => l.id === verb)).toMatchObject(properties);
      expect(exported.lemmas.find(l => l.id === id)).toMatchObject(common);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});
