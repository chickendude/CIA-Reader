import { mediaFilter, type Media, type MediaFilter, type MediaType } from '../../library/media.js';
import { catalogTitles, catalogEntries, NOT_A_CHAPTER_BOOK_MEMBER, type CatalogScope } from './official-catalog.js';
import { cachedBookScores, ensureReaderCoverage } from './reader-coverage.js';
import { groupWordStats, scoreBookEntries, unparsedWordCounts, type BookWordStats } from './book-stats.js';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { db, schema } from '../db/index.js';
import type { Text, User } from '../db/schema.js';
import type { LanguageCode } from '@ciareader/shared-types';
import { estimatedComprehensionForTexts } from '../learning-stats.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** Card-shaped projection — what the library renders per row. The
 * full row would carry chapter bodies through the loader, which we
 * don't need on the index. */
export type LibraryCard = {
  id: string;
  title: string;
  language: string;
  sourceType: string;
  status: string;
  visibility: string;
  createdAt: Date;
  /** Estimated comprehension for `viewer` (0–100 int), or null when
   *  the text has no tokens yet (worker hasn't run) so the UI can show
   *  a dash rather than 0%. Always null for the unauthenticated
   *  official listing — there's no viewer to score against. */
  estimatedComprehensionPct: number | null;
  /** The viewer's reading progress through this text, 0–100. 0 when unread or
   *  for anonymous/official listings. */
  progressPct: number;
};

export type ListPage = {
  cards: LibraryCard[];
  totalCount: number;
  limit: number;
  offset: number;
};

function projectCard(
  row: Text,
  estimatedComprehensionPct: number | null = null,
  progressPct = 0,
): LibraryCard {
  return {
    id: row.id,
    title: row.title,
    language: row.language,
    sourceType: row.sourceType,
    status: row.status,
    visibility: row.visibility,
    createdAt: row.createdAt,
    estimatedComprehensionPct,
    progressPct: Math.round(progressPct),
  };
}

/** The viewer's reading progress (pct_read, 0–100) for the given text ids. */
export async function progressByText(
  userId: string,
  textIds: string[],
): Promise<Map<string, number>> {
  if (textIds.length === 0) return new Map();
  const rows = (await db
    .select({
      textId: schema.userTextProgress.textId,
      pctRead: schema.userTextProgress.pctRead,
    })
    .from(schema.userTextProgress)
    .where(
      and(
        eq(schema.userTextProgress.userId, userId),
        inArray(schema.userTextProgress.textId, textIds),
      ),
    )) as Array<{ textId: string; pctRead: number }>;
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.textId, r.pctRead);
  return m;
}

function clampPage(opts: { limit?: number; offset?: number }): {
  limit: number;
  offset: number;
} {
  const limit = Math.min(
    Math.max(opts.limit ?? DEFAULT_PAGE_SIZE, 1),
    MAX_PAGE_SIZE,
  );
  const offset = Math.max(opts.offset ?? 0, 0);
  return { limit, offset };
}

export type LibraryGridCard = Pick<LibraryCard,
  'id' | 'title' | 'language' | 'sourceType' | 'status' | 'visibility'
> & Partial<Media> & {
  englishTitle?: string | null;
  romanizedTitle?: string | null;
  chapterCount?: number | null;
  progressPct?: number;
  isOwner?: boolean;
  personalTextId?: string | null;
  officialSource?: { id: string; title: string } | null;
};

// A personal copy can be renamed independently of the published title.
function officialSource(textId: SQL, userId: string) {
  return sql`(
    SELECT jsonb_build_object('id', source.id, 'title', source.title)
    FROM official_text_copies copy JOIN texts source ON source.id = copy.source_text_id
    WHERE copy.text_id = ${textId} AND copy.user_id = ${userId} AND source.visibility = 'official'
  )`;
}

function titleMatches(query: string) {
  return sql`(strpos(lower(title), lower(${query})) > 0
    OR strpos(lower("englishTitle"), lower(${query})) > 0
    OR strpos(lower("romanizedTitle"), lower(${query})) > 0)`;
}

function mediaConditions(opts: MediaFilter) {
  return sql`WHERE true
    ${opts.mediaType ? sql`AND "mediaType" = ${opts.mediaType}` : sql``}
    ${opts.series ? sql`AND lower("seriesTitle") = lower(${opts.series})` : sql``}
    ${opts.query ? sql`AND (${titleMatches(opts.query)}
      OR strpos(lower("seriesTitle"), lower(${opts.query})) > 0)` : sql``}`;
}

