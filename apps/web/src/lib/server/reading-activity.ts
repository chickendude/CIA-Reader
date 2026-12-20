import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { LanguageCode } from '@ciareader/shared-types';
import { db } from './db/index.js';
import { requireReadableText, ProgressNotAccessibleError } from './texts/progress.js';

export function validTimeZone(zone: string) {
  try {
    return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(zone)
      && Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }));
  } catch {
    return false;
  }
}

const index = z.number().int().min(0).max(2_147_483_646);
export const readingReport = z.object({
  textId: z.string().uuid(),
  timeZone: z.string().max(100).refine(validTimeZone),
  start: z.number().int().positive(),
  end: z.number().int().positive(),
  passages: z.array(z.object({
    chapterIdx: index,
    first: index,
    last: index,
  }).refine(p => p.last >= p.first && p.last - p.first <= 20_000)).max(100),
}).refine(({ start, end }) =>
  end > start && end - start <= 120_000 && start >= Date.now() - 86_400_000 && end <= Date.now() + 60_000,
);

export async function recordReading(userId: string, report: z.infer<typeof readingReport>) {
  const { textId, timeZone, passages } = report;
  const text = await requireReadableText(userId, textId);
  if (text.status !== 'ready') throw new ProgressNotAccessibleError();
  const start = new Date(report.start).toISOString();
  const end = new Date(report.end).toISOString();
  await db.transaction(async (tx) => {
    // Split at local midnight. The upsert also locks each day until its word totals are saved.
    await tx.execute(sql`
      WITH bounds AS (
        SELECT ${start}::timestamptz AS a, ${end}::timestamptz AS b, ${timeZone}::text AS zone
      )
      INSERT INTO user_reading_days (user_id, language, day, active)
      SELECT ${userId}, ${text.language}, d::date,
        tstzmultirange(tstzrange(a,b) * tstzrange(d AT TIME ZONE zone, (d + interval '1 day') AT TIME ZONE zone))
      FROM bounds, generate_series(
        date_trunc('day', a AT TIME ZONE zone),
        date_trunc('day', (b - interval '1 millisecond') AT TIME ZONE zone), interval '1 day'
      ) d
      ORDER BY d
      ON CONFLICT (user_id, language, day) DO UPDATE
      SET active = user_reading_days.active + EXCLUDED.active
    `);
    if (!passages.length) return;

    // Count source words, including repetitions, only in newly covered token ranges.
    await tx.execute(sql`
      WITH incoming AS (
        SELECT c.id AS chapter_id, range_agg(int4range(p.first, p.last, '[]')) AS positions,
          ((${end}::timestamptz - interval '1 millisecond') AT TIME ZONE ${timeZone})::date AS day
        FROM jsonb_to_recordset(${JSON.stringify(passages)}::jsonb)
          AS p("chapterIdx" integer, first integer, last integer)
        JOIN text_chapters c ON c.text_id = ${textId} AND c.idx = p."chapterIdx"
        GROUP BY c.id
      ), fresh AS (
        SELECT i.chapter_id, i.positions - coalesce(r.positions, '{}'::int4multirange) AS positions
        FROM incoming i LEFT JOIN user_reading_passages r
          ON r.user_id = ${userId} AND r.day = i.day AND r.chapter_id = i.chapter_id
      ), saved AS (
        INSERT INTO user_reading_passages (user_id, day, chapter_id, positions)
        SELECT ${userId}, day, chapter_id, positions FROM incoming
        ON CONFLICT (user_id, day, chapter_id) DO UPDATE
        SET positions = user_reading_passages.positions + EXCLUDED.positions
      )
      UPDATE user_reading_days SET words_read = words_read + (
        SELECT count(*) FROM fresh f CROSS JOIN LATERAL unnest(f.positions) span
        JOIN text_tokens t ON t.chapter_id = f.chapter_id AND t.idx >= lower(span) AND t.idx < upper(span)
        WHERE t.is_word
      )
      WHERE user_id = ${userId} AND language = ${text.language} AND day = (SELECT day FROM incoming LIMIT 1)
    `);
  });
}

export async function dailyActivity(userId: string, language: LanguageCode, timeZone: string) {
  return Array.from(await db.execute<{
    day: string;
    words: number;
    milliseconds: number;
    change: number;
  }>(sql`
    WITH vocabulary AS (
      SELECT (changed_at AT TIME ZONE ${timeZone})::date AS day, sum(delta)::int AS change
      FROM user_known_word_changes WHERE user_id = ${userId} AND language = ${language}
      GROUP BY 1
    ), reading AS (
      SELECT day, words_read,
        (SELECT sum(extract(epoch FROM upper(span) - lower(span)) * 1000)::int
          FROM unnest(active) span) AS ms
      FROM user_reading_days WHERE user_id = ${userId} AND language = ${language}
    )
    SELECT day::text, coalesce(words_read, 0) AS words, coalesce(ms, 0) AS milliseconds,
      coalesce(change, 0) AS change
    FROM reading FULL JOIN vocabulary USING (day)
    ORDER BY day DESC
  `));
}
