import { isSupportedLanguage } from '@ciareader/shared-types';
import { error, json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth/require-user.js';
import { authorChoices } from '$lib/server/texts/authors.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const user = await requireUser(event);
  const language = event.url.searchParams.get('language');
  if (!language || !isSupportedLanguage(language)) error(400, 'Choose a language.');
  return json(await authorChoices(user.id, language));
};
