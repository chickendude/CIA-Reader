import { bookAuthor } from './authors.js';
import { mediaFilter, supportsSeasons, type Media, type MediaFilter, type MediaType } from '../../library/media.js';
import { seriesReadingPositions, type SeriesPosition } from './series-progress.js';
import { reprocessProgress } from './bulk-reprocess.js';
import { catalogTitles, catalogEntries, officialCatalog, NOT_A_LEGACY_COPY, NOT_A_CHAPTER_BOOK_MEMBER, type CatalogScope } from './official-catalog.js';
import { cachedBookScores, ensureReaderCoverage } from './reader-coverage.js';
import { groupWordStats, scoreBookEntries, unparsedWordCounts, type BookWordStats } from './book-stats.js';
import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';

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
  author?: Media['author'];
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
  row: Text & Pick<Media, 'author'>,
  estimatedComprehensionPct: number | null = null,
  progressPct = 0,
): LibraryCard {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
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
  isSaved?: boolean;
};

function titleMatches(query: string) {
  return sql`(strpos(lower(title), lower(${query})) > 0
    OR strpos(lower("englishTitle"), lower(${query})) > 0
    OR strpos(lower("romanizedTitle"), lower(${query})) > 0
    OR strpos(lower(author->>'name'), lower(${query})) > 0
    OR strpos(lower(author->>'englishName'), lower(${query})) > 0)`;
}

function mediaConditions(opts: MediaFilter) {
  return sql`WHERE true
    ${opts.mediaType ? sql`AND "mediaType" = ${opts.mediaType}` : sql``}
    ${opts.series ? sql`AND lower("seriesTitle") = lower(${opts.series})` : sql``}
    ${opts.query ? sql`AND (${titleMatches(opts.query)}
      OR strpos(lower("seriesTitle"), lower(${opts.query})) > 0)` : sql``}`;
}

type SeriesOptions = MediaFilter & {
  role?: User['role'];
  sort?: CoverageSort;
  direction?: SortDirection;
  language?: LanguageCode; limit: number; offset: number; userId?: string;
};

export type SeriesPart = {
  id: string;
  title: string;
  position: number;
  season: number | null;
  collection: boolean;
  visibility: string;
  textIds: string[];
  pending: boolean;
  failed: boolean;
  inLibrary: boolean;
};

type Group = {
  owned: boolean;
  seriesTitle: string;
  language: LanguageCode;
  mediaType: MediaType;
  parts: SeriesPart[];
};

