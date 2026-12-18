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

export function catalogTitles(scope: CatalogScope, language?: LanguageCode, userId?: string) {
  const viewer = scope === 'official' ? userId : scope.ownerId;
  const visible = scope === 'official' ? sql`visibility='official'` : sql`owner_id=${scope.ownerId}`;
  return sql`
      SELECT texts.id, texts.title, texts.language, texts.source_type::text AS "sourceType",
        texts.status::text, texts.visibility::text, texts.created_at, NULL::int AS "chapterCount",
        coalesce(texts.owner_id = ${viewer ?? null}, false) AS "isOwner",
        texts.media_type AS "mediaType", texts.series_title AS "seriesTitle", texts.series_position AS "seriesPosition",
        NULL::text AS "englishTitle", NULL::text AS "romanizedTitle"
      FROM texts WHERE ${visible} AND ${NOT_A_CHAPTER_BOOK_MEMBER}
        ${language ? sql`AND language=${language}` : sql``}
      UNION ALL
      SELECT c.id,c.title,c.language,'book','',c.visibility::text,c.created_at,
        (SELECT count(*)::int FROM collection_items ci WHERE ci.collection_id=c.id),
        coalesce(c.owner_id = ${viewer ?? null}, false), c.media_type, c.series_title, c.series_position,
        c.english_title, c.romanized_title
      FROM collections c WHERE ${visible} AND kind='chapter_book'
        ${language ? sql`AND language=${language}` : sql``}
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
