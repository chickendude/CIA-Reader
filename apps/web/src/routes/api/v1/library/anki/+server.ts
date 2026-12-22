import { error } from '@sveltejs/kit';
import { seasonLabel, seriesUnit } from '$lib/library/media.js';
import { requireUser } from '$lib/server/auth/require-user.js';
import { deckDownload, deckOptions, knownBookParam } from '$lib/server/texts/deck-export.js';
import { librarySelection } from '$lib/server/texts/library-details.js';
import { libraryDeckRows, studyCards } from '$lib/server/texts/study-deck.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const user = await requireUser(event);
  const params = event.url.searchParams;
  const options = deckOptions(params);
  const selection = await librarySelection(params, user);
  if (selection.ready !== selection.count) error(409, 'Finish analyzing all parts before exporting the deck.');
  const rows = await libraryDeckRows(selection, user.id, knownBookParam(params));
  const { title, range, mediaType, count } = selection;
  const season = selection.kind === 'series' && selection.season !== undefined ? ' - ' + seasonLabel(selection.season) : '';
  const suffix = range ? ' - ' + seriesUnit(mediaType, count) + ' ' + range.replace(/\s+/g, '').replaceAll('–', '-') : '';
  return deckDownload(title + season + suffix, studyCards(rows, options));
};
