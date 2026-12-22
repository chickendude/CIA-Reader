import { getLanguage } from '@ciareader/shared-types';
import { readReviewFilter } from '$lib/dictionary/review-status';
import { error } from '@sveltejs/kit';
import { reviewDestination } from '$lib/dictionary/context-review';
import { z } from 'zod';
import { seriesReviewCounts } from '$lib/server/texts/review-index';
import { reviewCatalog } from '$lib/server/texts/book-review.js';
import { OPENAI_API_KEY, OPENAI_CONTEXT_MODEL } from '$lib/server/env.js';
import { ContextChoiceError } from '$lib/server/texts/context-choices.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async ({ locals, url, params }) => {
  const language = params.reviewLanguage === 'russian' ? 'ru' : params.reviewLanguage === 'hindi' ? 'hi' : null;
  if (!language) error(404, 'Unknown dictionary');
  if (!locals.user) throw error(403, 'Staff access required');
  try {
    const textId = url.searchParams.get('textId');
    const grouped = url.searchParams.get('view') === 'series';
    const view = url.searchParams.get('kind');
    const offset = Math.max(
      0,
      Math.min(Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0, 10000000),
    );
    const status = readReviewFilter(url.searchParams.get('status') ?? (view === 'unparsed' ? 'unparsed' : language === 'ru' ? 'uncertain' : null));
    const query = (url.searchParams.get('q') ?? '').slice(0, 200);
    if (textId && !z.string().uuid().safeParse(textId).success) throw error(404, 'Book not found');
    const episodeId = grouped ? url.searchParams.get('episode') : null;
    const catalog = await reviewCatalog(locals.user, language, textId, grouped, offset, query, status, episodeId);
    const selected = catalog.result && !catalog.result.attentionCounts ? catalog.selection : null;
    return {
      language: getLanguage(language),
      ...catalog,
      seriesCounts: selected ? seriesReviewCounts(selected.textIds, locals.user.id, query).catch(err => {
        console.error('Failed to count series review matches', err);
        return null;
      }) : null,
      status,
      destination: reviewDestination(url, language),
      query,
      aiConfigured: Boolean(OPENAI_API_KEY),
      aiModel: OPENAI_CONTEXT_MODEL,
    };
  } catch (e) {
    if (e instanceof ContextChoiceError) throw error(e.status, e.message);
    throw e;
  }
};
