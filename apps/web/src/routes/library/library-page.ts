import { mediaFilter } from '$lib/library/media.js';
import { redirect } from '@sveltejs/kit';

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  listOfficialBooks,
  listSeries,
  catalogSort,
  listPersonalLibrary,
  listSharedTexts,
  progressByText,
  type LibraryGridCard,
} from '$lib/server/texts/library.js';
import { listOwnedCollectionSummaries, listOfficialCollections, collectionReadingPositions } from '$lib/server/collections.js';
import { libraryBookStats, type BookWordStats } from '$lib/server/texts/book-stats.js';
import type { LanguageCode } from '@ciareader/shared-types';
import type { PageServerLoad } from './$types';

type Tab = 'your' | 'shared' | 'official' | 'collections';

function readTab(raw: string | null, hasUser: boolean): Tab {
  if (raw === 'your' || raw === 'shared' || raw === 'official' || raw === 'collections') {
    return raw;
  }
  return hasUser ? 'your' : 'official';
}

function readInt(url: URL, key: string, fallback: number): number {
  const raw = url.searchParams.get(key);
  if (raw == null || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export async function loadLibrary(
  { url, locals, parent }: Pick<Parameters<PageServerLoad>[0], 'url' | 'locals' | 'parent'>,
  allBooks = false,
) {
  const tab = allBooks ? 'your' : readTab(url.searchParams.get('tab'), Boolean(locals.user));

  // Auth gate: 'your' / 'shared' require a logged-in user. 'official'
  // is public.
  if ((tab === 'your' || tab === 'shared') && !locals.user) {
    throw redirect(303, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }

  const { currentLanguage } = await parent();
  const language = (currentLanguage as LanguageCode | null) ?? null;

  const recent = tab === 'your' && !allBooks;
  if (recent && ['offset', 'limit', 'q'].some((key) => url.searchParams.has(key))) {
    const params = new URLSearchParams(url.search);
    params.delete('tab');
    redirect(303, `/library/all?${params}`);
  }
  const canBrowse = allBooks || tab === 'official';
  const filters = tab === 'official' ? mediaFilter(url) : {};
  const query = allBooks ? (url.searchParams.get('q') ?? '').trim() : filters.query ?? '';
  const grouped = tab === 'official' && !filters.series && url.searchParams.get('view') === 'series';
  const defaultLimit = tab === 'your' ? 10 : DEFAULT_PAGE_SIZE;
  const limit = Math.min(Math.max(readInt(url, 'limit', defaultLimit), 1), MAX_PAGE_SIZE);
  const offset = Math.max(readInt(url, 'offset', 0), 0);

  let page: { cards: LibraryGridCard[]; totalCount: number; limit: number; offset: number } = {
    cards: [],
    totalCount: 0,
    limit,
    offset,
  };
  type CollectionCard = {
    id: string;
    title: string;
    kind: string;
    language: string;
    visibility: string;
    coverUrl: string | null;
    textCount: number;
    canRename: boolean;
    canReprocess: boolean;
  };
  let collections: CollectionCard[] = [];
  const sort = catalogSort(url.searchParams.get('sort'), locals.user?.id);
  let collectionsPage = {
    totalCount: 0,
    limit,
    offset,
  };
  let stats: Record<string, BookWordStats | null> = {};

  const seriesPage = grouped ? await listSeries({
    ...filters, language: language ?? undefined,
    limit, offset,
  }) : null;
  if (seriesPage) {
    page.totalCount = seriesPage.totalCount;
  } else if (tab === 'your') {
    page = await listPersonalLibrary(
      { id: locals.user!.id },
      { limit, offset, language: language ?? undefined, query },
    );
  } else if (tab === 'shared') {
    page = await listSharedTexts({ id: locals.user!.id }, { limit, offset, language: language ?? undefined });
  } else if (tab === 'collections') {
    // collections tab. Signed-in users see their own + the
    // official catalog; anonymous see only the official catalog.
    const ownItems = locals.user ? await listOwnedCollectionSummaries(locals.user.id) : [];
    const officialItems = await listOfficialCollections(language ?? undefined);
    // Merge by id so a collection that's both owned and official
    // doesn't appear twice. Owner-side row wins because it carries
    // the most-current edit state.
    const seen = new Set<string>();
    const merged = [...ownItems, ...officialItems].filter((row) => {
      if (language && row.collection.language !== language) return false;
      if (seen.has(row.collection.id)) return false;
      seen.add(row.collection.id);
      return true;
    });
    const paged = merged.slice(offset, offset + limit);
    collectionsPage = {
      totalCount: merged.length,
      limit,
      offset,
    };
    collections = paged.map((row) => ({
      id: row.collection.id,
      title: row.collection.title,
      kind: row.collection.kind,
      language: row.collection.language,
      visibility: row.collection.visibility,
      coverUrl: row.collection.coverUrl,
      textCount: row.textCount,
      canReprocess: locals.user?.role === 'admin' || Boolean(locals.user && row.collection.ownerId === locals.user.id),
      canRename: locals.user?.role === 'admin' || Boolean(locals.user &&
        row.collection.ownerId === locals.user.id && row.collection.visibility !== 'official'),
    }));
  } else {
    const catalog = await listOfficialBooks({
      limit, offset, language: language ?? undefined, userId: locals.user?.id, sort, ...filters,
    });
    page = catalog;
    stats = Object.fromEntries(catalog.cards.map(card => [card.id, card.stats]));
  }

  if (canBrowse && offset > 0 && offset >= page.totalCount) {
    const params = new URLSearchParams(url.search);
    const last = Math.max(0, Math.floor((page.totalCount - 1) / limit) * limit);
    if (last) params.set('offset', String(last));
    else params.delete('offset');
    redirect(303, params.size ? `${url.pathname}?${params}` : url.pathname);
  }

  const textCards = page.cards.filter(card => card.chapterCount == null);
  const collectionIds = [...page.cards.filter(card => card.chapterCount != null), ...collections].map(card => card.id);
  const userId = locals.user?.id;
  const [bookStats, positions, textProgress] = await Promise.all([
    tab === 'official' ? stats : libraryBookStats(textCards.map(card => card.id), collectionIds, userId),
    userId ? collectionReadingPositions(userId, collectionIds) : undefined,
    userId && tab === 'official' ? progressByText(userId, textCards.map(card => card.id)) : undefined,
  ]);
  const progress: Record<string, number> = {};
  for (const card of textCards) progress[card.id] = Math.round(card.progressPct ?? textProgress?.get(card.id) ?? 0);
  for (const [id, position] of positions ?? []) progress[id] = position.progressPct;
  for (const col of collections) {
    if (col.kind !== 'chapter_book') progress[col.id] = positions?.get(col.id)?.averagePct ?? 0;
  }

  return {
    allBooks,
    filters,
    seriesPage,
    query,
    tab,
    page,
    stats: bookStats,
    progress,
    collections,
    sort,
    collectionsPage,
    language,
    isAuthenticated: Boolean(locals.user),
  };
}
