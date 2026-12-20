// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it } from 'vitest';
import { findRussianMerges, russianMergeSpan } from '../texts/russian-merges';
import { importRussianVerbPhrases } from './russian-verb-phrases';

const url = process.env.DICTIONARY_TEST_DATABASE_URL;

it.skipIf(!url)(
  'indexes inflected Russian phrases and offers only complete, current matches',
  async () => {
    if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
      throw new Error('Use a local test database');
    const client = postgres(url, { max: 1 });
    const rollback = new Error('rollback phrase fixture');
    try {
      await expect(
        drizzle(client).transaction(async (tx) => {
          async function entry(headword: string, locked = false) {
            const id = randomUUID();
            await tx.execute(sql`INSERT INTO lemmas(id,language,headword,pos,script,source,curator_locked)
          VALUES (${id},'ru',${headword},'VERB','Cyrl','official_dictionary',${locked})`);
            return id;
          }
          const verb = await entry('тествести́');
          const phrase = await entry('тествести́ себя́');
          const locked = await entry('тествести́ за нос', true);
          const other = await entry('не тествести́ глаз');
          const give = await entry('тестдать');
          const inform = await entry('тестдать знать');
          const leave = await entry('тестуйти');
          const quietly = await entry('тестуйти по-англи́йски');
          await tx.execute(sql`INSERT INTO lemma_forms(lemma_id,surface) VALUES
        (${verb},'тестведи́те'), (${verb},'тестведёшь'), (${verb},'тествела́'), (${verb},'тествести́сь'),
        (${verb},'тестведо́мый'), (${verb},'тестведу́'), (${leave},'тестушёл'), (${give},'тестдал'), (${phrase},'тествели́ себя́')`);
          await tx.execute(sql`INSERT INTO dictionary_entries(lemma_id,external_id,entry) VALUES
        (${phrase},${randomUUID()},'{"excluded_forms":["тестведу себя"]}'),
        (${verb},${randomUUID()},'{"excluded_forms":["тествела"]}')`);
          await importRussianVerbPhrases(tx);
          const revision = async () =>
            (
              await tx.execute(sql`SELECT revision FROM hindi_dictionary_state WHERE language='ru'`)
            )[0];
          const before = await revision();
          expect(await importRussianVerbPhrases(tx)).toBe(0);
          expect(await revision()).toEqual(before);
          const forms = async (id: string) =>
            (
              await tx.execute<{ surface: string }>(
                sql`SELECT surface FROM lemma_forms WHERE lemma_id=${id} ORDER BY surface`,
              )
            ).map((r) => r.surface);
          expect((await forms(phrase)).sort()).toEqual(
            [
              'тестведи́те себя́',
              'тестведёшь себя́',
              'тествели́ себя́',
              'себя́ тествести́',
              'себя́ тестведу́',
              'себя́ тестведи́те',
              'себя́ тестведёшь',
            ].sort(),
          );
          expect(await forms(locked)).toEqual([]);
          expect(await forms(other)).toContain('не тестведи́те глаз');
          expect(await forms(inform)).toEqual(['тестдал знать']);
          const matches = async (gap: string, first = 'Тестведешь', last = 'себя') => {
            const tokens = [first, gap, last].map((surface, idx) => ({
              idx,
              surface,
              isWord: idx !== 1,
            }));
            const span = russianMergeSpan(tokens, 0, 2)!;
            return findRussianMerges(tx, [span]);
          };
          expect(await matches('  ')).toMatchObject([
            { lemmaId: phrase, joined: 'Тестведешь себя', surface: 'Тестведешь  себя' },
          ]);
          expect(await matches('. ')).toEqual([]);
          expect(await matches(' ', 'тестушел', 'по-английски')).toMatchObject([
            { lemmaId: quietly },
          ]);
          await tx.execute(
            sql`UPDATE lemma_forms SET quarantined_at=now() WHERE lemma_id=${verb} AND surface='тестведёшь'`,
          );
          await importRussianVerbPhrases(tx);
          expect(await matches(' ')).toEqual([]);
          expect(await forms(phrase)).toContain('тествели́ себя́');
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await client.end();
    }
  },
);