type SeriesOptions = MediaFilter & {
  sort?: CoverageSort;
  direction?: SortDirection;
  language?: LanguageCode; limit: number; offset: number; userId?: string;
};

export type SeriesPart = {
  id: string;
  title: string;
  position: number;
  collection: boolean;
  visibility: string;
  textIds: string[];
  pending: boolean;
  failed: boolean;
};

type Group = {
  seriesTitle: string;
  language: LanguageCode;
  mediaType: MediaType;
  parts: SeriesPart[];
};

export type SeriesCard = Omit<Group, 'parts'> & {
  count: number;
  titles: string[];
  ready: number;
  failed: number;
  stats: BookWordStats | null;
};

// Search and paginate series before expanding chapter books. A matching volume
// selects the entire group, including volumes outside the current titles page.
export async function seriesGroups(opts: SeriesOptions, scope: CatalogScope) {
  const { limit, offset } = clampPage(opts);
  const direction = sortDirection(opts.sort ?? 'title', opts.direction);
  const order = sql`${opts.sort === 'recent' ? sql`created_at ${direction},` : sql``}
    lower("seriesTitle") ${direction}, language, "mediaType"`;
  const [result] = await db.execute<{ total: number; cards: Group[] }>(sql`
    WITH items AS MATERIALIZED (
      SELECT * FROM (${catalogTitles(scope, opts.language)}) catalog
      WHERE "seriesTitle" IS NOT NULL
        ${opts.mediaType ? sql`AND "mediaType" = ${opts.mediaType}` : sql``}
        ${opts.series ? sql`AND lower("seriesTitle")=lower(${opts.series})` : sql``}
    ), grouped AS (
      SELECT min("seriesTitle") AS "seriesTitle", language, "mediaType", max(created_at) AS created_at
      FROM items GROUP BY language, "mediaType", lower("seriesTitle")
      ${opts.query ? sql`HAVING bool_or(${titleMatches(opts.query)}
        OR strpos(lower("seriesTitle"),lower(${opts.query})) > 0)` : sql``}
    ), page AS (
      SELECT * FROM grouped ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}
    ), expanded AS (
      SELECT p.*, jsonb_agg(jsonb_build_object(
        'id', i.id, 'title', i.title, 'position', i."seriesPosition",
        'visibility', i.visibility, 'collection', i."chapterCount" IS NOT NULL,
        'textIds', CASE WHEN i."chapterCount" IS NULL THEN ARRAY[i.id] ELSE coalesce(ch.ids,'{}') END,
        'pending', i.status IN ('pending','processing') OR coalesce(ch.pending,false),
        'failed', i.status='failed' OR coalesce(ch.failed,false)
      ) ORDER BY i."seriesPosition", i.title, i.id) AS parts
      FROM page p JOIN items i ON i.language=p.language AND i."mediaType"=p."mediaType"
        AND lower(i."seriesTitle")=lower(p."seriesTitle")
      LEFT JOIN LATERAL (
        SELECT array_agg(t.id ORDER BY ci.position) AS ids,
          bool_or(t.status IN ('pending','processing')) AS pending, bool_or(t.status='failed') AS failed
        FROM collection_items ci JOIN texts t ON t.id=ci.text_id
        WHERE i."chapterCount" IS NOT NULL AND ci.collection_id=i.id
          AND (t.visibility='official' ${scope !== 'official' ? sql`OR t.owner_id=${scope.ownerId}` : sql``})
      ) ch ON true
      GROUP BY p."seriesTitle",p.language,p."mediaType",p.created_at
    )
    SELECT (SELECT count(*)::int FROM grouped) AS total,
      coalesce(jsonb_agg(to_jsonb(expanded) - 'created_at' ORDER BY ${order}),'[]'::jsonb) AS cards FROM expanded
  `);
  return { cards: result?.cards ?? [], totalCount: result?.total ?? 0, limit, offset };
}

export function seriesMembers(parts: Pick<SeriesPart, 'pending' | 'failed' | 'textIds'>[]) {
  const ready = parts.filter(p => !p.pending && !p.failed);
  return {
    ready: ready.length,
    failed: parts.filter(p => p.failed).length,
    textIds: [...new Set(ready.flatMap(p => p.textIds))],
  };
}

