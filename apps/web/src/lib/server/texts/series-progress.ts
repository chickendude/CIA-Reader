import { inArray, sql } from 'drizzle-orm';
import { bookProgressPct } from '../collections.js';
import { db, schema } from '../db/index.js';
import type { SeriesPart } from './library.js';

type Chapter = {
  id: string;
  title: string;
  activity: number | null;
  pctRead: number;
  tokens: number;
  staffOnly: boolean;
};

export type SeriesPosition = {
  title: string;
  number: number;
  season: number | null;
  textId: string;
  staffOnly: boolean;
  percent: number;
};

function readingPosition(parts: SeriesPart[], chapters: Map<string, Chapter>): SeriesPosition | null {
  const ordered = parts.flatMap(part => part.textIds.map((id, index) => ({ part, index, id })));
  if (!ordered.length) return null;
  // Start at the first saved or owned title until reading activity takes over.
  let current = Math.max(0, ordered.findIndex(item => item.part.inLibrary));
  let latest = 0;
  for (const [i, item] of ordered.entries()) {
    const activity = chapters.get(item.id)?.activity ?? 0;
    if (activity > latest) {
      current = i;
      latest = activity;
    }
  }
  // Only advance on an explicit completion, never on a rounded percentage.
  while (current + 1 < ordered.length && chapters.get(ordered[current]!.id)?.pctRead === 100) current++;
  const { part, index, id } = ordered[current]!;
  const chapter = chapters.get(id);
  if (!chapter || part.pending || part.failed) return null;
  const finished = current === ordered.length - 1 && chapter.pctRead === 100;
  const pct = part.collection
    ? bookProgressPct(part.textIds.map((textId, position) => ({
        position, tokens: chapters.get(textId)?.tokens ?? 0,
      })), { position: index, pctRead: chapter.pctRead })
    : Math.round(chapter.pctRead);
  return {
    title: chapter.title, number: part.position, season: part.season, textId: id, staffOnly: chapter.staffOnly,
    percent: finished ? 100 : Math.min(99, pct),
  };
}

export async function seriesReadingPositions(userId: string, groups: { parts: SeriesPart[] }[]) {
  const ids = groups.flatMap(group => group.parts.flatMap(part => part.textIds));
  if (!ids.length) return [];
  const rows = await db.execute<Chapter>(sql`
    SELECT texts.id, texts.title, texts.staff_only AS "staffOnly", coalesce(p.pct_read, 0) AS "pctRead",
      extract(epoch FROM greatest(p.updated_at, p.last_opened_at))::float8 AS activity,
      coalesce((SELECT sum(token_count) FROM text_chapters WHERE text_id=texts.id), 0)::int AS tokens
    FROM texts LEFT JOIN user_text_progress p ON p.text_id=texts.id AND p.user_id=${userId}
    WHERE ${inArray(schema.texts.id, ids)}
  `);
  const chapters = new Map(rows.map(row => [row.id, row]));
  return groups.map(group => readingPosition(group.parts, chapters));
}
