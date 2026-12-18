import { error } from '@sveltejs/kit';
import { bookIdPattern } from '$lib/server/texts/book-comparison.js';
import { requireUser } from '$lib/server/auth/require-user.js';
import { deckDownload, deckOptions, knownBookParam } from '$lib/server/texts/deck-export.js';
import { getOfficialBookMetadata, getOfficialBookCards } from '$lib/server/texts/official.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const user = await requireUser(event);
  const id = event.params.id;
  if (!bookIdPattern.test(id)) error(404, 'Book not found');
  const params = event.url.searchParams;
  const { scope, ...options } = deckOptions(params);
  const book = await getOfficialBookMetadata(id);
  if (!book) error(404, 'Book not found');
  const cards = await getOfficialBookCards(id, user.id, scope, options, knownBookParam(params));
  return deckDownload(book.title, cards);
};
