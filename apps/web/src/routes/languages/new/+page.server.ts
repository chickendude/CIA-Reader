import { fail, redirect } from '@sveltejs/kit';

import { LANG_COOKIE, LANG_COOKIE_MAX_AGE } from '$lib/server/language-context.js';
import { knownLemmaCountsByLanguage } from '$lib/server/learning-stats.js';
import { addUserLanguage, setUserLanguageVisibility } from '$lib/server/user-languages.js';
import { isSupportedLanguage } from '@ciareader/shared-types';
import type { Actions, PageServerLoad } from './$types';

const cookieOptions = {
  path: '/',
  maxAge: LANG_COOKIE_MAX_AGE,
  sameSite: 'lax',
  httpOnly: false,
} as const;

export const load: PageServerLoad = async ({ locals, url }) => {
  if (!locals.user) {
    throw redirect(303, `/login?next=${encodeURIComponent(url.pathname)}`);
  }
  return { knownCounts: await knownLemmaCountsByLanguage(locals.user.id) };
};

export const actions: Actions = {
  default: async ({ request, locals, cookies, url }) => {
    if (!locals.user) {
      throw redirect(303, `/login?next=${encodeURIComponent(url.pathname)}`);
    }
    const fd = await request.formData();
    const code = fd.get('language')?.toString() ?? '';
    const visibility = fd.get('visibility');
    if (!isSupportedLanguage(code)) {
      return fail(400, { ok: false, language: null, message: 'Pick a supported language.' });
    }

    if (visibility !== null) {
      if (visibility !== 'hide' && visibility !== 'show') {
        return fail(400, { ok: false, language: code, message: 'Invalid language action.' });
      }
      const result = await setUserLanguageVisibility(locals.user.id, code, visibility);
      if (!result.ok) return fail(400, { ...result, language: code });
      return result;
    }

    await addUserLanguage(locals.user.id, code);
    cookies.set(LANG_COOKIE, code, cookieOptions);
    if (fd.get('popup') === 'true') return { ok: true, current: code };
    throw redirect(303, '/library');
  },
};
