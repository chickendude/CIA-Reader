// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supplementRussian } from './openrussian.js';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it } from 'vitest';
import { DrizzleDictionaryRepo } from '../drizzle-repo.js';
import { runDictionaryImport } from '../runner.js';
import type { KaikkiEntry } from './kaikki.js';
import { extractRussian, kaikkiRussianSource } from './kaikki-russian.js';

function noun(headword: string, gloss: string, etymology = 1): KaikkiEntry {
  return {
    lang_code: 'ru',
    word: headword.replaceAll('́', ''),
    pos: 'noun',
    etymology_number: etymology,
    forms: [{ form: headword, tags: ['canonical', 'masculine'] }],
    senses: [{ glosses: [gloss] }],
  };
}
function reference(word: string, target: string): KaikkiEntry {
  return {
    lang_code: 'ru',
    word,
    pos: 'noun',
    senses: [{ tags: ['form-of'], form_of: [{ word: target }] }],
  };
}

it('resolves references by spelling and part of speech after seeing all homographs', async () => {
  const issues: Record<string, unknown>[] = [];
  const roots = await extractRussian(
    [
      reference('замка', 'за́мок'),
      noun('за́мок', 'castle'),
      noun('замо́к', 'lock', 2),
      reference('замков', 'замок'),
      reference('ключей', 'ключ'),
      { ...noun('за́мок', 'foreign'), lang_code: 'uk' },
    ],
    (issue) => issues.push(issue),
  );
  const [castle, lock] = roots.get('NOUN:замок')!;
  expect(castle?.sourceId).not.toBe(lock?.sourceId);
  expect(castle?.forms).toEqual([{ surface: 'замка' }]);
  expect(lock?.forms).toEqual([]);
  expect(issues.map((i) => i.issue)).toEqual(['ambiguous form_of', 'unresolved form_of']);
  expect(roots.size).toBe(1);
});

it('separates counterparts from inflections and ignores old tables and artifacts', async () => {
  const roots = await extractRussian(
    [
      {
        word: 'бродить',
        lang_code: 'ru',
        pos: 'verb',
        senses: [{ glosses: ['to wander'] }],
        categories: ['Russian multidirectional verbs'],
        forms: [
          { form: 'броди́ть', tags: ['canonical', 'imperfective'] },
          { form: 'поброди́ть', tags: ['perfective'] },
          { form: 'брожу́', tags: ['first-person'] },
          { form: 'brožú', tags: ['first-person'] },
          { form: 'бродитъ', tags: ['present'] },
          { form: 'бродил¹', tags: ['past'] },
          { form: 'бродила', tags: ['dated', 'past'] },
          { form: 'ru-conj-old', source: 'conjugation', tags: ['inflection-template'] },
          { form: 'бродили', source: 'conjugation', tags: ['past'] },
        ],
      },
    ],
    () => {},
  );
  const entry = roots.get('VERB:бродить')![0]!;
  expect(entry).toMatchObject({
    headword: 'броди́ть',
    aspect: 'imperfective',
    motion: 'multidirectional',
  });
  expect(entry.forms).toEqual([{ surface: 'брожу́' }]);
  expect(entry.evidence.related).toEqual([{ word: 'поброди́ть', tags: ['perfective'] }]);
});

it('keeps explicit common gender distinct from conflicting evidence', async () => {
  const issues: unknown[] = [];
  const record = noun('колле́га', 'colleague');
  record.tags = ['animate', 'feminine'];
  const roots = await extractRussian(
    [record, { ...record, tags: [...record.tags, 'by-personal-gender'] }],
    (issue) => issues.push(issue),
  );
  const [conflict, common] = roots.get('NOUN:коллега')!;
  expect(conflict?.gender).toBeUndefined();
  expect(common).toMatchObject({ gender: 'common', animacy: 'animate' });
  expect(issues).toHaveLength(1);
});

