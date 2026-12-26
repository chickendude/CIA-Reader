import { isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { requireUser } from '$lib/server/auth/require-user.js';
import { romanizeTitle } from '$lib/server/collection-titles.js';
import { parseJson } from '../../auth/_helpers.js';
import type { RequestHandler } from './$types';

const input = z.object({
  language: z.string().refine(isSupportedLanguage),
  title: z.string().trim().min(1).max(200),
});

export const POST: RequestHandler = async event => {
  await requireUser(event);
  const { language, title } = await parseJson(event.request, input);
  return json({ romanizedTitle: await romanizeTitle(language as LanguageCode, title) });
};
