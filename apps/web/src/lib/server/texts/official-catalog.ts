import { bookAuthor } from './authors.js';
import { readerFrequencies } from './reader-frequencies';
import { sql } from 'drizzle-orm';
import type { LanguageCode } from '@ciareader/shared-types';
import { schema } from '../db/index.js';

export const NOT_A_CHAPTER_BOOK_MEMBER = sql`NOT EXISTS (
  SELECT 1 FROM collection_items ci
  INNER JOIN collections c ON c.id = ci.collection_id
  WHERE ci.text_id = ${schema.texts.id}
    AND c.kind = 'chapter_book'
)`;

export type CatalogScope = 'official' | { ownerId: string };

export function officialCatalog(language?: LanguageCode, userId?: string) {
  return catalogTitles('official', language, userId);
}

// Private snapshots from the old importer stay available for recovery. Only
// the current Official version belongs in the library while it is published.
export const NOT_A_LEGACY_COPY = sql`NOT EXISTS (
  SELECT 1 FROM official_text_copies legacy
  JOIN texts source ON source.id=legacy.source_text_id
  WHERE legacy.text_id=texts.id AND source.visibility='official' AND texts.visibility='private'
)`;

export function catalogTitles(scope: CatalogScope, language?: LanguageCode, userId?: string) {
  const personal = scope !== 'official';
  const viewer = personal ? scope.ownerId : userId;
  return sql`
      SELECT texts.id, texts.title, texts.language, texts.source_type::text AS "sourceType",
        texts.status::text, texts.visibility::text,
        ${personal ? sql`coalesce(s.saved_at, texts.created_at)` : sql`texts.created_at`} AS created_at,
        NULL::int AS "chapterCount", coalesce(texts.owner_id = ${viewer ?? null}, false) AS "isOwner",
        s.user_id IS NOT NULL AS "isSaved",
        texts.media_type AS "mediaType", texts.series_title AS "seriesTitle", texts.series_position AS "seriesPosition", texts.season,
        NULL::text AS "englishTitle", NULL::text AS "romanizedTitle",
        ${bookAuthor(sql`texts.author_name_id`)} AS author
      FROM texts LEFT JOIN library_saves s ON s.text_id=texts.id AND s.user_id=${viewer ?? null}
      WHERE ${personal ? sql`((texts.owner_id=${viewer} AND ${NOT_A_LEGACY_COPY})
          OR (texts.visibility='official' AND s.user_id IS NOT NULL))` : sql`texts.visibility='official'`}
        AND ${NOT_A_CHAPTER_BOOK_MEMBER}
        ${language ? sql`AND texts.language=${language}` : sql``}
      UNION ALL
      SELECT c.id,c.title,c.language,'book','',c.visibility::text,
        ${personal ? sql`coalesce(s.saved_at, c.created_at)` : sql`c.created_at`},
        (SELECT count(*)::int FROM collection_items ci WHERE ci.collection_id=c.id),
        coalesce(c.owner_id = ${viewer ?? null}, false), s.user_id IS NOT NULL,
        c.media_type, c.series_title, c.series_position, c.season, c.english_title, c.romanized_title,
        ${bookAuthor(sql`c.author_name_id`)}
      FROM collections c LEFT JOIN library_saves s ON s.collection_id=c.id AND s.user_id=${viewer ?? null}
      WHERE ${personal ? sql`(c.owner_id=${viewer} OR (c.visibility='official' AND s.user_id IS NOT NULL))`
        : sql`c.visibility='official'`} AND c.kind='chapter_book'
        ${language ? sql`AND c.language=${language}` : sql``}
  `;
}

// The caller supplies a candidates relation with the catalog titles to score.
export function catalogEntries(userId?: string) {
  return sql`
      SELECT c.id, f.lemma_id, f.occurrences AS n FROM candidates c
      JOIN ${readerFrequencies('book', userId)} f ON f.text_id=c.id
      WHERE c."chapterCount" IS NULL
      UNION ALL
      SELECT c.id, f.lemma_id, sum(f.occurrences) AS n FROM candidates c
      JOIN collection_items ci ON ci.collection_id=c.id
      JOIN ${readerFrequencies('book', userId)} f ON f.text_id=ci.text_id
      WHERE c."chapterCount" IS NOT NULL
      GROUP BY c.id,f.lemma_id
`;
}
