import { isSupportedLanguage } from '@ciareader/shared-types';
import { fail, redirect } from '@sveltejs/kit';
import { mediaFilter, seriesDetailsHref } from '$lib/library/media';
import { importOfficialSeries, OfficialBookError } from '$lib/server/texts/official.js';
import { loadLibrary } from './library-page';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadLibrary(event);

export const actions = {
  importSeries: async ({ locals, url, request }) => {
    if (!locals.user) return fail(401, { message: 'Sign in to add a series.' });
    const { series, mediaType } = mediaFilter(url);
    const language = url.searchParams.get('language');
    if (!series || !mediaType || !language || !isSupportedLanguage(language)) {
      return fail(400, { message: 'Invalid series.' });
    }
    const stayInCatalog = (await request.formData()).get('stayInCatalog') === 'true';
    try {
      const result = await importOfficialSeries({ series, mediaType, language }, locals.user.id);
      if (stayInCatalog) return result;
    } catch (e) {
      if (e instanceof OfficialBookError) return fail(e.status, { message: e.message });
      throw e;
    }
    redirect(303, seriesDetailsHref(series, mediaType, language, true));
  },
} satisfies Actions;
