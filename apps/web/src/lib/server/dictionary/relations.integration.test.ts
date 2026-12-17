// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { dictionaryProfile } from '$lib/dictionary/profiles';
import type { Relation } from '$lib/dictionary/relations';
import type { DB } from '../db/index';
import * as schema from '../db/schema';
import { getWorkshopWord, mergeWorkshopWords, saveDraft } from './workshop';
import { workshopAction } from './workshop-actions';
import { publicDictionaryEntry } from './public-entry';
import { buildDictionaryExport } from './export';
import { importRussianRelations, resolveRussianReferences } from './import-relations';
import { relatedWords, reviewQueue } from './relations';

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('../db/index.js', async () => ({
  get db() {
    return state.db;
  },
  schema: await import('../db/schema.js'),
}));

it('uses explicit counterparts and leaves homographs for review', () => {
  const verb = { pos: 'VERB', related: null, supplement: null, aspect: 'imperfective' } as const;
  const result = resolveRussianReferences([
    {
      ...verb,
      id: 'a',
      headword: 'чита́ть',
      related: [
        { word: 'прочита́ть', tags: ['perfective'] },
        { word: 'замок', tags: ['noun-from-verb'] },
        { word: 'зачита́ться', tags: ['perfective'], kind: 'related' },
      ],
    },
    { ...verb, id: 'b', headword: 'прочита́ть', aspect: 'perfective' },
    { ...verb, id: 'c', headword: 'зачита́ться', aspect: 'perfective' },
    { ...verb, id: 'd', headword: 'начита́ть', aspect: 'perfective' },
    { ...verb, id: 'e', headword: 'за́мок', pos: 'NOUN' },
    { ...verb, id: 'f', headword: 'замо́к', pos: 'NOUN' },
  ]);
  expect(result.links).toMatchObject([{ a: 'a', b: 'b', type: 'aspect' }]);
  expect(result.reviews).toMatchObject([{ lemma_id: 'a', spelling: 'замок' }]);
  expect(dictionaryProfile('hi').relations.map((r) => r.type)).toEqual(['related']);
});

it('keeps direct derivations but skips broad lists from both dictionaries', () => {
  const noun = { pos: 'NOUN', related: null, supplement: null };
  const result = resolveRussianReferences([
    {
      ...noun,
      id: 'a',
      headword: 'у́тро',
      related: [
        { word: 'Австра́лия', tags: ['feminine'], roman: 'Avstrálija' },
        { word: 'А́встрия', kind: 'related' },
        { word: 'день' },
        { word: 'у́тренний', tags: ['adjective', 'relational'] },
        { word: 'у́тречко', tags: ['diminutive'] },
      ],
      supplement: { id: '231', related: [['related', '168']] },
    },
    { ...noun, id: 'b', headword: 'Австра́лия', pos: 'PROPN' },
    { ...noun, id: 'c', headword: 'А́встрия', pos: 'PROPN' },
    { ...noun, id: 'd', headword: 'день' },
    { ...noun, id: 'e', headword: 'ночь', supplement: { id: '168' } },
    { ...noun, id: 'f', headword: 'у́тренний', pos: 'ADJ' },
    { ...noun, id: 'g', headword: 'у́тречко' },
  ]);
  expect(result.links).toMatchObject([
    { a: 'a', b: 'f', type: 'related' },
    { a: 'a', b: 'g', type: 'related' },
  ]);
  expect(result.reviews).toEqual([]);
});

