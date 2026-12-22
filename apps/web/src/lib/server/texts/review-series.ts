import { sql } from 'drizzle-orm';
import type { LanguageCode } from '@ciareader/shared-types';
import { episodeLabel, type MediaType } from '$lib/library/media';
import { db } from '../db';
import type { User } from '../db/schema';
import { isModerator } from '../dictionary/permissions';
import { ContextChoiceError } from './context-choices';
import type { SeriesPart } from './library';
import { catalogTitles } from './official-catalog';
import { reprocessProgress } from './bulk-reprocess';

type ReviewSeries = {
  title: string;
  official: boolean;
  mediaType: MediaType;
  owned: boolean;
  parts: Pick<SeriesPart, 'id' | 'title' | 'season' | 'position' | 'textIds'>[];
};

// Chapter books store the series on the collection. Expand them in reading
// order and check each text independently, just as the review picker does.
export async function reviewSeries(actor: Pick<User, 'id' | 'role'>, language: LanguageCode) {
  if (!isModerator(actor)) throw new ContextChoiceError('Staff access required', 403);
  const rows = await db.execute<ReviewSeries>(sql`
    WITH titles AS (
      SELECT * FROM (${catalogTitles('official', language, actor.id)}) published
      UNION ALL
      SELECT * FROM (${catalogTitles({ ownerId: actor.id }, language)}) personal WHERE visibility <> 'official'
    ), members AS (
      SELECT b.id, b.title, b."seriesTitle", b."mediaType", b.season, b."seriesPosition",
        b."isOwner" AND coalesce(t.owner_id=${actor.id}, false) AS owned,
        b.visibility='official' AS official, t.id AS text_id, ci.position
      FROM titles b
      LEFT JOIN collection_items ci ON b."chapterCount" IS NOT NULL AND ci.collection_id=b.id
      JOIN texts t ON t.id=coalesce(ci.text_id,b.id) AND t.language=${language}
        AND (t.visibility='official' OR (b.visibility <> 'official' AND t.owner_id=${actor.id}))
      WHERE b."seriesTitle" IS NOT NULL
    ), parts AS (
      SELECT id, title, "seriesTitle", official, "mediaType", season, "seriesPosition",
        bool_and(owned) AS owned, array_agg(text_id ORDER BY position, text_id) AS "textIds"
      FROM members GROUP BY id, title, "seriesTitle", official, "mediaType", season, "seriesPosition"
    )
    SELECT min("seriesTitle") AS title, official, "mediaType",
      bool_and(owned) AS owned,
      jsonb_agg(jsonb_build_object(
        'id', id, 'title', title, 'season', season, 'position', "seriesPosition", 'textIds', "textIds"
      ) ORDER BY season, "seriesPosition", title, id) AS parts
    FROM parts GROUP BY lower("seriesTitle"), official, "mediaType"
    ORDER BY min("seriesTitle"), official, "mediaType"
  `);
  return rows.map(({ owned, ...row }) => ({
    ...row,
    parts: row.parts.map(part => {
      const number = part.season ? episodeLabel(part.season, part.position) : '#' + part.position;
      return { ...part, label: row.title + ' / ' + number + ' ' + part.title };
    }),
    textIds: [...new Set(row.parts.flatMap(part => part.textIds))],
    canReprocess: actor.role === 'admin' || owned,
  }));
}

// Both the review page and bulk reprocessing must resolve the episode inside
// the same visible series. An invalid episode must never expand to all titles.
export function reviewSelection(groups: Awaited<ReturnType<typeof reviewSeries>>, anchor: string, episodeId: string | null) {
  const group = groups.find(g => g.textIds.includes(anchor));
  if (!group) return null;
  const episode = group.parts.find(part => part.id === episodeId);
  if (episodeId !== null && !episode) return null;
  const textIds = episode?.textIds ?? group.textIds;
  return {
    title: episode?.title ?? group.title,
    episodeId, textIds,
    parts: group.parts,
    reprocess: group.canReprocess ? reprocessProgress(textIds) : null,
  };
}