export async function listSeries(opts: SeriesOptions, scope: CatalogScope = 'official') {
  const page = await seriesGroups(opts, scope);
  const groups = page.cards.map(({ parts, ...group }) => ({
    ...group, count: parts.length, titles: parts.slice(0, 3).map(part => part.title), ...seriesMembers(parts),
  }));
  const stats = await groupWordStats(groups.map(g => g.textIds), scope === 'official' ? opts.userId : scope.ownerId);
  const cards: SeriesCard[] = groups.map(({ seriesTitle, mediaType, language, count, ready, failed, titles }, i) => ({
    seriesTitle, mediaType, language, count, ready, failed, titles, stats: stats[i] ?? null,
  }));
  return { ...page, cards };
}

/** Rank books and standalone texts together before taking a page. */
export async function listPersonalLibrary(
  viewer: Pick<User, 'id'>,
  opts: { limit?: number; offset?: number; language?: LanguageCode; query?: string },
) {
  const { limit, offset } = clampPage(opts);
  const language = opts.language;
  const rows = await db.execute<{ total: number; cards: LibraryGridCard[] }>(sql`
    WITH items AS (
      SELECT texts.id, texts.title, texts.language, texts.visibility::text, texts.source_type::text AS "sourceType",
             texts.status::text, NULL::int AS "chapterCount", coalesce(p.pct_read, 0) AS "progressPct", texts.created_at,
             coalesce(p.last_opened_at, p.updated_at) AS opened,
             NULL::text AS "englishTitle", NULL::text AS "romanizedTitle",
             texts.media_type AS "mediaType", texts.series_title AS "seriesTitle", texts.series_position AS "seriesPosition"
      FROM texts LEFT JOIN user_text_progress p ON p.text_id = texts.id AND p.user_id = ${viewer.id}
      WHERE texts.owner_id = ${viewer.id} AND ${NOT_A_CHAPTER_BOOK_MEMBER}
        ${language ? sql`AND texts.language = ${language}` : sql``}
      UNION ALL
      SELECT c.id, c.title, c.language, c.visibility::text, 'book', '', count(ci.text_id)::int, NULL,
             c.created_at, max(coalesce(p.last_opened_at, p.updated_at)), c.english_title, c.romanized_title,
             c.media_type, c.series_title, c.series_position
      FROM collections c LEFT JOIN collection_items ci ON ci.collection_id = c.id
      LEFT JOIN user_text_progress p ON p.text_id = ci.text_id AND p.user_id = ${viewer.id}
      WHERE c.owner_id = ${viewer.id} AND c.kind = 'chapter_book'
        ${language ? sql`AND c.language = ${language}` : sql``}
      GROUP BY c.id
    ), matches AS (
      SELECT * FROM items
      ${opts.query ? sql`WHERE ${titleMatches(opts.query)}` : sql``}
    ), page AS (
      SELECT * FROM matches ORDER BY opened DESC NULLS LAST, created_at DESC, id
      LIMIT ${limit} OFFSET ${offset}
    )
    SELECT (SELECT count(*)::int FROM matches) AS total,
      coalesce(jsonb_agg((to_jsonb(page) - 'opened' - 'created_at') ||
        jsonb_build_object('officialSource', ${officialSource(sql`page.id`, viewer.id)})
        ORDER BY opened DESC NULLS LAST, created_at DESC, id), '[]'::jsonb) AS cards
    FROM page
  `);
  return { cards: rows[0]?.cards ?? [], totalCount: rows[0]?.total ?? 0, limit, offset };
}

/**
 * The user's own imports, newest first.
 */
export async function listOwnedTexts(
  viewer: Pick<User, 'id'>,
  opts: { limit?: number; offset?: number; language?: LanguageCode } = {},
): Promise<ListPage> {
  const { limit, offset } = clampPage(opts);
  const conditions = [eq(schema.texts.ownerId, viewer.id), NOT_A_CHAPTER_BOOK_MEMBER];
  if (opts.language) {
    conditions.push(eq(schema.texts.language, opts.language));
  }
  const where = and(...conditions);

  const countRows = (await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.texts)
    .where(where)) as Array<{ count: number }>;
  const count = countRows[0]?.count ?? 0;

  const rows = (await db
    .select()
    .from(schema.texts)
    .where(where)
    .orderBy(desc(schema.texts.createdAt), schema.texts.id)
    .limit(limit)
    .offset(offset)) as Text[];

  const pageIds = rows.map((r) => r.id);
  const progress = await progressByText(viewer.id, pageIds);
  const comprehension = pageIds.length
    ? await estimatedComprehensionForTexts(viewer.id, pageIds)
    : new Map<string, number | null>();
  return {
    cards: rows.map((r) =>
      projectCard(r, comprehension.get(r.id) ?? null, progress.get(r.id) ?? 0),
    ),
    totalCount: count,
    limit,
    offset,
  };
}

