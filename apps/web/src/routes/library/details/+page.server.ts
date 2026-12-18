import { deckPreferenceKey, readDeckPreferences } from '$lib/library/deck-preferences';
import { redirect } from '@sveltejs/kit';
import { libraryDetails } from '$lib/server/texts/library-details.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals, cookies }) => {
  if (!locals.user && url.searchParams.get('catalog') === 'personal') {
    redirect(303, '/login?next=' + encodeURIComponent(url.pathname + url.search));
  }
  const details = await libraryDetails(url.searchParams, locals.user);
  const key = deckPreferenceKey(locals.user?.id, details.language);
  return { ...details, deckPreferences: readDeckPreferences(cookies.get(key), details.language) };
};
