import { sql } from 'drizzle-orm';
import type { ReviewLanguage } from '$lib/dictionary/context-review';
import type { MediaType } from '$lib/library/media';
import { db } from '../db';
import type { User } from '../db/schema';
import { isModerator } from '../dictionary/permissions';
import { ContextChoiceError } from './context-choices';
import { catalogTitles } from './official-catalog';
import { reprocessProgress } from './bulk-reprocess';

export type ReviewSeries = {
  title: string;
  official: boolean;
  mediaType: MediaType;
  count: number;
  textIds: string[];
};

// Chapter books store the series on the collection. Expand them in reading
// order and check each text independently, just as the review picker does.
export async function reviewSeries(actor: Pick<User, 'id' | 'role'>, language: ReviewLanguage) {
  if (!isModerator(actor)) throw new ContextChoiceError('Staff access required', 403);
  const rows = await db.execute<ReviewSeries & { owned: boolean }>(sql`
    WITH titles AS (
      SELECT * FROM (${catalogTitles('official', language, actor.id)}) published
      UNION ALL
      SELECT * FROM (${catalogTitles({ ownerId: actor.id }, language)}) personal WHERE visibility <> 'official'
    ), members AS (
      SELECT b.id, b.title, b."seriesTitle", b."mediaType", b."seriesPosition",
        b."isOwner" AND coalesce(t.owner_id=${actor.id}, false) AS owned,
        b.visibility='official' AS official, t.id AS text_id, ci.position
      FROM titles b
      LEFT JOIN collection_items ci ON b."chapterCount" IS NOT NULL AND ci.collection_id=b.id
      JOIN texts t ON t.id=coalesce(ci.text_id,b.id) AND t.language=${language}
        AND (t.visibility='official' OR (b.visibility <> 'official' AND t.owner_id=${actor.id}))
      WHERE b."seriesTitle" IS NOT NULL
    )
    SELECT min("seriesTitle") AS title, official, "mediaType", count(DISTINCT id)::int AS count,
      bool_and(owned) AS owned,
      array_agg(text_id ORDER BY "seriesPosition", title, id, position, text_id) AS "textIds"
    FROM members GROUP BY lower("seriesTitle"), official, "mediaType"
    ORDER BY min("seriesTitle"), official, "mediaType"
  `);
  return rows.map(({ owned, ...row }) => ({
    ...row, textIds: [...new Set(row.textIds)],
    reprocess: actor.role === 'admin' || owned ? reprocessProgress(row.textIds) : null,
  }));
}