export async function listSharedTexts(
  viewer: Pick<User, 'id'>,
  opts: { limit?: number; offset?: number; language?: LanguageCode } = {},
): Promise<ListPage> {
  const { limit, offset } = clampPage(opts);
  // Find the set of text ids visible to the viewer through sharing.
  const idsRows = (await db.execute(sql<{ id: string }>`
    SELECT DISTINCT id FROM (
      SELECT text_id AS id FROM text_shares
       WHERE shared_with_user_id = ${viewer.id}
      UNION
      SELECT tgs.text_id AS id
        FROM text_group_shares tgs
        INNER JOIN group_memberships gm ON gm.group_id = tgs.group_id
       WHERE gm.user_id = ${viewer.id}
    ) AS shared_ids
  `)) as unknown as Array<{ id: string }> | { rows: Array<{ id: string }> };
  const ids = (Array.isArray(idsRows) ? idsRows : (idsRows.rows ?? [])).map(
    (r) => r.id,
  );
  if (ids.length === 0) {
    return { cards: [], totalCount: 0, limit, offset };
  }

  const conditions = [
    sql`${schema.texts.id} IN (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})`,
    sql`${schema.texts.ownerId} IS DISTINCT FROM ${viewer.id}`,
    NOT_A_CHAPTER_BOOK_MEMBER,
  ];
  if (opts.language) {
    conditions.push(eq(schema.texts.language, opts.language));
  }
  const where = and(...conditions);

  const countRows = (await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.texts)
    .where(where)) as Array<{ count: number }>;
  const count = countRows[0]?.count ?? 0;

  const rows = (await db
    .select()
    .from(schema.texts)
    .where(where)
    .orderBy(desc(schema.texts.createdAt), schema.texts.id)
    .limit(limit)
    .offset(offset)) as Text[];

  const pageIds = rows.map((r) => r.id);
  const progress = await progressByText(viewer.id, pageIds);
  const comprehension = pageIds.length
    ? await estimatedComprehensionForTexts(viewer.id, pageIds)
    : new Map<string, number | null>();
  return {
    cards: rows.map((r) =>
      projectCard(r, comprehension.get(r.id) ?? null, progress.get(r.id) ?? 0),
    ),
    totalCount: count,
    limit,
    offset,
  };
}

/**
 * Officially published texts, optionally filtered by language. Public —
 * the loader does not require an authenticated viewer. The public
 * `/library` tab + the unauth `/library/official` route both consume
 * this.
 */
export async function listOfficialTexts(
  opts: { limit?: number; offset?: number; language?: LanguageCode } = {},
): Promise<ListPage> {
  const { limit, offset } = clampPage(opts);
  const conditions = [eq(schema.texts.visibility, 'official'), NOT_A_CHAPTER_BOOK_MEMBER];
  if (opts.language) {
    conditions.push(eq(schema.texts.language, opts.language));
  }
  const where = and(...conditions);

  const countRows = (await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.texts)
    .where(where)) as Array<{ count: number }>;
  const count = countRows[0]?.count ?? 0;

  const rows = (await db
    .select()
    .from(schema.texts)
    .where(where)
    .orderBy(desc(schema.texts.createdAt), schema.texts.id)
    .limit(limit)
    .offset(offset)) as Text[];

  // Official listing is unauthenticated — no viewer to score against, so
  // comprehension stays null and progress 0.
  return {
    cards: rows.map((r) => projectCard(r)),
    totalCount: count,
    limit,
    offset,
  };
}

export type CoverageSort = 'reading' | 'unique' | 'recent' | 'title' | 'position';
export type SortDirection = 'asc' | 'desc';

function defaultDirection(sort: CoverageSort): SortDirection {
  return sort === 'title' || sort === 'position' ? 'asc' : 'desc';
}

function sortDirection(sort: CoverageSort, direction = defaultDirection(sort)) {
  return direction === 'asc' ? sql`ASC` : sql`DESC`;
}

export function catalogParams(url: URL, userId?: string) {
  const filters = mediaFilter(url);
  const grouped = !filters.series && url.searchParams.get('view') === 'series';
  const requested = url.searchParams.get('sort');
  let sort: CoverageSort;
  if (requested === 'title' || requested === 'recent') sort = requested;
  else if (grouped) sort = 'title';
  else if (userId && (requested === 'reading' || requested === 'unique')) sort = requested;
  else if (filters.series) sort = 'position';
  else sort = userId ? 'reading' : 'recent';
  const dir = url.searchParams.get('dir');
  const direction = dir === 'asc' || dir === 'desc' ? dir : defaultDirection(sort);
  return { filters, grouped, sort, direction };
}