const url = process.env.DICTIONARY_TEST_DATABASE_URL;
it.skipIf(!url)(
  'keeps direct links independent through edits, imports, merge and deletion',
  async () => {
    if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
      throw new Error('Use a local test database');
    const client = postgres(url, { max: 1 });
    const rollback = new Error('rollback fixture');
    try {
      await expect(
        drizzle(client, { schema }).transaction(async (tx) => {
          state.db = tx as unknown as DB;
          const [actor] = await tx
            .insert(schema.users)
            .values({
              email: randomUUID() + '@example.invalid',
              role: 'admin',
            })
            .returning();
          const actorId = actor!.id;
          const create = async (
            headword: string,
            props: Partial<typeof schema.lemmas.$inferInsert>,
            entry = {},
          ) => {
            const id = randomUUID();
            await tx.insert(schema.lemmas).values({
              id,
              language: 'ru',
              pos: 'VERB',
              headword,
              source: 'official_dictionary',
              script: 'Cyrl',
              sourceId: id,
              ...props,
            });
            await tx
              .insert(schema.dictionaryEntries)
              .values({ lemmaId: id, externalId: id, entry });
            return id;
          };
          const imp = { aspect: 'imperfective' } as const;
          const read = await create('тестчита́ть', imp);
          const finished = await create(
            'тестпрочита́ть',
            { aspect: 'perfective' },
            {
              related: [
                { word: 'тестчита́ть', tags: ['imperfective'] },
                { word: 'тестзамок', tags: ['noun-from-verb'] },
              ],
            },
          );
          const reread = await create('тестпрочи́тывать', imp, {
            openrussian: { id: '42', partner: 'тестпрочитать' },
          });
          const walk = await create(
            'тестидти́',
            { ...imp, motion: 'unidirectional' },
            { related: [{ word: 'тестходи́ть' }] },
          );
          const roam = await create('тестходи́ть', { ...imp, motion: 'multidirectional' });
          const castle = await create('тестза́мок', { pos: 'NOUN' });
          await create('тестзамо́к', { pos: 'NOUN' });
          const hi = { language: 'hi', script: 'Deva', pos: 'NOUN' } as const;
          const home = await create('घर', hi);
          const house = await create('मकान', hi);
          const room = await create('कमरा', hi);
          await tx.insert(schema.userLanguages).values({ userId: actorId, language: 'ru' });
          await tx.insert(schema.userKnownLemmas).values([
            { userId: actorId, lemmaId: read, status: 'known' },
            { userId: actorId, lemmaId: finished, status: 'learning' },
          ]);
          const counts = async () => [
            ...(await tx.execute(sql`
        SELECT k.lemma_id,k.status,u.known_words_count_cache,l.curator_locked,l.updated_at
        FROM user_known_lemmas k JOIN user_languages u USING(user_id) JOIN lemmas l ON l.id=k.lemma_id
        WHERE k.user_id=${actorId} ORDER BY k.lemma_id`)),
          ];
          const initial = await counts();
          const targets = async (id: string) =>
            (await relatedWords(tx, id)).map((r) => r.targetId).sort();
          const draft = async (id: string) => (await getWorkshopWord(id, 'ru')).draft;
          const save = async (id: string, relations: Relation[]) =>
            saveDraft({ ...(await draft(id)), relations }, actorId, 'ru');
          const link = (
            targetId: string,
            type: Relation['type'] = 'related',
            note: string | null = null,
          ) => ({ type, targetId, note });
          const little = await create('тестдо́мик', { pos: 'NOUN' });
          const houseRu = await create(
            'тестдом',
            { pos: 'NOUN' },
            {
              related: [{ word: 'тестдо́мик', tags: ['diminutive'] }, { word: 'тестзамок' }],
            },
          );
          await tx.execute(sql`
            INSERT INTO lemma_relations(a,b,type,source)
            VALUES (least(${read}::uuid,${walk}::uuid),greatest(${read}::uuid,${walk}::uuid),'related','openrussian'),
                   (least(${read}::uuid,${roam}::uuid),greatest(${read}::uuid,${roam}::uuid),'related','kaikki'),
                   (least(${room}::uuid,${house}::uuid),greatest(${room}::uuid,${house}::uuid),'related','kaikki')`);
          await tx.execute(sql`
            INSERT INTO lemma_relation_reviews(lemma_id,type,spelling,source)
            VALUES (${houseRu},'related','тестзамок','kaikki')`);
          await importRussianRelations(tx);
          expect(await targets(houseRu)).toEqual([little]);
          expect((await getWorkshopWord(houseRu, 'ru')).reviews).toEqual([]);
          expect(await targets(room)).toEqual([house]);
          await save(houseRu, [link(castle, 'related', 'Manual note')]);
          await save(castle, [link(houseRu, 'related', 'Manual note'), link(little)]);
          expect(await targets(finished)).toEqual([read, reread].sort());
          expect(await targets(read)).toEqual([finished]);
          expect(await targets(reread)).toEqual([finished]);
          expect((await publicDictionaryEntry('ru', walk)).relations).toMatchObject([
            { type: 'motion', target: { id: roam, motion: 'multidirectional' } },
          ]);
          expect(await targets(roam)).toEqual([walk]);
          expect(await reviewQueue(tx, 'ru', 'тестпрочитать', 10, 0)).toMatchObject([
            { id: finished },
          ]);
          const old = await draft(read);
          const edited = link(reread, 'aspect', 'For repeated reading');
          await saveDraft(
            {
              ...(await draft(finished)),
              motion: null,
              relations: [edited],
              reviewed: [{ type: 'related', spelling: 'тестзамок' }],
            },
            actorId,
            'ru',
          );
          await expect(saveDraft(old, actorId, 'ru')).rejects.toMatchObject({ status: 409 });
          await importRussianRelations(tx);
          expect((await draft(houseRu)).relations).toEqual([
            link(castle, 'related', 'Manual note'),
          ]);
          expect(await targets(little)).toEqual([castle]);
          expect(await targets(read)).toEqual([]);
          expect((await draft(finished)).relations).toEqual([edited]);
          expect((await getWorkshopWord(finished, 'ru')).reviews).toEqual([]);
          expect((await draft(reread)).relations).toEqual([{ ...edited, targetId: finished }]);
          expect(
            (await buildDictionaryExport('ru')).lemmas.find((l) => l.id === finished)?.relations,
          ).toEqual([edited]);
          expect(await counts()).toEqual(initial);

          for (const invalid of [
            [link(read)],
            [link(home)],
            [link(walk), link(walk)],
            [link(castle, 'aspect')],
          ])
            await expect(save(read, invalid)).rejects.toMatchObject({ status: 400 });
          const hindi = (await getWorkshopWord(home, 'hi')).draft;
          const attempt = (role: string, relations: Relation[]) =>
            workshopAction('hi', {
              locals: { user: { id: actorId, role } },
              request: new Request('http://localhost', {
                method: 'POST',
                body: JSON.stringify({
                  action: 'save',
                  draft: { ...hindi, gender: null, relations },
                }),
              }),
            } as RequestEvent);
          await expect(attempt('user', [link(house)])).rejects.toMatchObject({ status: 403 });
          await expect(attempt('admin', [link(house, 'motion')])).rejects.toMatchObject({
            status: 400,
          });
          expect((await attempt('admin', [link(house)])).ok).toBe(true);
          expect(await targets(house)).toEqual([home, room].sort());
          const [savedHome] = await tx.execute(
            sql`SELECT curator_locked FROM lemmas WHERE id=${home}`,
          );
          expect(savedHome?.curator_locked).toBe(false);
          await save(read, [link(walk), link(roam), link(castle)]);
          await save(castle, [link(read), link(walk)]);
          await mergeWorkshopWords('ru', tx, read, castle, actorId);
          expect(await targets(castle)).toEqual([walk, roam].sort());
          await tx.execute(sql`DELETE FROM lemmas WHERE id=${castle}`);
          expect(await targets(walk)).toEqual([roam]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await client.end();
    }
  },
);
