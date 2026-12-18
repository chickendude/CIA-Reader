import { error, json } from '@sveltejs/kit';
import { isSupportedLanguage } from '@ciareader/shared-types';
import { requireUser, requireVerifiedUser } from '$lib/server/auth/require-user.js';
import { catalogChoices, requireCatalogAdmin, saveCatalogMedia } from '$lib/server/texts/media.js';
import type { RequestHandler } from './$types';

function readScope(url: URL) {
  const scope = url.searchParams.get('scope') ?? 'official';
  if (scope !== 'personal' && scope !== 'official') error(400, 'Invalid library.');
  return scope;
}

export const GET: RequestHandler = async (event) => {
  const actor = await requireUser(event);
  const language = event.url.searchParams.get('language');
  if (!language || !isSupportedLanguage(language)) error(400, 'Choose a language.');
  const target = readScope(event.url);
  return json(await catalogChoices(actor, language, target));
};

export const POST: RequestHandler = async (event) => {
  const actor = await requireVerifiedUser(event);
  const target = readScope(event.url);
  if (target === 'official') requireCatalogAdmin(actor);
  return json(await saveCatalogMedia(actor, await event.request.formData(), target));
};