it('keeps participle declensions under the explicit verb and never attaches an obsolete form', async () => {
  const roots = await extractRussian(
    [
      {
        lang_code: 'ru',
        word: 'сделанный',
        pos: 'verb',
        senses: [{ tags: ['participle', 'form-of'], form_of: [{ word: 'сделать' }] }],
        forms: [
          { form: 'сде́лан', tags: ['short-form'] },
          { form: 'сделанъ', tags: ['obsolete'] },
        ],
      },
      { lang_code: 'ru', word: 'сделать', pos: 'verb', senses: [{ glosses: ['to do'] }] },
    ],
    () => {},
  );
  expect(roots.get('VERB:сделать')![0]!.forms).toEqual([
    { surface: 'сделанный' },
    { surface: 'сде́лан' },
  ]);
  expect(roots.size).toBe(1);
});

it('adds ranked OpenRussian gaps with attribution and avoids uncertain homographs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'russian-test-'));
  try {
    const roots = await extractRussian(
      [noun('парко́вщик', 'valet'), noun('за́мок', 'castle'), noun('замо́к', 'lock', 2)],
      () => {},
    );
    const path = join(dir, 'open.jsonl');
    const words = [
      { id: '1', word: 'парковщик', accented: "парко'вщик", forms: { парко́вщика: '11' } },
      { id: '2', word: 'замок', forms: { замки: '12' } },
      { id: '3', word: 'снегопад', accented: "снегопа'д", forms: { снегопада: '13' } },
    ];
    await writeFile(
      path,
      words
        .map((row) =>
          JSON.stringify({
            pos: 'noun',
            rank: '20',
            meanings: [[1, 'example', '21']],
            ...row,
          }),
        )
        .join('\n'),
    );
    await supplementRussian(roots, path, () => {});
    expect(roots.get('NOUN:парковщик')![0]).toMatchObject({
      glossDefault: 'valet',
      forms: [{ surface: 'парко́вщика' }],
      evidence: { openrussian: { id: '1' } },
    });
    expect(roots.get('NOUN:замок')!.flatMap((e) => e.forms)).toEqual([]);
    expect(roots.get('NOUN:снегопад')![0]).toMatchObject({
      sourceId: 'openrussian:3',
      sourceAttribution: expect.stringContaining('OpenRussian'),
    });
  } finally {
    await rm(dir, { recursive: true });
  }
});

const url = process.env.DICTIONARY_TEST_DATABASE_URL;
it.skipIf(!url)(
  'reimports stable identities and protects curated entries, translations and forms',
  async () => {
    if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
      throw new Error('Use a local test database');
    const client = postgres(url, { max: 1 });
    const rollback = new Error('rollback import fixture');
    try {
      await expect(
        drizzle(client).transaction(async (tx) => {
          const repo = new DrizzleDictionaryRepo(tx);
          const marker = randomUUID();
          const load = async (meaning: string) => {
            const roots = await extractRussian(
              [
                noun('тестза́мок', meaning),
                noun('тестзамо́к', 'lock', 2),
                reference('тестзамка', 'тестза́мок'),
              ],
              () => {},
            );
            const records = roots.get('NOUN:тестзамок')!;
            for (const entry of records) entry.sourceId += marker;
            return runDictionaryImport(repo, { ...kaikkiRussianSource, entries: () => records });
          };
          expect(await load('castle')).toMatchObject({ lemmasCreated: 2, formsCreated: 1 });
          expect(await load('castle')).toMatchObject({
            lemmasCreated: 0,
            formsCreated: 0,
            translationsCreated: 0,
          });
          expect(await load('fortress')).toMatchObject({
            lemmasUpdated: 1,
            translationsUpdated: 1,
          });
          await tx.execute(
            sql`UPDATE lemmas SET curator_locked=true WHERE source_id LIKE ${'%' + marker}`,
          );
          expect(await load('overwrite')).toMatchObject({ lemmasSkippedCuratorLocked: 2 });
          const rows = await tx.execute(sql`SELECT l.gloss_default, t.body, f.surface FROM lemmas l
        JOIN translations t ON t.target_id=l.id JOIN lemma_forms f ON f.lemma_id=l.id
        WHERE l.source_id LIKE ${'%' + marker}`);
          expect([...rows]).toEqual([
            { gloss_default: 'fortress', body: 'fortress', surface: 'тестзамка' },
          ]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await client.end();
    }
  },
);
