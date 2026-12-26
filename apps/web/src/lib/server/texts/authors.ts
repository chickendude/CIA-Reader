import type { LanguageCode } from '@ciareader/shared-types';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { isPrint, type Author, type MediaType } from '../../library/media.js';
import { db, schema, type DB } from '../db/index.js';

const name = z.string().trim().min(1).max(200).refine(s => !s.includes('\0'));
export const authorSchema = z.object({ name, englishName: name });

function clean(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

// The unique keys settle concurrent imports. Selecting after a conflict sees
// the winning insert without rewriting the spelling on other people's books.
export async function resolveAuthor(
  tx: Pick<DB, 'insert' | 'select'>,
  language: LanguageCode,
  type: MediaType = 'book',
  author?: Author | null,
) {
  if (!author || !isPrint(type)) return null;
  const { authors, authorNames } = schema;
  const englishName = clean(author.englishName);
  const englishKey = englishName.toLowerCase();
  const local = clean(author.name);
  const nameKey = local.toLowerCase();
  const [created] = await tx.insert(authors).values({ englishName, englishKey })
    .onConflictDoNothing().returning({ id: authors.id });
  const person = created ?? (await tx.select({ id: authors.id }).from(authors)
    .where(eq(authors.englishKey, englishKey)))[0]!;
  const [added] = await tx.insert(authorNames)
    .values({ authorId: person.id, language, name: local, nameKey })
    .onConflictDoNothing().returning({ id: authorNames.id });
  if (added) return added.id;
  const [existing] = await tx.select({ id: authorNames.id }).from(authorNames).where(and(
    eq(authorNames.authorId, person.id), eq(authorNames.language, language), eq(authorNames.nameKey, nameKey),
  ));
  return existing!.id;
}

export function bookAuthor(id: SQL) {
  return sql<Author | null>`(SELECT jsonb_build_object('name', n.name, 'englishName', a.english_name)
    FROM author_names n JOIN authors a ON a.id = n.author_id WHERE n.id = ${id})`;
}

export async function authorForBook(id: string | null) {
  if (!id) return null;
  const [row] = await db.execute<{ author: Author }>(sql`SELECT ${bookAuthor(sql`${id}`)} AS author`);
  return row?.author ?? null;
}

export async function authorChoices(userId: string, language: LanguageCode) {
  // A spelling used only on another reader's private book stays private.
  return [...await db.execute<Author>(sql`
    WITH visible AS (
      SELECT author_id, language, name FROM author_names WHERE id IN (
        SELECT author_name_id FROM texts WHERE author_name_id IS NOT NULL
          AND (owner_id = ${userId} OR visibility = 'official')
        UNION ALL
        SELECT author_name_id FROM collections WHERE author_name_id IS NOT NULL
          AND (owner_id = ${userId} OR visibility = 'official')
      )
    )
    SELECT coalesce(n.name, '') AS name, a.english_name AS "englishName"
    FROM authors a JOIN (SELECT DISTINCT author_id FROM visible) v ON v.author_id = a.id
    LEFT JOIN visible n ON n.author_id = a.id AND n.language = ${language}
    ORDER BY n.name, a.english_name
  `)];
}