type CatalogOptions = MediaFilter & {
  language?: LanguageCode; sort: CoverageSort; direction?: SortDirection; limit: number; offset: number;
};

function titleOrder({ sort, direction }: CatalogOptions) {
  const order = sortDirection(sort, direction);
  switch (sort) {
    case 'position': return sql`"seriesPosition" ${order}, title, id`;
    case 'title': return sql`lower(title) ${order}, id`;
    case 'recent': return sql`created_at ${order}, lower(title), id`;
    case 'reading': return sql`learning_ratio ${order} NULLS LAST, title, id`;
    case 'unique': return sql`unique_ratio ${order} NULLS LAST, title, id`;
  }
}

export function listOfficialBooks(opts: CatalogOptions & { userId?: string }) {
  return listCatalogBooks('official', opts, opts.userId);
}

export function listPersonalCatalog(ownerId: string, opts: CatalogOptions) {
  return listCatalogBooks({ ownerId }, opts, ownerId);
}

async function listCatalogBooks(scope: CatalogScope, opts: CatalogOptions, userId?: string) {
  type Card = LibraryGridCard & { stats: BookWordStats | null };
  const { limit, offset } = clampPage(opts);
  const pageBeforeScoring = opts.sort !== 'reading' && opts.sort !== 'unique';
  const order = titleOrder(opts);
  // Only published titles are in the shared coverage cache.
  const cached = scope === 'official' && userId;
  const hasIgnores = cached ? await ensureReaderCoverage(cached) : Boolean(userId);
  const rows = await db.execute<{ cards: Card[]; total: number }>(sql`
    WITH catalog AS (
      SELECT * FROM (${catalogTitles(scope, opts.language, userId)}) visible ${mediaConditions(opts)}
    ), candidates AS (
      SELECT * FROM catalog
      ${pageBeforeScoring ? sql`ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}` : sql``}
    ), scores AS (
      ${cached ? cachedBookScores(cached, hasIgnores) : sql`
        WITH entries AS (${catalogEntries(userId)}) ${scoreBookEntries(userId)}
      `}
    ), selected AS MATERIALIZED (
      SELECT c.*,s.learning_ratio,s.unique_ratio,
        CASE WHEN s.id IS NOT NULL THEN jsonb_build_object(
          'words', s.words, 'uniqueWords', s."uniqueWords", 'unresolved', s.unresolved,
          'knownWords', s."knownWords", 'learningWords', s."learningWords",
          'knownHeadwords', s."knownHeadwords", 'learningHeadwords', s."learningHeadwords",
          'knownPct', round(100*s.reading_ratio,1), 'learningPct', round(100*s.learning_ratio,1),
          'uniquePct', round(100*s.unique_ratio,1)) END AS base_stats
      FROM candidates c LEFT JOIN scores s USING(id)
      ORDER BY ${order} LIMIT ${limit} OFFSET ${pageBeforeScoring ? 0 : offset}
    ), members AS (
      SELECT id, id AS text_id FROM selected WHERE "chapterCount" IS NULL AND base_stats IS NOT NULL
      UNION ALL
      SELECT c.id, ci.text_id FROM selected c JOIN collection_items ci ON ci.collection_id=c.id
      WHERE c."chapterCount" IS NOT NULL AND c.base_stats IS NOT NULL
    ), unparsed AS (${unparsedWordCounts(hasIgnores ? userId : undefined)})
    SELECT (SELECT count(*)::int FROM catalog) AS total,
      coalesce(jsonb_agg(
        (to_jsonb(c) - 'created_at' - 'learning_ratio' - 'unique_ratio' - 'base_stats') ||
        jsonb_build_object(
          'stats', c.base_stats || jsonb_build_object('unparsedWords', coalesce(unparsed.n,0))
          ${scope !== 'official' ? sql`, 'officialSource', ${officialSource(sql`c.id`, scope.ownerId)}` : sql``}
          ${cached ? sql`, 'personalTextId', coalesce(
            (SELECT text_id FROM official_text_copies WHERE source_text_id=c.id AND user_id=${cached}),
            CASE WHEN c."isOwner" THEN c.id END
          )` : sql``}
        )
        ORDER BY ${order}), '[]') AS cards
    FROM selected c LEFT JOIN unparsed USING (id)
  `);
  return { cards: rows[0]?.cards ?? [], totalCount: rows[0]?.total ?? 0, limit, offset };
}