export type SeriesCard = Omit<Group, 'parts' | 'owned'> & {
  reprocess: ReturnType<typeof reprocessProgress> | null;
  inLibrary: boolean;
  reading: SeriesPosition | null;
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
  const viewer = scope === 'official' ? opts.userId : scope.ownerId;
  // One saved official title brings its whole series into this view. A private
  // series with the same name must not pull in official titles on its own.
  const remaining = scope === 'official' ? sql`` : sql`
    UNION ALL
    SELECT o.* FROM (${officialCatalog(opts.language, scope.ownerId)}) o
    WHERE NOT o."isOwner" AND NOT o."isSaved" AND EXISTS (
      SELECT FROM selected s WHERE s.visibility='official'
        AND s.language=o.language AND s."mediaType"=o."mediaType"
        AND lower(s."seriesTitle")=lower(o."seriesTitle")
    )`;
  const direction = sortDirection(opts.sort ?? 'title', opts.direction);
  const order = sql`${opts.sort === 'recent' ? sql`created_at ${direction},` : sql``}
    lower("seriesTitle") ${direction}, language, "mediaType"`;
  const [result] = await db.execute<{ total: number; cards: Group[] }>(sql`
    WITH selected AS (
      SELECT * FROM (${catalogTitles(scope, opts.language, opts.userId)}) catalog
      WHERE "seriesTitle" IS NOT NULL
        ${opts.mediaType ? sql`AND "mediaType" = ${opts.mediaType}` : sql``}
        ${opts.series ? sql`AND lower("seriesTitle")=lower(${opts.series})` : sql``}
    ), items AS MATERIALIZED (
      SELECT * FROM selected
      ${remaining}
    ), grouped AS (
      SELECT min("seriesTitle") AS "seriesTitle", language, "mediaType",
        max(created_at) ${scope === 'official' ? sql`` : sql`FILTER (WHERE "isOwner" OR "isSaved")`} AS created_at
      FROM items GROUP BY language, "mediaType", lower("seriesTitle")
      ${opts.query ? sql`HAVING bool_or(${titleMatches(opts.query)}
        OR strpos(lower("seriesTitle"),lower(${opts.query})) > 0)` : sql``}
    ), page AS (
      SELECT * FROM grouped ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}
    ), expanded AS (
      SELECT p.*, bool_and(i."isOwner" AND coalesce(ch.owned, true)) AS owned,
      jsonb_agg(jsonb_build_object(
        'id', i.id, 'title', i.title, 'season', i.season, 'position', i."seriesPosition",
        'visibility', i.visibility, 'collection', i."chapterCount" IS NOT NULL,
        'inLibrary', i."isOwner" OR i."isSaved",
        'textIds', CASE WHEN i."chapterCount" IS NULL THEN ARRAY[i.id] ELSE coalesce(ch.ids,'{}') END,
        'pending', i.status IN ('pending','processing') OR coalesce(ch.pending,false),
        'failed', i.status='failed' OR coalesce(ch.failed,false)
      ) ORDER BY i.season, i."seriesPosition", i.title, i.id) AS parts
      FROM page p JOIN items i ON i.language=p.language AND i."mediaType"=p."mediaType"
        AND lower(i."seriesTitle")=lower(p."seriesTitle")
      LEFT JOIN LATERAL (
        SELECT array_agg(t.id ORDER BY ci.position) AS ids,
          bool_and(coalesce(t.owner_id = ${viewer ?? null}, false)) AS owned,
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
  const cards = (result?.cards ?? []).map(({ owned, ...group }) => ({
    ...group,
    reprocess: opts.role === 'admin' || owned
      ? reprocessProgress(group.parts.flatMap(part => part.textIds)) : null,
  }));
  return { cards, totalCount: result?.total ?? 0, limit, offset };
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
  const members = page.cards.map(group => seriesMembers(group.parts));
  const [stats, positions] = await Promise.all([
    groupWordStats(members.map(g => g.textIds), scope === 'official' ? opts.userId : scope.ownerId),
    scope === 'official' ? [] : seriesReadingPositions(scope.ownerId, page.cards),
  ]);
  const cards: SeriesCard[] = page.cards.map(({ parts, ...group }, i) => ({
    ...group, count: parts.length, titles: parts.slice(0, 3).map(part => part.title),
    ready: members[i]!.ready, failed: members[i]!.failed, stats: stats[i] ?? null,
    inLibrary: parts.every(part => part.inLibrary), reading: positions[i] ?? null,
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
      SELECT c.*, coalesce(p.pct_read, 0) AS "progressPct",
        CASE WHEN c."chapterCount" IS NULL THEN coalesce(p.last_opened_at, p.updated_at)
          ELSE (SELECT max(coalesce(cp.last_opened_at, cp.updated_at))
            FROM collection_items ci JOIN user_text_progress cp ON cp.text_id=ci.text_id
            WHERE ci.collection_id=c.id AND cp.user_id=${viewer.id}) END AS opened
      FROM (${catalogTitles({ ownerId: viewer.id }, language)}) c
      LEFT JOIN user_text_progress p ON p.text_id=c.id AND p.user_id=${viewer.id}
      ${opts.query ? sql`WHERE ${titleMatches(opts.query)}` : sql``}
    ), page AS (
      SELECT * FROM items ORDER BY opened DESC NULLS LAST, created_at DESC, id
      LIMIT ${limit} OFFSET ${offset}
    )
    SELECT (SELECT count(*)::int FROM items) AS total,
      coalesce(jsonb_agg(to_jsonb(page) - 'opened' - 'created_at'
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
  const conditions = [eq(schema.texts.ownerId, viewer.id), NOT_A_LEGACY_COPY, NOT_A_CHAPTER_BOOK_MEMBER];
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
    .select({ ...getTableColumns(schema.texts), author: bookAuthor(sql`texts.author_name_id`) })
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
    .select({ ...getTableColumns(schema.texts), author: bookAuthor(sql`texts.author_name_id`) })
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
    .select({ ...getTableColumns(schema.texts), author: bookAuthor(sql`texts.author_name_id`) })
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
    case 'position': return sql`season ${order} NULLS LAST, "seriesPosition" ${order}, title, id`;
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
  // Keep all season choices available while searching or paging within one season.
  const showSeasons = opts.series && opts.mediaType && supportsSeasons(opts.mediaType);
  const rows = await db.execute<{ cards: Card[]; total: number; seasons: (number | null)[] }>(sql`
    WITH series_titles AS (
      SELECT * FROM (${catalogTitles(scope, opts.language, userId)}) visible
      ${mediaConditions({ mediaType: opts.mediaType, series: opts.series })}
    ), catalog AS (
      SELECT * FROM series_titles ${mediaConditions({ query: opts.query })}
      ${opts.season !== undefined ? sql`AND season IS NOT DISTINCT FROM ${opts.season}` : sql``}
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
      ${showSeasons ? sql`(SELECT jsonb_agg(DISTINCT season ORDER BY season) FROM series_titles)` : sql`NULL`} AS seasons,
      coalesce(jsonb_agg(
        (to_jsonb(c) - 'created_at' - 'learning_ratio' - 'unique_ratio' - 'base_stats') ||
        jsonb_build_object(
          'stats', c.base_stats || jsonb_build_object('unparsedWords', coalesce(unparsed.n,0))
        )
        ORDER BY ${order}), '[]') AS cards
    FROM selected c LEFT JOIN unparsed USING (id)
  `);
  return { seasons: rows[0]?.seasons ?? [], cards: rows[0]?.cards ?? [], totalCount: rows[0]?.total ?? 0, limit, offset };
}
