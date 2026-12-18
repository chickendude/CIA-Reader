import { json } from '@sveltejs/kit';
import { deckOptions, knownBookParam } from '$lib/server/texts/deck-export.js';
import { librarySelection } from '$lib/server/texts/library-details.js';
import { libraryDeckRows, studyBands, studyCards } from '$lib/server/texts/study-deck.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
  const selection = await librarySelection(url.searchParams, locals.user);
  const rows = await libraryDeckRows(selection, locals.user?.id, knownBookParam(url.searchParams));
  const headers = { 'cache-control': 'private, no-store' };
  if (url.searchParams.get('view') === 'words') {
    const cards = studyCards(rows, deckOptions(url.searchParams));
    const limit = 50;
    const requested = Number(url.searchParams.get('offset'));
    const offset = Number.isSafeInteger(requested) && requested > 0 && requested < cards.length ? requested : 0;
    const words = cards.slice(offset, offset + limit).map(({ word, pos, definition, frequency }) => ({
      word, pos, definition, frequency,
    }));
    return json({ words, offset, limit, total: cards.length }, { headers });
  }
  return json(studyBands(rows), { headers });
};
