import { mediaFilter } from '$lib/library/media.js';
import { error } from '@sveltejs/kit';

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  catalogSort,
  listOfficialBooks,
  listSeries,
} from '$lib/server/texts/library.js';
import { isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
import type { PageServerLoad } from './$types';

function readInt(url: URL, key: string, fallback: number): number {
  const raw = url.searchParams.get(key);
  if (raw == null || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const load: PageServerLoad = async ({ url, locals }) => {
  const langRaw = url.searchParams.get('language');
  let language: LanguageCode | null = null;
  if (langRaw) {
    if (!isSupportedLanguage(langRaw)) {
      throw error(400, `Unsupported language '${langRaw}'`);
    }
    language = langRaw;
  }

  const limit = Math.min(Math.max(readInt(url, 'limit', DEFAULT_PAGE_SIZE), 1), MAX_PAGE_SIZE);
  const offset = Math.max(readInt(url, 'offset', 0), 0);

  const sort = catalogSort(url.searchParams.get('sort'), locals.user?.id);
  const filters = mediaFilter(url);
  const seriesPage =
    !filters.series && url.searchParams.get('view') === 'series'
      ? await listSeries({ ...filters, userId: locals.user?.id, language: language ?? undefined, limit, offset })
      : null;
  const page = seriesPage
    ? { ...seriesPage, cards: [] }
    : await listOfficialBooks({
        ...filters,
        userId: locals.user?.id,
        sort,
        limit,
        offset,
        language: language ?? undefined,
      });

  return {
    page,
    sort,
    filters,
    seriesPage,
    language,
  };
};
