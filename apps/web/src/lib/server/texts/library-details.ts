import { authorForBook } from './authors.js';
import { error } from '@sveltejs/kit';
import { isSupportedLanguage } from '@ciareader/shared-types';
import { eq } from 'drizzle-orm';
import { mediaFilter, seasonParam, seriesParams, seriesDetailsHref } from '../../library/media.js';
import { seriesRange } from '../../library/series-range.js';
import { canReadText } from '../auth/can-read.js';
import { loadCollectionDetail, viewerHasCollectionShare } from '../collections.js';
import { db, schema } from '../db/index.js';
import type { User } from '../db/schema.js';
import { bookIdPattern, listComparisonBooks } from './book-comparison.js';
import { groupWordStats } from './book-stats.js';
import { seriesGroups, seriesMembers, DEFAULT_PAGE_SIZE, type SeriesPart } from './library.js';
import { libraryDeckRows, studyBands } from './study-deck.js';

type Viewer = Pick<User, 'id' | 'role'> | null | undefined;

// Resolve membership on the server for both page views and downloads. A series
// name alone cannot identify its language, catalog or media type.
export async function librarySelection(params: URLSearchParams, user: Viewer) {
  const id = params.get('collection') ?? params.get('text');
  if (id !== null) {
    if (!bookIdPattern.test(id)) error(404, 'Title not found');
    const collection = params.has('collection');
    const detail = collection ? await loadCollectionDetail(id) : null;
    if (collection && !detail) error(404, 'Collection not found');
    const title = detail?.collection ?? await db.query.texts.findFirst({ where: eq(schema.texts.id, id) });
    if (!title) error(404, 'Title not found');
    const official = title.visibility === 'official';
    const owner = user && title.ownerId === user.id;
    if (detail) {
      if (!official && !owner && user?.role !== 'admin' &&
          (!user || !await viewerHasCollectionShare(user.id, id))) error(404, 'Collection not found');
    } else if (!official && !await canReadText(user, title)) {
      error(404, 'Title not found');
    }
    const texts = detail ? detail.items.map(item => item.text).filter(text =>
      text.visibility === 'official' || text.ownerId === user?.id ||
      (!official && text.ownerId === detail.collection.ownerId),
    ) : [title];
    const parts = texts.map(text => ({
      textIds: [text.id], pending: 'status' in text && (text.status === 'pending' || text.status === 'processing'),
      failed: 'status' in text && text.status === 'failed',
    }));
    const query: Record<string, string> = { [collection ? 'collection' : 'text']: id };
    return {
      author: await authorForBook(title.authorNameId),
      id, query, range: '', positions: [] as number[], title: title.title, language: title.language, mediaType: title.mediaType,
      kind: collection ? 'collection' as const : 'text' as const,
      openHref: collection ? '/collections/' + id : '/reader/' + id,
      backHref: official ? '/library?tab=official' : owner ? '/library' : '/library?tab=shared',
      seriesHref: title.seriesTitle && (owner || official)
        ? seriesDetailsHref(title.seriesTitle, title.mediaType, title.language, !official, title.season ?? undefined) : null,
      seriesTitle: title.seriesTitle, season: title.season, position: title.seriesPosition,
      parts: [] as SeriesPart[], count: parts.length, ...seriesMembers(parts),
    };
  }
  const { series, mediaType, season } = mediaFilter(params);
  const language = params.get('language');
  const catalog = params.get('catalog');
  if (!series || !mediaType || !language || !isSupportedLanguage(language) ||
    (catalog !== 'personal' && catalog !== 'official')) error(404, 'Series not found');
  const personal = catalog === 'personal';
  if (personal && !user) error(401, 'Sign in to view your series.');
  const [group] = (await seriesGroups({
    series, mediaType, language, offset: 0, limit: 1, userId: user?.id, role: user?.role,
  }, personal ? { ownerId: user!.id } : 'official')).cards;
  if (!group) error(404, 'Series not found');
  const title = group.seriesTitle;
  const seasons = [...new Set(group.parts.map(part => part.season))];
  if (params.has('season') && (season === undefined || !seasons.includes(season)))
    error(404, 'Season not found');
  const seasonParts = season === undefined ? group.parts : group.parts.filter(part => part.season === season);
  const positions = seasonParts.map(part => part.position);
  const range = params.get('parts')?.trim() ?? '';
  const result = seriesRange(range, positions);
  if (result.error) error(400, result.error);
  const parts = seasonParts.filter(part => result.selected.has(part.position));
  const query: Record<string, string> = seriesParams(title, mediaType, language, personal);
  if (season !== undefined) query.season = seasonParam(season);
  if (range) query.parts = range;
  const base = personal ? '/library?tab=your' : '/official?language=' + language;
  return {
    id: null, query, range, positions, season, seasons, seriesCount: group.parts.length, reprocess: group.reprocess,
    kind: 'series' as const, title, language, mediaType, seriesHref: null, seriesTitle: null,
    backHref: base + '&view=series',
    parts, count: parts.length, ...seriesMembers(parts),
  };
}

export async function libraryDetails(params: URLSearchParams, user: Viewer) {
  const selection = await librarySelection(params, user);
  const { textIds, parts, ...info } = selection;
  const limit = DEFAULT_PAGE_SIZE;
  const requested = Number(params.get('offset'));
  const offset = Number.isSafeInteger(requested) && requested > 0 && requested < parts.length ? requested : 0;
  const page = parts.slice(offset, offset + limit);
  const complete = info.ready === info.count;
  const [stats, books, bands] = await Promise.all([
    groupWordStats([textIds, ...page.map(p => p.pending || p.failed ? [] : p.textIds)], user?.id),
    listComparisonBooks(selection),
    complete && textIds.length ? libraryDeckRows(selection, user?.id).then(studyBands) : [],
  ]);
  return {
    ...info, stats: stats[0] ?? null, books, bands, offset, limit,
    parts: page.map(({ id, title, position, season, visibility, collection, failed, pending }, i) => ({
      id, title, position, season, visibility, collection, failed, pending, stats: stats[i + 1] ?? null,
    })),
  };
}
